import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
export class LifecycleError extends Error {constructor(status,message){super(message);this.status=status;}}
const check=(ok,status,message)=>{if(!ok)throw new LifecycleError(status,message);};
const script=fileURLToPath(new URL('./playout-main.mjs',import.meta.url));
export function createLifecycle(config,station,presenter,{spawnWorker=spawn,workerArgs=[script,'--listen']}={}){
  let worker=null,lastExit=null,busy=false,closing=false;
  async function status(connection){
    connection??=await presenter.status();const state=station.status(),cfg=station.db.loadStation()?.config;
    const configured=!!(cfg?.playlists.length&&(cfg.fallbackId||cfg.slots.length));
    const w=worker,matched=!!(w&&connection.connected&&connection.launchId===w.id);
    const phase=w?w.stopping?'stopping':matched?'running':state.plannerOwned?'connecting':'starting':connection.connected?'external':state.plannerOwned?'recovery-required':lastExit&&!lastExit.clean?'failed':'stopped';
    return {phase,configured,plannerOwned:state.plannerOwned,connected:connection.connected,managed:!!w,launchId:w?.id??null,session:connection.connected?connection.session:null,lastExit,canStart:!closing&&!busy&&!w&&!connection.connected&&!state.plannerOwned&&configured,canStop:!closing&&(w?!w.stopping&&w.child.connected:connection.connected)};
  }
  async function start(){
    check(!busy&&!closing&&!worker,409,'A station operation or playout process is already active.');busy=true;
    try{
      const connection=await presenter.status(),state=station.status(),cfg=station.db.loadStation()?.config;
      check(!connection.connected&&!state.plannerOwned,409,'Playout already owns the station. If recovery is needed, stop the old process first.');
      check(cfg?.playlists.length&&(cfg.fallbackId||cfg.slots.length),422,'Configure a playlist and a schedule or fallback before starting.');
      check(!closing,409,'Station service is shutting down.');
      const id=randomUUID();let fd,child;
      try{fd=openSync(join(config.dataDir,'playout.log'),'a',0o600);child=spawnWorker(process.execPath,workerArgs,{windowsHide:true,detached:true,stdio:['ignore','ignore',fd,'ipc'],env:{...process.env,RADIOLAB_DATA_DIR:config.dataDir,RADIOLAB_TIMEZONE:config.timezone,RADIOLAB_LAUNCH_ID:id}});}finally{if(fd!==undefined)closeSync(fd);}
      const w={id,child,stopping:false};worker=w;lastExit=null;
      w.done=new Promise(resolve=>{let error=false;child.on('error',()=>{error=true;});child.once('close',(code,signal)=>{if(worker===w){worker=null;lastExit={code,signal,clean:!error&&code===0,at:new Date().toISOString()};}resolve();});});
      child.unref();child.channel?.unref();
      return {accepted:true,message:'Playout launch requested. Wait for the live control connection.'};
    }finally{busy=false;}
  }
  async function stop(body){
    if(worker){const w=worker;check(body.launchId===w.id,409,'Playout process changed. Refresh before stopping.');check(!w.stopping&&w.child.connected,409,'Playout is already stopping or its control channel is unavailable.');w.stopping=true;
      try{await new Promise((resolve,reject)=>w.child.send({type:'radio-stop'},e=>e?reject(e):resolve()));}catch{if(worker===w)w.stopping=false;throw new LifecycleError(503,'Stop acknowledgement unavailable. Refresh before retrying.');}
      return {accepted:true,message:'Graceful stop requested. Wait for playout to release ownership.'};
    }
    const connection=await presenter.status();check(connection.connected&&typeof body.session==='string'&&body.session===connection.session,409,'Playout session changed or is unavailable.');
    return presenter.command({session:body.session,action:'stop'});
  }
  async function shutdown(){closing=true;const w=worker;if(!w)return;if(!w.stopping&&w.child.connected){try{await stop({launchId:w.id});}catch{}}
    // Never force-kill an audio process or claim its database owner automatically.
    const timeout=new AbortController();try{await Promise.race([w.done,sleep(15000,undefined,{signal:timeout.signal}).catch(()=>{})]);}finally{timeout.abort();}
    if(worker===w&&w.child.connected)w.child.disconnect();
  }
  return {status,start,stop,shutdown};
}
