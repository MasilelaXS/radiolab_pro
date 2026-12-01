import { configurationView } from './playlists.mjs';
// Read-only local operator projections. No filesystem paths or media hashes.
function integer(query, key, fallback, min, max) {
  const value=query.get(key);
  if(value===null)return fallback;
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)throw Error('Invalid '+key);
  return Number(value);
}
const publicAsset=a=>({id:a.id,kind:a.kind,title:a.title,artist:a.artist,durationSeconds:a.durationSeconds,archived:!!a.archived});
export function workspaceRoute(station, url, timezone, now=new Date()) {
  if(!station)return null;
  const path=url.pathname,query=url.searchParams,db=station.db;
  if(!['/api/v1/workspace','/api/v1/library','/api/v1/programming','/api/v1/history'].includes(path))return null;
  let limit,offset,kind,search,archived;
  try {
    limit=integer(query,'limit',50,1,100);offset=integer(query,'offset',0,0,1000000);
    kind=query.get('kind')??'all';search=query.get('search')??'';archived=query.get('archived')??'0';
    if(!['all','music','jingle','advert'].includes(kind)||search.length>200||!['0','1'].includes(archived))throw Error('Invalid library filters');
  } catch(error){return {status:400,body:{error:error.message}};}
  const title=id=>{const a=typeof id==='string'?db.getAsset(id):null;return a?{title:a.title,artist:a.artist}: {title:'Unavailable media',artist:''};};
  const formatHistory=row=>({id:row.id,kind:row.kind,assetId:row.assetId,playlistId:row.playlistId,startedAt:row.startedAt,completedAt:row.completedAt,outcome:row.outcome,...title(row.assetId)});
  if(path==='/api/v1/library') {
    const blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
    const rows=db.listAssets({kind:kind==='all'?null:kind,search,offset,limit:limit+1,includeArchived:archived==='1'});
    return {status:200,body:{items:rows.slice(0,limit).map(a=>({...publicAsset(a),quarantined:blocked.has(a.id)})),offset,hasMore:rows.length>limit}};
  }
  if(path==='/api/v1/history'){
    const rows=db.history(limit+1,offset);
    return {status:200,body:{timezone,items:rows.slice(0,limit).map(formatHistory),offset,hasMore:rows.length>limit}};
  }
  const saved=configurationView(db),config=saved.activeConfig,pending=saved.pending,desired=saved.config;
  const playlists=(desired?.playlists??[]).map(p=>({id:p.id,tracks:p.tracks.length,shuffle:p.shuffle,intro:title(p.introJingleId).title,generalEvery:p.jingles.generalEvery,specialEvery:p.jingles.specialEvery}));
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  const date=[parts.year,parts.month,parts.day].join('-');
  const campaigns=station.adReport(date).map(r=>({...r,title:title(config.campaigns.find(c=>c.id===r.campaignId)?.assetId).title}));
  if(path==='/api/v1/programming')return {status:200,body:{revision:saved?.revision??0,pending:!!pending,editToken:saved.editToken,playlists,slots:desired?.slots??[],campaigns,date,fallbackId:desired?.fallbackId??null}};
  const status=station.status(),state=db.loadAutomation();
  const active=state?.checkpoint?.outstanding;
  const current=active&&status.playbackOutstanding?{kind:active.kind,playlistId:active.playlistId,startedAt:active.startedAt,durationSeconds:active.durationSeconds,...title(active.assetId)}:null;
  return {status:200,body:{...status,timezone,date,current,fault:state?.checkpoint?.fault??null,playlistCount:playlists.length,slotCount:desired?.slots.length??0,quarantineCount:db.quarantinedAssets().length,campaigns,recent:db.history(5,0).map(formatHistory)}};
}
