import { PlaylistError, configurationView } from './playlists.mjs';
const check=(ok,status,message)=>{if(!ok)throw new PlaylistError(status,message);};
const id=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=128;
const ids=x=>Array.isArray(x)&&x.length<=500&&x.every(id)&&new Set(x).size===x.length;
const cadence=x=>Number.isSafeInteger(x)&&x>=0&&x<=10000;
const initial=timezone=>({timezone,playlists:[],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:2});
export function jingleView(station,timezone){
  const db=station.db;
  return db.atomic(()=>{
    const saved=configurationView(db),cfg=saved.config??initial(timezone),blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
    const asset=id=>{const a=db.getAsset(id);return {id,title:a?.title??'Unavailable jingle',artist:a?.artist??'',durationSeconds:a?.durationSeconds??0,unavailable:!a||a.kind!=='jingle'||!!a.archived||blocked.has(id)};};
    return {revision:saved?.revision??0,pending:saved.pending,editToken:saved.editToken,general:cfg.generalJingles.map(asset),campaigns:cfg.campaigns.length,playlists:cfg.playlists.map(p=>({id:p.id,intro:asset(p.introJingleId),special:p.jingles.specialIds.map(asset),generalEvery:p.jingles.generalEvery,specialEvery:p.jingles.specialEvery}))};
  });
}
export function saveJingles(station,body,timezone){
  check(Number.isSafeInteger(body.revision)&&body.revision>=0&&ids(body.generalIds)&&Array.isArray(body.policies)&&body.policies.length<=1000,400,'Invalid jingle configuration.');
  const db=station.db;
  return db.atomic(()=>{
    const saved=configurationView(db),revision=saved.revision;
    check(revision===body.revision,409,'Configuration changed. Reload before saving.');
    check(saved.pending?!!saved.editToken&&body.editToken===saved.editToken:body.editToken==null,409,'Configuration changed. Reload before saving.');
    const cfg=structuredClone(saved?.config??initial(timezone)),blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
    const available=i=>{const a=db.getAsset(i);return a&&a.kind==='jingle'&&!a.archived&&!blocked.has(i);};
    const verify=(i,previous)=>{const a=db.getAsset(i);check(a&&a.kind==='jingle'&&!a.archived&&(!blocked.has(i)||previous.includes(i)),422,'Selected jingle is unavailable or has an incompatible type.');};
    for(const i of body.generalIds)verify(i,cfg.generalJingles);
    const policies=new Map();
    for(const p of body.policies){
      check(p&&id(p.id)&&id(p.introId)&&ids(p.specialIds)&&cadence(p.generalEvery)&&cadence(p.specialEvery)&&!policies.has(p.id),400,'Invalid or duplicate playlist jingle policy.');
      const old=cfg.playlists.find(x=>x.id===p.id);check(old,404,'Playlist no longer exists.');
      verify(p.introId,[old.introJingleId]);for(const i of p.specialIds)verify(i,old.jingles.specialIds);
      policies.set(p.id,p);
    }
    cfg.generalJingles=[...body.generalIds];
    cfg.playlists=cfg.playlists.map(p=>{
      const edit=policies.get(p.id);
      return edit?{...p,introJingleId:edit.introId,jingles:{generalEvery:edit.generalEvery,specialEvery:edit.specialEvery,specialIds:[...edit.specialIds]}}:p;
    });
    for(const p of cfg.playlists){
      check(!p.jingles.generalEvery||cfg.generalJingles.length,422,'General jingle cadence requires a station jingle pool: '+p.id);
      check(!p.jingles.specialEvery||p.jingles.specialIds.length,422,'Special jingle cadence requires a playlist jingle pool: '+p.id);
      check(!cfg.campaigns.length||[...cfg.generalJingles,...p.jingles.specialIds].some(available),422,'Advertising requires an available post-advert jingle for '+p.id);
    }
    const result=station.save(cfg,revision,body.editToken??null);
    return result.pending?{pending:true,revision:result.baseRevision}:{pending:false,revision:result.revision};
  });
}
