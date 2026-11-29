import { randomUUID, randomBytes } from 'node:crypto';
import { AutomationEngine } from '../../../dist/automation-engine/src/index.js';
import { PlaylistRotation } from '../../../dist/playlist-engine/src/index.js';

// Repeat the same random decisions when checking a prepared candidate at its actual start.
function seeded(seed) {
  let n=seed>>>0;
  return ()=>{n=(n+0x6D2B79F5)>>>0;let t=Math.imul(n^(n>>>15),1|n);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};
}
const same=(a,b)=>a?.assetId===b?.assetId&&a?.kind===b?.kind&&a?.playlistId===b?.playlistId&&a?.campaignId===b?.campaignId&&a?.token===b?.token;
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
  #migrate(previous, next, checkpoint) {
    const engine=new AutomationEngine(next,this.#db,this.#random);
    const old=previous.playlists.find(p=>p.id===checkpoint.playlistId);
    const active=next.playlists.find(p=>p.id===checkpoint.playlistId);
    const jingles=new Set(next.assets.filter(a=>a.kind==='jingle').map(a=>a.id));
    const manual=checkpoint.manualJingles.filter(id=>jingles.has(id));
    if(active&&old&&JSON.stringify(active)===JSON.stringify(old)) {
      const campaignIds=new Set(next.campaigns.map(c=>c.id));
      engine.restore({...checkpoint,manualJingles:manual,breakAds:checkpoint.breakAds.filter(id=>campaignIds.has(id)),regularJingles:checkpoint.regularJingles.map(ids=>ids.filter(id=>jingles.has(id))).filter(ids=>ids.length)});
    } else if(active) {
      engine.restore({...engine.snapshot(),playlistId:active.id,key:checkpoint.key,rotation:new PlaylistRotation(active,this.#random).snapshot(),introPending:true,token:checkpoint.token,lastTime:checkpoint.lastTime,manualJingles:manual});
    } else {
      engine.restore({...engine.snapshot(),token:checkpoint.token,lastTime:checkpoint.lastTime,manualJingles:manual});
    }
    return engine.snapshot();
  }
  #run(fn, applyPending=false, random=this.#random) {
    return this.#db.atomic(()=>{
      if(applyPending) this.#db.applyPending(this.#owner,(old,next,checkpoint)=>this.#migrate(old,next,checkpoint));
      const station=this.#db.loadStation(), state=this.#db.loadAutomation();
      if(!station||!state||state.owner!==this.#owner||state.revision!==station.revision) throw Error('Station ownership or configuration changed');
      const engine=new AutomationEngine(station.config,this.#db,random);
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
  preview(now=new Date()) {
    const seed=randomBytes(4).readUInt32LE(); const rollback={}; let result;
    try {this.#db.atomic(()=>{if(this.#db.openPlayback()) throw Error('Cannot preview while a play is active'); const item=this.next(now,seeded(seed));result=item?{seed,item}:null;throw rollback;});}
    catch(error){if(error!==rollback)throw error;}
    return result;
  }
  claim(preview,now=new Date()) {
    if(!preview||!Number.isInteger(preview.seed)||!preview.item)throw Error('Invalid preparation');
    const rollback={};
    try{return this.#db.atomic(()=>{if(this.#db.openPlayback())throw Error('Cannot claim while a play is active');const item=this.next(now,seeded(preview.seed));if(!item||!same(item,preview.item))throw rollback;return item;});}
    catch(error){if(error===rollback)return null;throw error;}
  }
  interrupt(playbackId,now=new Date()) {
    return this.#run((engine,state)=>{
      if(!playbackId||state.playbackId!==playbackId||!engine.playing)throw Error('Unknown or stale durable playback ID');
      this.#db.finishPlayback(playbackId,'interrupted',now);
      engine.finish(engine.playing.token,'failed',now);engine.clearFault();state.playbackId=null;
    });
  }
  finish(playbackId,outcome,now=new Date()) {
    return this.#run((engine,state)=>{
      if(!playbackId||state.playbackId!==playbackId||!engine.playing) throw Error('Unknown or stale durable playback ID');
      engine.finish(engine.playing.token,outcome,now);
      this.#db.finishPlayback(playbackId,outcome,now);
      state.playbackId=null;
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
