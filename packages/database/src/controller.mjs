import { randomUUID } from 'node:crypto';
import { AutomationEngine } from '../../../dist/automation-engine/src/index.js';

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
  #run(fn) {
    return this.#db.atomic(()=>{
      const station=this.#db.loadStation(), state=this.#db.loadAutomation();
      if(!station||!state||state.owner!==this.#owner||state.revision!==station.revision) throw Error('Station ownership or configuration changed');
      const engine=new AutomationEngine(station.config,this.#db,this.#random);
      engine.restore(state.checkpoint);
      const result=fn(engine,state);
      this.#db.saveAutomation(this.#owner,station.revision,engine.snapshot(),state.playbackId);
      return result;
    });
  }
  next(now=new Date()) {
    return this.#run((engine,state)=>{
      const item=engine.next(now); if(!item) return null;
      if(!state.playbackId) {
        const owed=this.#db.pendingJingle();
        state.playbackId=this.#db.beginPlayback(item,{postAdJingleId:item.kind==='advert'?engine.snapshot().owedJingle:null,afterAdId:owed?.id??null});
      }
      return {...item,playbackId:state.playbackId};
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
