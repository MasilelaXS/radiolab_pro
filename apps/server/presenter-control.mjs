import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { configurationView } from './playlists.mjs';

export class ControlError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const check=(ok,status,message)=>{if(!ok)throw new ControlError(status,message);};
const descriptor=dir=>join(dir,'presenter-control.json');
const offline=()=>({connected:false,current:null,microphone:{available:false,muted:true,gainDb:0},queued:[],blocked:false});
export function projectMusicQueue({playlist,rotation,studio,unavailable=new Set(),pending=false,limit=100}){
  const rows=[],seen=new Set();let truncated=false;
  const add=(id,role,kind='music')=>{if(!id)return;if(rows.length>=limit){truncated=true;return;}rows.push({id,role,kind});if(role==='queued'||role==='next')seen.add(id);};
  const now=studio?.current,tail=studio?.outgoing,candidate=studio?.next,next=candidate&&candidate.state!=='failed'&&!unavailable.has(candidate.assetId)?candidate:null;
  if(tail)add(tail.assetId,'outgoing',tail.kind);
  if(now)add(now.assetId,'playing',now.kind);
  if(next)add(next.assetId,'next',next.kind);
  let remaining=rotation?.bag?.filter(id=>!unavailable.has(id))??[];
  if(!rotation?.cycle&&playlist&&!playlist.shuffle)remaining=playlist.tracks.filter(id=>!unavailable.has(id));
  // A pending config or a prepared handover can invalidate the remaining rotation.
  if(pending||(next&&next.playlistId!==playlist?.id)||(next?.kind==='music'&&remaining.length&&remaining[0]!==next.assetId))remaining=[];
  for(const id of remaining)if(!seen.has(id))add(id,'queued');
  return {rows,truncated,cycle:rotation?.cycle??0};
}
// Playlist membership is independent of the current rotation. Never hide played or
// unavailable music. The front of the list follows the actual committed rotation.
export function fullPlaylistRows({playlist,activePlaylist,rotation,studio,unavailable=new Set(),pending=false}){
  const members=playlist?.tracks??[],memberSet=new Set(members),activeSet=new Set(activePlaylist?.tracks??[]);
  const remaining=new Set(rotation?.bag??[]),current=studio?.current,outgoing=studio?.outgoing,next=studio?.next;
  // Persist the entire cycle order in the engine checkpoint; do not move played songs.
  const order=rotation?.cycle&&rotation.order?.length?rotation.order:rotation?.cycle
    ?[...(activePlaylist?.tracks??members).filter(id=>!remaining.has(id)&&id!==rotation.last),...(rotation.last?[rotation.last]:[]),...remaining]:members;
  const ids=[...new Set([...order.filter(id=>memberSet.has(id)),...members])];
  return ids.map(id=>{
    const role=outgoing?.assetId===id&&outgoing.kind==='music'?'outgoing':
      current?.assetId===id&&current.kind==='music'?'playing':
      unavailable.has(id)?'unavailable':
      pending&&!activeSet.has(id)?'pending':
      next?.assetId===id&&next.kind==='music'&&next.playlistId===playlist?.id&&next.state!=='failed'&&(!rotation?.bag?.length||remaining.has(id))?'next':
      rotation?.cycle>0&&!remaining.has(id)?'played':'queued';
    return {id,kind:'music',role};
  });
}
export function presenterActions({live,controller,station,presenter,capture,session=randomUUID(),launchId=null,requestStop=null}){
  const db=station.db;
  const micAvailable=()=>!!capture&&!capture.failed;
  const asset=id=>{const a=db.getAsset(id);return {title:a?.title??'Unavailable media',artist:a?.artist??''};};
  function status(){
    const configuration=configurationView(db),cp=configuration.checkpoint??db.loadAutomation?.()?.checkpoint??controller.status(),item=live.current;
    const studio=live.studioStatus?.()??null;
    if(studio)for(const key of ['current','outgoing','next'])if(studio[key])Object.assign(studio[key],asset(studio[key].assetId));
    const desired=configuration.config,pending=configuration.pending;
    const playlistId=cp.playlistId??desired?.fallbackId??(desired?.playlists.length===1?desired.playlists[0].id:null);
    const activePlaylist=configuration.activeConfig?.playlists.find(p=>p.id===playlistId),playlist=desired?.playlists.find(p=>p.id===playlistId);
    const unavailable=new Set((db.quarantinedAssets?.()??[]).map(a=>a.assetId));
    const rows=fullPlaylistRows({playlist,activePlaylist,rotation:cp.rotation,studio,unavailable,pending:!!pending});
    const batch=db.getAssetsByIds?new Map(db.getAssetsByIds([...new Set(rows.map(row=>row.id))]).map(a=>[a.id,a])):null;
    const playQueue=rows.map(row=>{const a=batch?batch.get(row.id):db.getAsset(row.id);return {...row,title:a?.title??'Unavailable media',artist:a?.artist??'',durationSeconds:a?.durationSeconds??0};});
    return {connected:true,session,launchId,studio,playQueue,programmeMode:cp.key?.startsWith('fallback:')?'Fallback':cp.key?'Scheduled / continuing':'Standby',queueCycle:cp.rotation?.cycle??0,queueTruncated:false,configurationPending:!!pending,configurationRevision:configuration.revision,playlist:playlist?{id:playlist.id,shuffle:playlist.shuffle,total:playlist.tracks.length}:null,current:item?{playbackId:item.playbackId,kind:item.kind,playlistId:item.playlistId,startedAt:item.startedAt,durationSeconds:item.durationSeconds,...asset(item.assetId)}:null,microphone:{available:micAvailable(),muted:presenter.muted,gainDb:presenter.micGainDb},queued:cp.manualJingles.map(id=>({id,...asset(id)})),blocked:!!cp.fault};
  }
  function command(body){
    check(body&&typeof body==='object'&&!Array.isArray(body)&&body.session===session,409,'Playout session changed. Refresh before sending commands.');
    const cp=controller.status(); // verifies durable ownership before any action
    if(body.action==='stop'){
      check(typeof requestStop==='function',409,'This playout session cannot be stopped remotely.');
      requestStop();return {accepted:true,message:'Graceful stop requested.'};
    }
    if(body.action==='master-gain'){
      check(Number.isFinite(body.gainDb)&&body.gainDb>=-30&&body.gainDb<=0&&typeof live.setMasterGain==='function',400,'Master gain must be between -30 and 0 dB.');
      live.setMasterGain(body.gainDb);return {accepted:true,message:'Master output gain updated.'};
    }
    if(body.action==='crossfade'){
      check(Number.isFinite(body.seconds)&&body.seconds>=0&&body.seconds<=5&&typeof live.setMusicFade==='function',400,'Crossfade must be between zero and five seconds.');
      live.setMusicFade(body.seconds);return {accepted:true,message:'Crossfade updated for the next planned transition.'};
    }
    if(body.action==='seek'){
      check(typeof body.playbackId==='string'&&live.current?.playbackId===body.playbackId&&live.current.kind==='music',409,'The selected song is no longer playing.');
      check(Number.isFinite(body.seconds)&&body.seconds>=0,400,'Invalid seek position.');
      check(typeof live.requestSeek==='function'&&live.requestSeek(body.playbackId,body.seconds),409,'Seeking is unavailable during transitions or protected audio.');return {accepted:true,message:'Seek requested.'};
    }
    if(body.action==='skip'){
      check(typeof body.playbackId==='string'&&live.current?.playbackId===body.playbackId&&live.current.kind==='music',409,'The selected song is no longer playing.');
      check(live.requestSkip(),409,'No song can be skipped.');return {accepted:true,message:'Skip requested for the current song.'};
    }
    if(body.action==='jingle'){
      check(typeof body.id==='string'&&body.id.length>0&&body.id.length<=128,400,'Invalid jingle ID.');
      check(!cp.fault&&cp.playlistId,409,'No available programme for a manual jingle.');
      const a=db.getAsset(body.id);
      check(a&&a.kind==='jingle'&&!a.archived&&!db.quarantinedAssets().some(q=>q.assetId===body.id),422,'Jingle is unavailable.');
      check(cp.manualJingles.length<32,409,'Manual jingle queue is full.');
      controller.requestJingle(body.id);return {accepted:true,message:'Jingle queued for an eligible playback boundary.'};
    }
    if(body.action==='mute'){
      check(typeof body.muted==='boolean',400,'Invalid mute state.');check(body.muted||micAvailable(),409,'Microphone is unavailable.');presenter.setMuted(body.muted);return {accepted:true,message:body.muted?'Microphone muted.':'Microphone enabled during music.'};
    }
    if(body.action==='gain'){
      check(Number.isFinite(body.gainDb)&&body.gainDb>=-24&&body.gainDb<=18,400,'Microphone gain must be between -24 and +18 dB.');check(micAvailable(),409,'Microphone is unavailable.');presenter.setMicGain(body.gainDb);return {accepted:true,message:'Microphone gain updated.'};
    }
    throw new ControlError(400,'Unknown presenter command.');
  }
  const telemetry=()=>({connected:true,session,studio:live.studioStatus?.({compact:true})??null});
  return {session,status,telemetry,command};
}
// Private, per-playout-session HTTP bridge. Only local processes able to read
// the station data directory receive the credential; never send it to browsers.
export async function openPresenterControl(dataDir,actions){
  const token=randomBytes(32).toString('hex');let active=true;
  const server=createServer(async(req,res)=>{
    const send=(status,body)=>{if(res.destroyed)return;res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close'});res.end(JSON.stringify(body));};
    try{
      const supplied=req.headers.authorization;
      check(active&&req.headers.host==='127.0.0.1:'+server.address().port&&typeof supplied==='string'&&/^Bearer [a-f0-9]{64}$/.test(supplied)&&timingSafeEqual(Buffer.from(supplied.slice(7)),Buffer.from(token)),403,'Control access denied.');
      if(req.method==='GET'&&req.url==='/status')return send(200,actions.status());
      if(req.method==='GET'&&req.url==='/telemetry')return send(200,actions.telemetry());
      check(req.method==='POST'&&req.url==='/command',404,'Unknown control route.');
      check(req.headers['content-type']==='application/json',415,'JSON required.');
      const length=req.headers['content-length'];check(typeof length==='string'&&/^\d+$/.test(length)&&Number(length)>0&&Number(length)<=4096,413,'Invalid command size.');
      const chunks=[];let total=0;for await(const b of req){total+=b.length;check(total<=4096,413,'Command too large.');chunks.push(b);}
      check(total===Number(length),400,'Incomplete command.');let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{throw new ControlError(400,'Invalid JSON.');}
      check(active,503,'Playout is stopping.');return send(200,actions.command(body));
    }catch(e){send(e instanceof ControlError?e.status:503,{error:e instanceof ControlError?e.message:'Playout control unavailable.'});}
  });
  server.requestTimeout=5000;server.headersTimeout=5000;server.maxConnections=16;
  const temp=descriptor(dataDir)+'.'+actions.session+'.tmp';
  const close=async()=>{active=false;await new Promise(resolve=>{server.close(()=>resolve());server.closeAllConnections();});};
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening');
    await writeFile(temp,JSON.stringify({port:server.address().port,token,session:actions.session}),{flag:'wx',mode:0o600});await rename(temp,descriptor(dataDir));
    return {close};
  }catch(e){await close();throw e;}finally{await rm(temp,{force:true});}
}
export function presenterClient(dataDir,{timeoutMs=2000}={}){
  async function call(body,telemetry=false){
    try{
      const d=JSON.parse(await readFile(descriptor(dataDir),'utf8'));
      check(Number.isInteger(d.port)&&d.port>0&&d.port<=65535&&typeof d.token==='string'&&/^[a-f0-9]{64}$/.test(d.token)&&typeof d.session==='string',503,'Playout control unavailable.');
      if(body)check(body.session===d.session,409,'Playout session changed. Refresh before sending commands.');
      const r=await fetch('http://127.0.0.1:'+d.port+(body?'/command':telemetry?'/telemetry':'/status'),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+d.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(timeoutMs),redirect:'error'});
      const result=await r.json();if(!r.ok)throw new ControlError(r.status>=400&&r.status<500?r.status:503,result.error||'Playout control unavailable.');
      if(!body)check(result.connected===true&&result.session===d.session,503,'Playout session unavailable.');return result;
    }catch(e){if(e instanceof ControlError)throw e;throw new ControlError(503,body?'Command acknowledgement unavailable. Refresh before retrying.':'Playout control unavailable.');}
  }
  return {async status(){try{return await call();}catch{return offline();}},async telemetry(){try{return await call(null,true);}catch{return {connected:false,studio:null};}},command:body=>call(body)};
}
