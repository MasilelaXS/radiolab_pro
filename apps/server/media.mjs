import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtemp, rm, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { playlistView, mutatePlaylist, PlaylistError, configurationView } from './playlists.mjs';
import { scheduleView, mutateSchedule } from './schedule.mjs';
import { jingleView, saveJingles } from './jingles.mjs';
import { campaignView, mutateCampaign } from './campaigns.mjs';
import { ControlError } from './presenter-control.mjs';
import { AudioSettingsError } from './audio-settings.mjs';
import { LifecycleError } from './lifecycle.mjs';

const uploadLimit=128*1024*1024, jsonLimit=16384;
const extensions=new Set(['.mp3','.wav','.flac','.ogg','.opus','.aac','.m4a']);
const playlistActions=new Set(['playlist-save','playlist-delete','playlist-cancel']);
const scheduleActions=new Set(['schedule-save','schedule-delete']);
const campaignActions=new Set(['campaign-save','campaign-delete','campaign-limit']);
const actions=new Set(['import','edit','archive','restore','repair',...playlistActions,...scheduleActions,'jingle-save',...campaignActions,'presenter-command','audio-settings-save','station-start','station-stop']);
const assetView=a=>({id:a.id,kind:a.kind,title:a.title,artist:a.artist,durationSeconds:a.durationSeconds,archived:!!a.archived});
class RequestError extends Error {constructor(status,message){super(message);this.status=status;}}
function check(ok,status,message){if(!ok)throw new RequestError(status,message);}
function length(req,limit){const value=req.headers['content-length'];check(typeof value==='string'&&/^\d+$/.test(value),411,'Content-Length required');const n=Number(value);check(Number.isSafeInteger(n)&&n>0,400,'Empty or invalid request');check(n<=limit,413,'Request exceeds size limit');return n;}
async function consume(req,limit,write){const expected=length(req,limit);let bytes=0;for await(const chunk of req){bytes+=chunk.length;check(bytes<=expected,413,'Request exceeds declared size');await write(chunk);}check(bytes===expected,400,'Incomplete request');}
async function jsonBody(req,limit=jsonLimit){check(req.headers['content-type']==='application/json',415,'JSON required');const chunks=[];await consume(req,limit,b=>chunks.push(b));let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new RequestError(400,'Invalid JSON');}check(body&&typeof body==='object'&&!Array.isArray(body),400,'Invalid request body');return body;}
function uploadName(name){check(typeof name==='string'&&name.length<=200&&name===name.trim()&&!/[\\/:*?"<>|\x00-\x1f]/.test(name),400,'Invalid filename');const ext=extname(name).toLowerCase();const stem=name.slice(0,-ext.length);check(extensions.has(ext)&&stem.trim()&&!/[. ]$/.test(stem)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem),400,'Unsupported filename or audio format');return name;}
const knownErrors=new Map([['Asset is referenced by station configuration','Remove the media from active and pending programming first.'],['Asset has an active playback or jingle obligation','Media has an active playback or mandatory jingle obligation.'],['Asset is queued by automation','Media is queued by automation.'],['Asset is archived; restore it explicitly','Matching media is archived; restore it instead.'],['Managed asset is damaged','Matching managed media is damaged. Restore the original file.']]);
async function repair(station,id){
  const a=station.db.getAsset(id);check(a&&await station.library.verify(id),409,'Restore the original managed audio before repair');
  const {prepareAudio}=await import('../../packages/audio-engine/src/decode.mjs');
  const {inspectSilence,SAMPLE_RATE}=await import('../../packages/audio-engine/src/pcm.mjs');
  const item=await prepareAudio(station.library.pathFor(id),a.kind);
  try{check(!(await inspectSilence(item)).silent&&Math.abs(item.frames/SAMPLE_RATE-a.durationSeconds)<=0.05,422,'Media failed playback validation');station.db.clearQuarantine(id);}finally{await item.dispose();}
}
// One in-process write at a time; SQLite still protects cross-process references.
// The random token is only readable from the same-origin loopback workspace.
export function createMediaRoutes(station,{repairAsset=repair,timezone='Africa/Johannesburg',presenter=null,audioSettings=null,lifecycle=null}={}){
  const token=randomBytes(32).toString('hex');let busy=false;
  return async function route(req,url,origin){
    if(!station)return null;
    if(url.pathname==='/api/v1/operator-token'&&req.method==='GET')return {status:200,body:{token}};
    if(url.pathname==='/api/v1/playlists'&&['GET','HEAD'].includes(req.method)){
      try{return {status:200,body:playlistView(station,url,timezone)};}catch(error){if(error instanceof PlaylistError)return {status:error.status,body:{error:error.message}};return {status:503,body:{error:'Playlist service unavailable'}};}
    }
    if(url.pathname==='/api/v1/schedule'&&['GET','HEAD'].includes(req.method)){
      try{return {status:200,body:scheduleView(station,timezone)};}catch{return {status:503,body:{error:'Schedule service unavailable'}};}
    }
    if(url.pathname==='/api/v1/jingles'&&['GET','HEAD'].includes(req.method)){
      try{return {status:200,body:jingleView(station,timezone)};}catch{return {status:503,body:{error:'Jingle service unavailable'}};}
    }
    if(url.pathname==='/api/v1/campaigns'&&['GET','HEAD'].includes(req.method)){
      try{return {status:200,body:campaignView(station,url,timezone)};}catch(error){if(error instanceof PlaylistError)return {status:error.status,body:{error:error.message}};return {status:503,body:{error:'Campaign service unavailable'}};}
    }
    if(url.pathname==='/api/v1/presenter'&&['GET','HEAD'].includes(req.method)){
      const state=presenter?await presenter.status():{connected:false,current:null,microphone:{available:false,muted:true,gainDb:0},queued:[],blocked:false};
      if(!state.connected){
        const desired=configurationView(station.db),cfg=desired.config;
        const id=cfg?.fallbackId??(cfg?.playlists.length===1?cfg.playlists[0].id:null),p=cfg?.playlists.find(x=>x.id===id);
        if(p){const unavailable=new Set(station.db.quarantinedAssets().map(x=>x.assetId));state.playlist={id:p.id,shuffle:p.shuffle,total:p.tracks.length};state.playQueue=p.tracks.map(id=>{const a=station.db.getAsset(id);return {id,kind:'music',role:unavailable.has(id)?'unavailable':'waiting',title:a?.title??'Unavailable media',artist:a?.artist??'',durationSeconds:a?.durationSeconds??0};});}
        state.configurationPending=desired.pending;state.configurationRevision=desired.revision;
      }
      return {status:200,body:{...state,...(lifecycle?{lifecycle:await lifecycle.status(state)}:{})}};
    }
    if(['/api/v1/audio-settings','/api/v1/audio-devices'].includes(url.pathname)&&['GET','HEAD'].includes(req.method)){
      if(!audioSettings)return {status:503,body:{error:'Audio settings unavailable.'}};
      try{return {status:200,body:await (url.pathname==='/api/v1/audio-settings'?audioSettings.read():audioSettings.discover())};}catch(e){return {status:e instanceof AudioSettingsError?e.status:503,body:{error:e instanceof AudioSettingsError?e.message:'Audio settings unavailable.'}};}
    }
    if(url.pathname==='/api/v1/lifecycle'&&['GET','HEAD'].includes(req.method)){
      try{check(lifecycle,503,'Station lifecycle unavailable.');return {status:200,body:await lifecycle.status()};}
      catch{return {status:503,body:{error:'Station lifecycle unavailable.'}};}
    }
    const action=url.pathname.startsWith('/api/v1/media/')?url.pathname.slice('/api/v1/media/'.length):'';
    if(!actions.has(action)||req.method!=='POST')return null;
    try{
      const supplied=req.headers['x-radiolab-token'];
      check(req.headers.origin===origin&&typeof supplied==='string'&&/^[a-f0-9]{64}$/.test(supplied)&&timingSafeEqual(Buffer.from(supplied),Buffer.from(token)),403,'Local operator authorisation required');
      // Presenter commands bypass the long-running media upload lock. The
      // active playout process validates and applies each command synchronously.
      if(action==='presenter-command'){
        check(presenter,503,'Playout control unavailable.');
        return {status:200,body:await presenter.command(await jsonBody(req,4096))};
      }
      if(action==='station-start'||action==='station-stop'){
        check(lifecycle,503,'Station lifecycle unavailable.');const body=await jsonBody(req,4096);
        return {status:202,body:await (action==='station-start'?lifecycle.start():lifecycle.stop(body))};
      }
      check(!busy,409,'Another operator operation is in progress');busy=true;
      try{
        if(action==='audio-settings-save'){check(audioSettings,503,'Audio settings unavailable.');return {status:200,body:await audioSettings.save(await jsonBody(req,4096))};}
        if(action==='import'){
          check(req.headers['content-type']==='application/octet-stream',415,'Raw audio required');
          const kind=url.searchParams.get('kind');check(['music','jingle','advert'].includes(kind),400,'Invalid media type');
          const name=uploadName(url.searchParams.get('name'));length(req,uploadLimit);
          const dir=await mkdtemp(join(tmpdir(),'radiolab-upload-'));let file;
          try{
            const path=join(dir,name);file=await open(path,'wx');
            await consume(req,uploadLimit,async chunk=>{let offset=0;while(offset<chunk.length){const {bytesWritten}=await file.write(chunk,offset,chunk.length-offset);if(!bytesWritten)throw Error('Upload write failed');offset+=bytesWritten;}});
            await file.close();file=null;
            const result=await station.library.importFile(path,kind);
            return {status:result.duplicate?200:201,body:{asset:{...assetView(result.asset),quarantined:station.db.quarantinedAssets().some(q=>q.assetId===result.asset.id)},duplicate:result.duplicate}};
          }finally{try{await file?.close();}finally{await rm(dir,{recursive:true,force:true});}}
        }
        if(campaignActions.has(action))return {status:200,body:mutateCampaign(station,action,await jsonBody(req),timezone)};
        if(action==='jingle-save')return {status:200,body:saveJingles(station,await jsonBody(req,512*1024),timezone)};
        if(scheduleActions.has(action))return {status:200,body:mutateSchedule(station,action,await jsonBody(req))};
        if(playlistActions.has(action))return {status:200,body:mutatePlaylist(station,action,await jsonBody(req,512*1024),timezone)};
        const body=await jsonBody(req),id=body.id;
        check(typeof id==='string'&&id.length>0&&id.length<=128,400,'Invalid media ID');
        check(station.db.getAsset(id),404,'Media not found');
        if(action==='edit'){
          check(typeof body.title==='string'&&body.title.trim()&&body.title.length<=512&&typeof body.artist==='string'&&body.artist.length<=512,400,'Invalid title or artist');
          return {status:200,body:{asset:assetView(station.db.editAsset(id,{title:body.title,artist:body.artist}))}};
        }
        if(action==='repair'){await repairAsset(station,id);return {status:200,body:{repaired:true}};}
        const asset=action==='archive'?station.db.archiveAsset(id):station.db.restoreAsset(id);
        return {status:200,body:{asset:assetView(asset)}};
      }finally{busy=false;}
    }catch(error){
      if(error instanceof RequestError||error instanceof PlaylistError||error instanceof ControlError||error instanceof AudioSettingsError||error instanceof LifecycleError)return {status:error.status,body:{error:error.message}};
      if(knownErrors.has(error.message))return {status:409,body:{error:knownErrors.get(error.message)}};
      if(action==='import'){
        console.error('Media import failed:',error?.code??'',error?.message??'Unknown error');
        if(error.code==='ENOENT'&&String(error.syscall??'').startsWith('spawn'))return {status:503,body:{error:'FFprobe could not be started. The private audio runtime is unavailable.'}};
        if(error.code==='ENOSPC')return {status:507,body:{error:'Not enough disk space for this audio file.'}};
        if(['EACCES','EPERM'].includes(error.code))return {status:503,body:{error:'Audio storage is not writable. Check station folder permissions.'}};
        if(error.message==='Unsupported audio or missing duration')return {status:422,body:{error:'No supported audio stream or valid duration was found.'}};
        return {status:422,body:{error:'FFprobe or managed audio import failed. Check that the file plays normally; details are in desktop-host.log.'}};
      }
      return {status:action==='repair'?422:503,body:{error:action==='repair'?'Repair validation failed. Check the original managed audio.':'Media operation failed.'}};
    }
  };
}
