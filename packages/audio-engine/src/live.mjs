import { open } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareAudio } from './decode.mjs';
import { inspectSilence, SAMPLE_RATE, FRAME_BYTES } from './pcm.mjs';

const BLOCK=960; // 20 ms
const silence=Buffer.alloc(BLOCK*FRAME_BYTES);
const peak=Math.floor(32767*10**(-1/20));
const limit=x=>Math.max(-peak,Math.min(peak,Math.round(x)));

// Accept a block only once and honour sink backpressure. A sink must not silently
// drop accepted PCM. A write timeout fails closed rather than billing lost audio.
export function writableSink(stream,{timeoutMs=5000}={}) {
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1)throw Error('Invalid sink timeout');
  let failure;
  const onError=error=>{failure=error;};stream.on('error',onError);
  return {
    async write(buffer){
      if(failure||stream.destroyed||stream.writableEnded)throw failure??Error('Audio sink is closed');
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{const error=Error('Audio sink write timed out');failure=error;reject(error);},timeoutMs);
        try {stream.write(buffer,error=>{clearTimeout(timer);if(error||failure)reject(error??failure);else resolve();});}
        catch(error){clearTimeout(timer);reject(error);}
      });
    },
    close(){stream.off('error',onError);}
  };
}
export class PcmClock {
  #deadline;
  constructor(sink,{monotonic=()=>performance.now(),wait=ms=>sleep(ms)}={}) {this.sink=sink;this.monotonic=monotonic;this.wait=wait;}
  async write(buffer){
    if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length%FRAME_BYTES||buffer.length>BLOCK*FRAME_BYTES)throw Error('Invalid PCM block');
    const now=this.monotonic();
    if(this.#deadline===undefined||now-this.#deadline>100)this.#deadline=now;
    try{await this.sink.write(buffer);}catch(cause){throw Object.assign(Error('Audio sink failed',{cause}),{code:'RADIOLAB_SINK'});}
    this.#deadline+=buffer.length/FRAME_BYTES/SAMPLE_RATE*1000;
    const remaining=this.#deadline-this.monotonic();if(remaining>0)await this.wait(remaining);
  }
}
async function readFrames(file,position,frames){
  const b=Buffer.alloc(frames*FRAME_BYTES);let offset=0;
  while(offset<b.length){const r=await file.read(b,offset,b.length-offset,position*FRAME_BYTES+offset);if(!r.bytesRead)throw Error('Truncated prepared audio');offset+=r.bytesRead;}
  return b;
}
function envelope(buffer,position,frames,fadeIn,fadeOut,skip=false){
  for(let i=0;i<buffer.length/FRAME_BYTES;i++){
    const p=position+i;
    const gain=Math.min(1,fadeIn?p/Math.max(1,fadeIn-1):1,fadeOut?(frames-1-p)/Math.max(1,fadeOut-1):1,skip?1-i/Math.max(1,buffer.length/FRAME_BYTES-1):1);
    for(let c=0;c<2;c++){const o=i*4+c*2;buffer.writeInt16LE(limit(buffer.readInt16LE(o)*gain),o);}
  }
  return buffer;
}
// Real-time sequential playout. True overlapping crossfades require a separate
// dual-item journal migration; never acknowledge an outgoing song prematurely.
export class LivePlayout {
  #skip=false; #running=false; #current=null;
  constructor({controller,library,sink,decoder=prepareAudio,clock,now=()=>new Date(),onEvent=()=>{},retryMs=5000,musicEdge=0.3,decoderOptions={}}){
    if(!Number.isFinite(retryMs)||retryMs<20||retryMs>60000||!Number.isFinite(musicEdge)||musicEdge<0||musicEdge>1)throw Error('Invalid live settings');
    Object.assign(this,{controller,library,decoder,clock:clock??new PcmClock(sink),now,onEvent,retryMs,musicEdge,decoderOptions});
  }
  get current(){return this.#current?{...this.#current}:null;}
  requestSkip(){if(this.#current?.kind!=='music')return false;this.#skip=true;return true;}
  async #idle(ms,signal){for(let i=0;i<Math.ceil(ms/20)&&!signal.aborted;i++)await this.clock.write(silence);}
  async #prepare(candidate,signal){
    let settled=false,result,error;
    const local=new AbortController();const cancel=()=>local.abort(signal.reason);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
    const job=Promise.resolve().then(()=>this.decoder(this.library.pathFor(candidate.item.assetId),candidate.item.kind,{...this.decoderOptions,signal:local.signal})).then(async item=>{
      result=item;
      if((await inspectSilence(item)).silent)throw Error('Prepared audio is silent');
      // FFprobe duration is used for scheduling and accounting. Refuse large discrepancies.
      if(Math.abs(item.frames/SAMPLE_RATE-candidate.item.durationSeconds)>0.05)throw Error('Decoded duration differs from catalogue; reimport media');
    }).catch(e=>{error=e;}).finally(()=>{settled=true;});
    try {while(!settled&&!signal.aborted){await this.clock.write(silence);await new Promise(resolve=>setImmediate(resolve));}await job;signal.throwIfAborted();if(error)throw error;return result;}
    catch(e){local.abort();await job;await result?.dispose();throw e;}
    finally{signal.removeEventListener('abort',cancel);}
  }
  async run({signal=new AbortController().signal,maxItems=Infinity}={}){
    if(this.#running)throw Error('Playout already running');
    if(maxItems!==Infinity&&(!Number.isSafeInteger(maxItems)||maxItems<1))throw Error('Invalid item limit');
    this.#running=true;let handled=0,active,prepared;
    const stop=new AbortController();const abort=()=>stop.abort(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
    try {
      while(!stop.signal.aborted&&handled<maxItems){
        let candidate;
        // A faulted planner waits for operator repair. Ownership/storage faults stop output.
        const status=this.controller.status();
        if(status.fault){this.onEvent({type:'blocked',reason:status.fault});await this.#idle(this.retryMs,stop.signal);continue;}
        candidate=this.controller.preview(this.now());
        if(!candidate){await this.#idle(this.retryMs,stop.signal);continue;}
        try{prepared=await this.#prepare(candidate,stop.signal);}
        catch(error){
          if(stop.signal.aborted)break;
          // Sink and database failures must not be interpreted as media failures.
          if(error.code==='RADIOLAB_SINK')throw error;
          active=this.controller.claim(candidate,this.now());
          if(active){this.controller.finish(active.playbackId,'failed',this.now());this.onEvent({type:'media-error',item:active,reason:error.message});active=null;handled++;}
          await this.#idle(this.retryMs,stop.signal);continue;
        }
        active=this.controller.claim(candidate,this.now());
        if(!active){await prepared.dispose();prepared=null;continue;}
        this.#current=active;this.#skip=false;this.onEvent({type:'start',item:active});
        const file=await open(prepared.path,'r');let pos=0,skipped=false;
        try {
          const edge=active.kind==='music'?Math.min(Math.floor(prepared.frames/2),Math.round(this.musicEdge*SAMPLE_RATE)):0;
          while(pos<prepared.frames&&!stop.signal.aborted){
            const n=Math.min(BLOCK,prepared.frames-pos),buf=await readFrames(file,pos,n);
            skipped=this.#skip&&active.kind==='music';
            await this.clock.write(envelope(buf,pos,prepared.frames,edge,edge,skipped));pos+=n;if(skipped)break;
          }
        } finally {await file.close();}
        if(stop.signal.aborted)this.controller.interrupt(active.playbackId,this.now());
        else if(skipped)this.controller.finish(active.playbackId,'skipped',this.now());
        else {
          // Pad small decoder/probe rounding differences; never complete a play early.
          const end=Date.parse(active.startedAt)+active.durationSeconds*1000;
          while(+this.now()<end-40&&!stop.signal.aborted)await this.clock.write(silence);
          if(stop.signal.aborted)this.controller.interrupt(active.playbackId,this.now());
          else this.controller.finish(active.playbackId,'completed',this.now());
        }
        this.onEvent({type:'end',item:active,skipped,interrupted:stop.signal.aborted});active=null;this.#current=null;handled++;
        await prepared.dispose();prepared=null;
      }
      return {handled};
    } catch(error){
      if(active){this.controller.interrupt(active.playbackId,this.now());active=null;}
      throw error;
    } finally {
      stop.abort();signal.removeEventListener('abort',abort);this.#current=null;this.#running=false;await prepared?.dispose();this.controller.release();
    }
  }
}
