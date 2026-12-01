import { randomUUID, randomBytes } from 'node:crypto';
import { AutomationEngine } from '../../../dist/automation-engine/src/index.js';
import { Scheduler } from '../../../dist/scheduler/src/index.js';
import { PlaylistRotation } from '../../../dist/playlist-engine/src/index.js';

// Repeat the same random decisions when checking a prepared candidate at its actual start.
function seeded(seed) {
  let n=seed>>>0;
  return ()=>{n=(n+0x6D2B79F5)>>>0;let t=Math.imul(n^(n>>>15),1|n);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};
}
const same=(a,b)=>a?.assetId===b?.assetId&&a?.kind===b?.kind&&a?.playlistId===b?.playlistId&&a?.campaignId===b?.campaignId&&a?.token===b?.token;
// Reconcile runtime rotation against the latest authoritative configuration.
// The outstanding item, token and playback journal remain unchanged for retained programmes.
export function migrateCheckpoint(db, previous, next, checkpoint, random=Math.random) {
    const engine=new AutomationEngine(next,db,random);
    const old=previous.playlists.find(p=>p.id===checkpoint.playlistId);
    const active=next.playlists.find(p=>p.id===checkpoint.playlistId);
    const jingles=new Set(next.assets.filter(a=>a.kind==='jingle').map(a=>a.id));
    const manual=checkpoint.manualJingles.filter(id=>jingles.has(id));
    if(active&&old) {
      const prior=checkpoint.rotation, members=new Set(active.tracks);
      let rotation=prior;
      if(prior){
        const oldIds=new Set(old.tracks),remaining=new Set(prior.bag.filter(id=>members.has(id)));
        const added=active.tracks.filter(id=>!oldIds.has(id));
        for(const id of added)remaining.add(id);
        const bag=prior.cycle===0?[]:(!active.shuffle&&prior.cycle===1?active.tracks.filter(id=>remaining.has(id)):[...prior.bag.filter(id=>members.has(id)),...added]);
        const pendingIds=new Set(bag),previousOrder=prior.order??old.tracks;
        const prefix=previousOrder.filter(id=>members.has(id)&&!pendingIds.has(id));
        const order=prior.cycle?[...prefix,...bag]:[];
        rotation={...prior,bag,order,last:members.has(prior.last)?prior.last:null};
      }
      engine.restore({...checkpoint,rotation,introPending:checkpoint.introPending||old.introJingleId!==active.introJingleId,manualJingles:manual,regularJingles:checkpoint.regularJingles.map(ids=>ids.filter(id=>jingles.has(id))).filter(ids=>ids.length)});
    } else if(active) {
      engine.restore({...engine.snapshot(),playlistId:active.id,key:checkpoint.key,rotation:new PlaylistRotation(active,random).snapshot(),introPending:true,token:checkpoint.token,lastTime:checkpoint.lastTime,manualJingles:manual});
    } else {
      engine.restore({...engine.snapshot(),token:checkpoint.token,lastTime:checkpoint.lastTime,manualJingles:manual});
    }
    return engine.snapshot();
  }

