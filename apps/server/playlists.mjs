// Playlist projections and narrow, revision-checked mutations.
export class PlaylistError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const check=(ok,status,message)=>{if(!ok)throw new PlaylistError(status,message);};
const validId=id=>typeof id==='string'&&id.trim()===id&&id.length>0&&id.length<=128&&!/[\x00-\x1f]/.test(id);
const validIds=(ids,max)=>Array.isArray(ids)&&ids.length<=max&&ids.every(validId)&&new Set(ids).size===ids.length;
const cadence=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000;
const baseConfig=timezone=>({timezone,playlists:[],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:2});
export function configurationView(db){
  if(db.configurationView)return db.configurationView();
  const saved=db.loadStation?.(),pending=db.loadPending?.();
  return {revision:saved?.revision??0,activeConfig:saved?.config,config:pending?.config??saved?.config,pending:!!pending,editToken:pending?.editToken??null};
}
export function playlistView(station,url,timezone){
  const db=station.db,desired=configurationView(db),cfg=desired.config??baseConfig(timezone);
  const blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
  const asset=id=>{const a=db.getAsset(id);return {id,title:a?.title??'Unavailable media',artist:a?.artist??'',durationSeconds:a?.durationSeconds??0,unavailable:!a||!!a.archived||blocked.has(id)};};
  const id=url.searchParams.get('id');
  const result={revision:desired.revision,pending:desired.pending,pendingRevision:desired.pending?desired.revision:null,editToken:desired.editToken,fallbackId:cfg.fallbackId??null,generalJingleCount:cfg.generalJingles.length,playlists:cfg.playlists.map(p=>({id:p.id,trackCount:p.tracks.length,shuffle:p.shuffle,scheduled:cfg.slots.some(s=>s.playlistId===p.id)}))};
  if(id!==null){check(validId(id),400,'Invalid playlist identifier');const p=cfg.playlists.find(p=>p.id===id);check(p,404,'Playlist not found');result.playlist={id:p.id,tracks:p.tracks.map(asset),shuffle:p.shuffle,intro:asset(p.introJingleId),special:p.jingles.specialIds.map(asset),generalEvery:p.jingles.generalEvery,specialEvery:p.jingles.specialEvery};}
  return result;
}
export function mutatePlaylist(station,action,body,timezone){
  check(Number.isSafeInteger(body.revision)&&body.revision>=0,400,'Invalid configuration revision');
  const db=station.db;
  return db.atomic(()=>{
    const saved=db.loadStation(),revision=saved?.revision??0,pending=db.loadPending();
    check(revision===body.revision,409,'Configuration changed. Reload before saving.');
    if(action==='playlist-cancel'){
      check(pending&&pending.baseRevision===revision&&(!pending.editToken||pending.editToken===body.editToken),409,'No matching pending configuration');
      db.cancelPending(revision);return {cancelled:true};
    }
    check(pending?!!pending.editToken&&body.editToken===pending.editToken:body.editToken==null,409,'Configuration changed. Reload before saving.');
    const cfg=structuredClone(pending?.config??saved?.config??baseConfig(timezone));
    if(action==='playlist-delete'){
      check(validId(body.id),400,'Invalid playlist identifier');
      check(cfg.playlists.some(p=>p.id===body.id),404,'Playlist not found');
      check(!cfg.slots.some(s=>s.playlistId===body.id)&&cfg.fallbackId!==body.id,409,'Remove schedule and fallback references before deleting this playlist.');
      cfg.playlists=cfg.playlists.filter(p=>p.id!==body.id);
    }else{
      const p=body.playlist;
      check(p&&validId(p.id)&&validIds(p.tracks,5000)&&p.tracks.length>0&&typeof p.shuffle==='boolean'&&validId(p.introJingleId)&&p.jingles&&validIds(p.jingles.specialIds,500)&&cadence(p.jingles.generalEvery)&&cadence(p.jingles.specialEvery)&&typeof body.fallback==='boolean'&&typeof body.create==='boolean',400,'Playlist requires unique tracks, an introduction and valid jingle settings.');
      const existing=cfg.playlists.find(p0=>p0.id===p.id);
      check(body.create?!existing:!!existing,409,body.create?'Playlist name already exists.':'Playlist no longer exists.');
      check(!p.jingles.generalEvery||cfg.generalJingles.length,400,'Configure general station jingles before enabling their cadence.');
      check(!p.jingles.specialEvery||p.jingles.specialIds.length,400,'Select special jingles before enabling their cadence.');
      const quarantined=new Set(db.quarantinedAssets().map(q=>q.assetId));
      const verify=(id,kind,previous)=>{const a=db.getAsset(id);check(a&&a.kind===kind&&!a.archived&&(!quarantined.has(id)||previous.includes(id)),422,'Selected media is unavailable or has an incompatible type.');};
      for(const id of p.tracks)verify(id,'music',existing?.tracks??[]);
      verify(p.introJingleId,'jingle',existing?[existing.introJingleId]:[]);
      for(const id of p.jingles.specialIds)verify(id,'jingle',existing?.jingles.specialIds??[]);
      const clean={...existing,id:p.id,tracks:[...p.tracks],shuffle:p.shuffle,introJingleId:p.introJingleId,jingles:{generalEvery:p.jingles.generalEvery,specialEvery:p.jingles.specialEvery,specialIds:[...p.jingles.specialIds]}};
      cfg.playlists=existing?cfg.playlists.map(p0=>p0.id===p.id?clean:p0):[...cfg.playlists,clean];
      if(body.fallback)cfg.fallbackId=p.id;else if(cfg.fallbackId===p.id)delete cfg.fallbackId;
    }
    try{const result=station.save(cfg,revision,body.editToken??null);return result.pending?{pending:true,revision:result.baseRevision}:{pending:false,revision:result.revision};}
    catch(error){if(/Cannot remove the active programme/.test(error.message))throw new PlaylistError(409,'The active programme cannot be deleted while audio or a mandatory jingle is outstanding. Edit its tracks instead.');if(/Removing active playlist requires a fallback/.test(error.message))throw new PlaylistError(409,'The active playlist requires an alternative fallback.');if(/Every programme needs a post-ad jingle/.test(error.message))throw new PlaylistError(422,'Every playlist needs an eligible post-advert jingle when campaigns exist.');throw new PlaylistError(422,'Playlist configuration rejected. Check schedule, fallback and jingle requirements.');}
  });
}