// The caller must stop the previous audio process before requesting explicit takeover.
export class PersistentAutomation {
  #owner=randomUUID();
  #db;
  #random;
  constructor(db,{random=Math.random,recover=false,now=new Date()}={}) {
    this.#db=db; this.#random=random;
    db.atomic(()=>{
      const station=db.loadStation(); if(!station) throw Error('Configure station before starting automation');
      const state=db.loadAutomation();
      if(state?.owner && !recover) throw Error('Station already has an owner; stop it before recovery');
      if(state && state.revision!==station.revision) throw Error('Checkpoint configuration revision mismatch');
      const engine=new AutomationEngine(station.config,db,random);
      if(state) engine.restore(state.checkpoint);
      if((db.openPlayback()?.id??null)!==(state?.playbackId??null)) throw Error('Unreconciled playback journal');
      const tail=db.openTail();
      if(tail){
        if(!state?.playbackId||engine.playing?.kind!=='music')throw Error('Unreconciled crossfade journal');
        db.finishPlayback(tail.id,'interrupted',new Date(Math.max(+now,Date.parse(tail.startedAt))));
        const checkpoint=engine.snapshot();engine.restore({...checkpoint,completedSongs:Math.max(0,checkpoint.completedSongs-1)});
      }
      if(state?.playbackId) {
        const item=engine.playing; if(!item) throw Error('Checkpoint has no outstanding item');
        const ended=new Date(Math.max(+now,Date.parse(item.startedAt),state.checkpoint.lastTime??0));
        db.finishPlayback(state.playbackId,'interrupted',ended);
        engine.finish(item.token,'failed',ended);
        // An interruption is not a media failure; retry mandatory jingles and intros.
        engine.clearFault();
      } else if(engine.playing) throw Error('Checkpoint has no playback journal ID');
      const owed=db.pendingJingle();
      if(owed && engine.snapshot().owedJingle!==owed.postAdJingleId) throw Error('Unreconciled post-ad jingle obligation');
      db.saveAutomation(this.#owner,station.revision,engine.snapshot(),null);
    });
  }
  #run(fn, applyPending=false, random=this.#random) {
    return this.#db.atomic(()=>{
      if(applyPending) this.#db.applyPending(this.#owner,(old,next,checkpoint)=>migrateCheckpoint(this.#db,old,next,checkpoint,this.#random));
      const station=this.#db.loadStation(), state=this.#db.loadAutomation();
      if(!station||!state||state.owner!==this.#owner||state.revision!==station.revision) throw Error('Station ownership or configuration changed');
      const engine=new AutomationEngine(station.config,this.#db,random,new Set(this.#db.quarantinedAssets().map(a=>a.assetId)));
      engine.restore(state.checkpoint);
      const result=fn(engine,state);
      this.#db.saveAutomation(this.#owner,station.revision,engine.snapshot(),state.playbackId);
      return result;
    });
  }
  next(now=new Date(), random=this.#random) {
    return this.#run((engine,state)=>{
      const item=engine.next(now); if(!item) return null;
      if(!state.playbackId) {
        const owed=this.#db.pendingJingle();
        state.playbackId=this.#db.beginPlayback(item,{postAdJingleId:item.kind==='advert'?engine.snapshot().owedJingle:null,afterAdId:owed?.id??null});
      }
      return {...item,playbackId:state.playbackId};
    },true,random);
  }
  // Roll back the speculative journal, configuration activation and checkpoint together.
  preview(now=new Date(), seed=randomBytes(4).readUInt32LE()) {
    if(!Number.isInteger(seed))throw Error('Invalid preview seed'); const rollback={}; let result;
    try {this.#db.atomic(()=>{if(this.#db.openPlayback()) throw Error('Cannot preview while a play is active'); const item=this.next(now,seeded(seed));result=item?{seed,item}:null;throw rollback;});}
    catch(error){if(error!==rollback)throw error;}
    return result;
  }
  // Predict the next item after natural completion without committing either play.
  previewFollowing(playbackId, end, playableDurationSeconds, seed=randomBytes(4).readUInt32LE()) {
    const rollback={}; let result;
    try {this.#db.atomic(()=>{
      this.finish(playbackId,'completed',end,playableDurationSeconds);
      const item=this.next(end,seeded(seed));result=item?{seed,item}:null;
      throw rollback;
    });} catch(error){if(error!==rollback)throw error;}
    return result;
  }
  // Predict the actual skip boundary, not a natural completion that can insert a different break.
  previewAfterSkip(playbackId, at, seed=randomBytes(4).readUInt32LE()) {
    const rollback={};let result;
    try{this.#db.atomic(()=>{
      this.finish(playbackId,'skipped',at);
      const item=this.next(at,seeded(seed));result=item?{seed,item}:null;throw rollback;
    });}catch(error){if(error!==rollback)throw error;}
    return result;
  }
  configurationStamp(){
    return this.#db.configurationStamp();
  }
  claim(preview,now=new Date()) {
    if(!preview||!Number.isInteger(preview.seed)||!preview.item)throw Error('Invalid preparation');
    const rollback={};
    try{return this.#db.atomic(()=>{if(this.#db.openPlayback())throw Error('Cannot claim while a play is active');const item=this.next(now,seeded(preview.seed));if(!item||!same(item,preview.item))throw rollback;return item;});}
    catch(error){if(error===rollback)return null;throw error;}
  }
  // Only music can overlap, and only when both the start and natural end of
  // the outgoing track predict the same next music item. No ads or intros overlap.
  claimOverlap(preview,outgoingId,now,end,playableDurationSeconds) {
    return this.#db.atomic(()=>{
      const station=this.#db.loadStation(),state=this.#db.loadAutomation();
      if(!station||!state||state.owner!==this.#owner||state.revision!==station.revision)throw Error('Station ownership or configuration changed');
      const cp=state.checkpoint,old=cp.outstanding;
      if(playableDurationSeconds!==undefined&&(!old||old.kind!=='music'||!Number.isFinite(playableDurationSeconds)||playableDurationSeconds<=0||playableDurationSeconds>old.durationSeconds+0.05))throw Error('Invalid trimmed music duration');
      if(!preview||preview.item?.kind!=='music'||!Number.isInteger(preview.seed)||!old||old.kind!=='music'||(old.finalSong&&playableDurationSeconds===undefined)||state.playbackId!==outgoingId||this.#db.openTail()||this.#db.loadPending()||this.#db.pendingJingle()||cp.fault||cp.owedJingle||+now<(cp.lastTime??0)||+end-+now<=0||+end-+now>5000||+end<Date.parse(old.startedAt)+(playableDurationSeconds??old.durationSeconds)*1000-50)return null;
      const scheduler=new Scheduler(station.config.slots,station.config.timezone);
      if(playableDurationSeconds!==undefined&&scheduler.willHandover(new Date(old.startedAt),playableDurationSeconds,cp.key))return null;
      const occurrence=scheduler.resolve(now);
      if((occurrence&&occurrence.key!==cp.key)||scheduler.willHandover(now,(+end-+now)/1000,cp.key))return null;
      const plan=at=>{
        const engine=new AutomationEngine(station.config,this.#db,seeded(preview.seed),new Set(this.#db.quarantinedAssets().map(a=>a.assetId)));
        engine.restore({...cp,outstanding:null,completedSongs:cp.completedSongs+1,afterSong:true,breakAds:[]});
        const item=engine.next(at);return {engine,item};
      };
      const future=plan(end),actual=plan(now);
      if(!actual.item||!same(actual.item,preview.item)||!same(future.item,preview.item)||actual.item.playlistId!==old.playlistId||actual.item.assetId===old.assetId||actual.engine.snapshot().key!==cp.key)return null;
      const id=this.#db.beginOverlap(outgoingId,actual.item);
      this.#db.saveAutomation(this.#owner,station.revision,actual.engine.snapshot(),id);
      return {...actual.item,playbackId:id};
    });
  }
  finishOverlap(outgoingId,now=new Date(),playableDurationSeconds) {
    return this.#run(engine=>{
      if(this.#db.openTail()?.id!==outgoingId||engine.playing?.kind!=='music')throw Error('Unknown outgoing song');
      this.#db.finishPlayback(outgoingId,'completed',now,playableDurationSeconds);
    });
  }
  interrupt(playbackId,now=new Date()) {
    return this.#run((engine,state)=>{
      if(!playbackId||state.playbackId!==playbackId||!engine.playing)throw Error('Unknown or stale durable playback ID');
      const tail=this.#db.openTail();
      if(tail){this.#db.finishPlayback(tail.id,'interrupted',now);const cp=engine.snapshot();engine.restore({...cp,completedSongs:Math.max(0,cp.completedSongs-1)});}
      this.#db.finishPlayback(playbackId,'interrupted',now);
      engine.finish(engine.playing.token,'failed',now);engine.clearFault();state.playbackId=null;
    });
  }
  finish(playbackId,outcome,now=new Date(),playableDurationSeconds) {
    return this.#run((engine,state)=>{
      if(!playbackId||state.playbackId!==playbackId||!engine.playing) throw Error('Unknown or stale durable playback ID');
      if(this.#db.openTail())throw Error('Finish outgoing overlap first');
      engine.finish(engine.playing.token,outcome,now,playableDurationSeconds);
      this.#db.finishPlayback(playbackId,outcome,now,playableDurationSeconds);
      state.playbackId=null;
    });
  }
  failMedia(playbackId,reason,now=new Date()) {
    return this.#db.atomic(()=>{
      const state=this.#db.loadAutomation();
      if(!state||state.owner!==this.#owner||state.playbackId!==playbackId||!state.checkpoint.outstanding)throw Error('Unknown or stale durable playback ID');
      const id=state.checkpoint.outstanding.assetId;
      this.finish(playbackId,'failed',now);
      this.#db.quarantineAsset(id,reason,now);
    });
  }
  requestJingle(id) { return this.#run(engine=>engine.requestJingle(id)); }
  clearFault() { return this.#run(engine=>engine.clearFault()); }
  status() { return this.#run(engine=>engine.snapshot()); }
  adReport(date) { return this.#run(engine=>engine.adReport(date)); }
  release() {
    this.#db.atomic(()=>{
      const state=this.#db.loadAutomation();
      if(!state||state.owner!==this.#owner||state.playbackId) throw Error('Cannot release active or stale owner');
      this.#db.saveAutomation('',state.revision,state.checkpoint,null);
    });
  }
  reset() { return this.#db.resetAutomation(this.#owner); }
}
