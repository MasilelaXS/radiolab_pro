import { open } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareAudio } from './decode.mjs';
import { inspectSilence, SAMPLE_RATE, FRAME_BYTES } from './pcm.mjs';
import { musicTrimRange } from './silence-trim.mjs';
const trimmedDuration=p=>p?.trimmedFrames?p.frames/SAMPLE_RATE:undefined;
const samePreparation=(a,b)=>a?.item.assetId===b?.item.assetId&&a?.item.kind===b?.item.kind&&a?.item.durationSeconds===b?.item.durationSeconds;
const playableEnd=(item,p)=>Date.parse(item.startedAt)+(trimmedDuration(p)??Math.max(item.durationSeconds,p.frames/SAMPLE_RATE))*1000;
import { measurePcm,applyMasterGain,transitionWindow,transitionProgress,skipGain } from './studio-metrics.mjs';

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
function envelope(buffer,position,frames,fadeIn,fadeOut,skip=false,floating=false){
  const result=floating?new Float32Array(buffer.length/2):buffer;
  for(let i=0;i<buffer.length/FRAME_BYTES;i++){
    const p=position+i;
    const gain=Math.min(1,fadeIn?p/Math.max(1,fadeIn-1):1,fadeOut?(frames-1-p)/Math.max(1,fadeOut-1):1,skip?1-i/Math.max(1,buffer.length/FRAME_BYTES-1):1);
    for(let c=0;c<2;c++){const o=i*4+c*2;const value=buffer.readInt16LE(o)*gain;if(floating)result[o/2]=value;else buffer.writeInt16LE(limit(value),o);}
  }
  return result;
}
// Mix using a single global envelope over multiple paced 20 ms blocks.
function mix(left,right,offset,total,floating=false,window=transitionWindow(total)){
  const result=floating?new Float32Array(left.length/2):left;
  for(let f=0;f<left.length/FRAME_BYTES;f++){
    const t=transitionProgress(offset+f,window),a=Math.cos(t*Math.PI/2),b=Math.sin(t*Math.PI/2);
    for(let c=0;c<2;c++){const i=f*4+c*2;const value=left.readInt16LE(i)*a+right.readInt16LE(i)*b;if(floating)result[i/2]=value;else left.writeInt16LE(limit(value),i);}
  }
  return result;
}
export class LivePlayout {
  #skip=false; #seek=null; #running=false; #current=null;
  #deck=null; #next=null; #tail=null; #transition=null; #meter=null; #phase='idle'; #masterGain=0;
  constructor({controller,library,sink,decoder=prepareAudio,clock,now=()=>new Date(),onEvent=()=>{},retryMs=5000,musicEdge=0.3,musicFade=2,decoderOptions={},presenter=null,emergency=null}){
    if(!Number.isFinite(retryMs)||retryMs<20||retryMs>60000||!Number.isFinite(musicEdge)||musicEdge<0||musicEdge>1||!Number.isFinite(musicFade)||musicFade<0||musicFade>5)throw Error('Invalid live settings');
    Object.assign(this,{controller,library,decoder,clock:clock??new PcmClock(sink),now,onEvent,retryMs,musicEdge,musicFade,decoderOptions,presenter,emergency});
  }
  get current(){return this.#current?{...this.#current}:null;}
  requestSkip(){if(this.#current?.kind!=='music'||this.#phase!=='playing'||this.#skip)return false;this.#seek=null;this.#skip=true;return true;}
  requestSeek(playbackId,seconds){
    const deck=this.#deck;
    if(this.#phase!=='playing'||this.#skip||!deck||deck.item.kind!=='music'||deck.item.playbackId!==playbackId||!Number.isFinite(seconds)||seconds<0||seconds>=deck.prepared.frames/SAMPLE_RATE)return false;
    this.#seek=Math.min(Math.round(seconds*SAMPLE_RATE),Math.max(0,deck.prepared.frames-1));return true;
  }
  setMasterGain(db){if(!Number.isFinite(db)||db< -30||db>0)throw Error('Invalid master gain');this.#masterGain=db;}
  setMusicFade(seconds){if(!Number.isFinite(seconds)||seconds<0||seconds>5)throw Error('Invalid crossfade duration');this.musicFade=seconds;}
  studioStatus({compact=false}={}){
    const project=(item,prepared,position,state)=>item?{assetId:item.assetId,playbackId:item.playbackId??null,playlistId:item.playlistId,kind:item.kind,frames:prepared?.frames??null,position,trimmedFrames:prepared?.trimmedFrames??0,...(compact?{}:{waveform:prepared?.analysis?.waveform??[],leadingFrames:prepared?.analysis?.leadingFrames??null,trailingFrames:prepared?.analysis?.trailingFrames??null}),state}:null;
    const deck=d=>d?project(d.item,d.prepared,d.position,d.state):null;
    const next=this.#next;
    return {phase:this.#phase,skipPending:this.#skip,sampleRate:SAMPLE_RATE,current:deck(this.#deck),outgoing:deck(this.#tail),next:next?project(next.candidate.item,next.result,0,next.error?'failed':next.settled?'ready':'preparing'):null,transition:this.#transition?{...this.#transition}:null,meter:this.#meter?{...this.#meter}:null,musicFade:this.musicFade,masterGainDb:this.#masterGain};
  }
  async #write(buffer,kind){
    const pcm=applyMasterGain(this.presenter?this.presenter.process(buffer,kind):buffer,this.#masterGain);
    await this.clock.write(pcm);
    this.#meter={...measurePcm(pcm),at:Date.now()};
  }
  async #idle(ms,signal,allowEmergency=false){
    for(let i=0;i<Math.ceil(ms/20)&&!signal.aborted;i++){
      const buffer=allowEmergency&&this.emergency?await this.emergency.read(BLOCK):silence;
      await this.#write(buffer,'idle');
    }
  }
  #prepare(candidate,signal){
    const local=new AbortController();const cancel=()=>local.abort(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
    const job={candidate,settled:false,result:null,error:null};
    job.done=Promise.resolve().then(()=>this.decoder(this.library.pathFor(candidate.item.assetId),candidate.item.kind,{...this.decoderOptions,signal:local.signal})).then(async item=>{
      job.result=item;
      item.analysis=await inspectSilence(item,{thresholdDb:candidate.item.kind==='music'?-55:-50,waveformBins:128,signal:local.signal});
      if(item.analysis.silent)throw Error('Prepared audio is silent');
      if(Math.abs(item.frames/SAMPLE_RATE-candidate.item.durationSeconds)>0.05)throw Error('Decoded duration differs from catalogue; reimport media');
      const range=musicTrimRange(candidate.item.kind,item.frames,item.analysis);
      if(range.trimmedFrames){
        const sourceFrames=item.frames;
        // Analyse the actual playable section so the deck waveform and time match output.
        item.analysis=await inspectSilence(item,{thresholdDb:-55,waveformBins:128,signal:local.signal,startFrame:range.startFrame,frameCount:range.frames});
        Object.assign(item,range,{sourceFrames});
      }else Object.assign(item,range,{sourceFrames:item.frames});
    }).catch(error=>{job.error=error;}).finally(()=>{job.settled=true;signal.removeEventListener('abort',cancel);});
    job.dispose=async()=>{local.abort();await job.done;await job.result?.dispose();job.result=null;};
    return job;
  }
  async #awaitPreparation(job,signal){
    while(!job.settled&&!signal.aborted){await this.#write(silence,'idle');await new Promise(resolve=>setImmediate(resolve));}
    signal.throwIfAborted();if(job.error)throw job.error;
    return job.result;
  }
  async run({signal=new AbortController().signal,maxItems=Infinity}={}){
    if(this.#running)throw Error('Playout already running');
    if(maxItems!==Infinity&&(!Number.isSafeInteger(maxItems)||maxItems<1))throw Error('Invalid item limit');
    this.#running=true;this.#phase='preparing';let handled=0,active,prepared,job,prefetch,alternate,tailPrepared,position=0;
    // A natural completion and a skip can lead to different policy candidates.
    // Keep at most two speculative spools, selected by audio identity and revalidated on claim.
    const selectPreparation=async candidate=>{
      if(prefetch&&candidate&&samePreparation(prefetch.candidate,candidate)){prefetch.candidate=candidate;return;}
      if(alternate&&candidate&&samePreparation(alternate.candidate,candidate)){const old=prefetch;prefetch=alternate;alternate=old;prefetch.candidate=candidate;return;}
      await prefetch?.dispose();prefetch=candidate?this.#prepare(candidate,stop.signal):null;
    };
    const stop=new AbortController();const abort=()=>stop.abort(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
    try {
      while(!stop.signal.aborted&&handled<maxItems){
        if(!active){
          let candidate;
          // A faulted planner waits for operator repair. Ownership/storage faults stop output.
          const status=this.controller.status();
          if(status.fault){this.#phase='blocked';await prefetch?.dispose();await alternate?.dispose();prefetch=null;alternate=null;this.#next=null;this.onEvent({type:'blocked',reason:status.fault});await this.#idle(this.retryMs,stop.signal);continue;}
          // A speculative candidate has no journal side effects. Revalidate at claim.
          // Check the actual boundary before waiting for a decode. Match either prepared candidate.
          candidate=this.controller.preview(this.now(),prefetch?.candidate.seed??alternate?.candidate.seed);
          await selectPreparation(candidate);
          job=prefetch;prefetch=null;
          await alternate?.dispose();alternate=null;
          if(!candidate){this.#phase='idle';this.#next=null;await this.#idle(this.retryMs,stop.signal,!status.owedJingle&&!status.introPending);continue;}
          job??=this.#prepare(candidate,stop.signal);this.#next=job;this.#phase='preparing';
          try{prepared=await this.#awaitPreparation(job,stop.signal);}
          catch(error){
            if(stop.signal.aborted)break;
            await job.dispose();job=null;this.#next=null;
            // Sink and database failures must not be interpreted as media failures.
            if(error.code==='RADIOLAB_SINK')throw error;
            active=this.controller.claim(candidate,this.now());
            if(active){this.controller.failMedia(active.playbackId,error.message||'Media preparation failed',this.now());this.onEvent({type:'media-error',item:active,reason:error.message});active=null;handled++;}
            await this.#idle(this.retryMs,stop.signal);continue;
          }
          active=this.controller.claim(candidate,this.now());
          if(!active){prefetch=job;job=null;prepared=null;this.#next=prefetch;continue;}
          // Transfer spool ownership to the current item.
          job.result=null;job=null;
          this.#current=active;this.#skip=false;this.#seek=null;position=0;this.#next=null;this.#deck={item:active,prepared,position:0,state:'playing'};this.#phase='playing';this.onEvent({type:'start',item:active});
        }
        const planningStamp=this.controller.configurationStamp?.();
        if(handled+1<maxItems&&!stop.signal.aborted&&!this.#skip){
          const projectedEnd=new Date(playableEnd(active,prepared));
          const following=this.controller.previewFollowing(active.playbackId,projectedEnd,trimmedDuration(prepared));
          await selectPreparation(following);this.#next=prefetch??null;
          // Prepare a different skip successor alongside the normal successor, only for music.
          if(active.kind==='music'&&this.controller.previewAfterSkip){
            const skipAt=new Date(Math.min(+projectedEnd,+this.now()+250));
            const alternative=this.controller.previewAfterSkip(active.playbackId,skipAt,prefetch?.candidate.seed);
            if(alternative&&(!prefetch||!samePreparation(prefetch.candidate,alternative))){
              if(!alternate||!samePreparation(alternate.candidate,alternative)){await alternate?.dispose();alternate=this.#prepare(alternative,stop.signal);}
            }else {await alternate?.dispose();alternate=null;}
          }
        }
        const file=await open(prepared.path,'r');let pos=position,skipped=false,overlapped=false,skipStart=null,skipFrames=0,seeked=false,rendered=position,seekFade=false,skipChecked=false,lastCheck=0,stamp=planningStamp;
        const outgoing=active;
        let overlap=active.kind==='music'&&prefetch?.candidate.item.kind==='music'&&prefetch.candidate.item.assetId!==active.assetId&&(!active.finalSong||prepared.trimmedFrames>0)
          ?Math.min(Math.round(Math.min(4.95,this.musicFade)*SAMPLE_RATE),Math.floor(prepared.frames/2),Math.floor(prefetch.candidate.item.durationSeconds*SAMPLE_RATE/2)):0;
        if(prepared.frames-overlap<pos)overlap=0;
        try {
          const edge=active.kind==='music'?Math.min(Math.floor(prepared.frames/2),Math.round(this.musicEdge*SAMPLE_RATE)):0;
          while(pos<prepared.frames&&!stop.signal.aborted){
            if(this.#seek!==null&&!this.#skip){
              const target=this.#seek;this.#seek=null;overlap=0;seeked=true;
              const n=Math.min(BLOCK,prepared.frames-pos);
              await this.#write(envelope(await readFrames(file,prepared.startFrame+pos,n),pos,prepared.frames,0,0,true,!!this.presenter),'music');rendered+=n;
              pos=target;this.#deck.position=pos;seekFade=true;
              const remaining=prepared.frames-pos;
              const effective=Math.min(active.durationSeconds,(rendered+remaining)/SAMPLE_RATE);
              if(handled+1<maxItems&&!stop.signal.aborted){
                const candidate=this.controller.previewFollowing(active.playbackId,new Date(Math.max(+this.now()+remaining/SAMPLE_RATE*1000,Date.parse(active.startedAt)+effective*1000)),effective,prefetch?.candidate.seed);
                await selectPreparation(candidate);
                this.#next=prefetch??null;
              }
            }
            // Refresh the prepared plan on edits without waiting for the current song to end.
            // Skip requests use their own projected policy outcome, not the natural completion path.
            const wall=+this.now();
            if(skipStart===null&&handled+1<maxItems&&((this.#skip&&!skipChecked)||wall-lastCheck>=500)){
              lastCheck=wall;
              const latest=this.controller.configurationStamp?.();
              if(this.#skip||latest!==stamp){
                const remain=(prepared.frames-pos)/SAMPLE_RATE;
                const effective=seeked?Math.min(active.durationSeconds,(rendered+prepared.frames-pos)/SAMPLE_RATE):trimmedDuration(prepared);
                const candidate=this.#skip&&this.controller.previewAfterSkip
                  ?this.controller.previewAfterSkip(active.playbackId,new Date(wall+Math.min(250,remain*1000)),prefetch?.candidate.seed??alternate?.candidate.seed)
                  :this.controller.previewFollowing(active.playbackId,new Date(Math.max(wall+remain*1000,Date.parse(active.startedAt)+(effective??active.durationSeconds)*1000)),effective,prefetch?.candidate.seed);
                await selectPreparation(candidate);
                this.#next=prefetch??null;stamp=latest;skipChecked=this.#skip;overlap=0;
              }
            }
            if(overlap&&pos===prepared.frames-overlap&&!this.#skip){
              if(prefetch.settled&&!prefetch.error&&prefetch.result.frames<overlap*2){overlap=Math.floor(prefetch.result.frames/2);if(overlap&&pos<prepared.frames-overlap)continue;}
              // If the prepared item is late or the policy has changed, play sequentially.
              if(overlap&&prefetch.settled&&!prefetch.error&&prefetch.result.frames>=overlap*2){
                const end=new Date(Math.max(playableEnd(outgoing,prepared),+this.now()+overlap/SAMPLE_RATE*1000));
                const incoming=this.controller.claimOverlap(prefetch.candidate,outgoing.playbackId,this.now(),end,trimmedDuration(prepared));
                if(incoming){
                  tailPrepared=prepared;this.#tail={item:outgoing,prepared:tailPrepared,position:pos,state:'fading out'};prepared=prefetch.result;prefetch.result=null;prefetch=null;this.#next=null;
                  active=incoming;this.#current=incoming;this.#skip=false;position=0;overlapped=true;this.#deck={item:incoming,prepared,position:0,state:'fading in'};this.#phase='crossfade';this.#transition={frames:overlap,position:0};
                  const window=transitionWindow(overlap,prepared.analysis?.leadingFrames??0,tailPrepared.analysis?.trailingFrames??0);
                  this.onEvent({type:'start',item:incoming});
                  const nextFile=await open(prepared.path,'r');
                  try{
                    for(let offset=0;offset<overlap&&!stop.signal.aborted;){
                      const n=Math.min(BLOCK,overlap-offset);
                      const mixed=mix(await readFrames(file,tailPrepared.startFrame+pos+offset,n),await readFrames(nextFile,prepared.startFrame+offset,n),offset,overlap,!!this.presenter,window);
                      await this.#write(mixed,'music');offset+=n;position=offset;this.#deck.position=offset;this.#tail.position=pos+offset;this.#transition.position=offset;
                    }
                  }finally{await nextFile.close();}
                  if(!stop.signal.aborted){
                    // The sample clock normally reaches the catalogue duration. If
                    // rounding leaves it slightly short, deliver more incoming PCM.
                    const naturalEnd=playableEnd(outgoing,tailPrepared);
                    while(+this.now()<naturalEnd-40&&!stop.signal.aborted&&position<prepared.frames){
                      const n=Math.min(BLOCK,prepared.frames-position);const extraFile=await open(prepared.path,'r');
                      try{await this.#write(envelope(await readFrames(extraFile,prepared.startFrame+position,n),position,prepared.frames,0,0,false,!!this.presenter),'music');}finally{await extraFile.close();}position+=n;this.#deck.position=position;
                    }
                    if(!stop.signal.aborted){this.controller.finishOverlap(outgoing.playbackId,this.now(),trimmedDuration(tailPrepared));this.onEvent({type:'end',item:outgoing,skipped:false,interrupted:false});handled++;}
                  }
                  break;
                }
              }
              // If decoding is still running, retry a shorter overlap at the next block.
              // A rejected policy claim is final: do not try to bypass programme/ad rules.
              overlap=!prefetch.settled&&prepared.frames-pos>12000+BLOCK?prepared.frames-pos-BLOCK:0;
            }
            if(this.#skip&&active.kind==='music'&&skipStart===null){
              // Keep the current PCM audible until the next eligible recording is ready.
              // A genuinely failed preparation is left to the normal failure/quarantine path.
              if(!prefetch||prefetch.settled){skipStart=pos;skipFrames=Math.min(12000,prepared.frames-pos);overlap=0;this.#deck.state='skipping';}
              else {overlap=0;this.#deck.state='skip pending';}
            }
            const n=Math.min(BLOCK,prepared.frames-pos,overlap?prepared.frames-overlap-pos:Infinity,skipStart===null?Infinity:skipStart+skipFrames-pos),buf=await readFrames(file,prepared.startFrame+pos,n);
            const shaped=envelope(buf,pos,prepared.frames,position?0:edge,overlap?Math.min(edge,overlap):edge,false,!!this.presenter);
            if(seekFade){for(let f=0;f<n;f++)for(let c=0;c<2;c++){const i=f*2+c,g=f/Math.max(1,n-1);if(this.presenter)shaped[i]*=g;else shaped.writeInt16LE(Math.round(shaped.readInt16LE(i*2)*g),i*2);}seekFade=false;}
            if(skipStart!==null)for(let f=0;f<n;f++){const g=skipGain(pos-skipStart+f,skipFrames);for(let c=0;c<2;c++){const i=f*2+c;if(this.presenter)shaped[i]*=g;else shaped.writeInt16LE(Math.round(shaped.readInt16LE(i*2)*g),i*2);}}
            await this.#write(shaped,active.kind);pos+=n;rendered+=n;this.#deck.position=pos;
            if(skipStart!==null&&pos>=skipStart+skipFrames){skipped=true;break;}
          }
        } finally {await file.close();}
        if(overlapped){
          await tailPrepared.dispose();tailPrepared=null;this.#tail=null;this.#transition=null;this.#deck.state='playing';this.#phase='playing';
          if(!stop.signal.aborted)continue;
          this.controller.interrupt(active.playbackId,this.now());active=null;break;
        }
        if(stop.signal.aborted)this.controller.interrupt(active.playbackId,this.now());
        else if(skipped)this.controller.finish(active.playbackId,'skipped',this.now());
        else {
          // Pad small decoder/probe rounding differences; never complete a play early.
          const effective=seeked?Math.min(active.durationSeconds,rendered/SAMPLE_RATE):trimmedDuration(prepared);
          const end=seeked?Date.parse(active.startedAt)+effective*1000:playableEnd(active,prepared);
          while(+this.now()<end-40&&!stop.signal.aborted)await this.#write(silence,'idle');
          if(stop.signal.aborted)this.controller.interrupt(active.playbackId,this.now());
          else this.controller.finish(active.playbackId,'completed',this.now(),effective);
        }
        this.onEvent({type:'end',item:active,skipped,interrupted:stop.signal.aborted});active=null;this.#current=null;this.#deck=null;this.#phase='preparing';position=0;handled++;
        await prepared.dispose();prepared=null;
        // Retain the predecoded next item even after a skip. The next loop validates it against the authoritative scheduler.
      }
      return {handled};
    } catch(error){
      if(active){this.controller.interrupt(active.playbackId,this.now());active=null;}
      throw error;
    } finally {
      stop.abort();signal.removeEventListener('abort',abort);this.#current=null;this.#seek=null;this.#deck=null;this.#tail=null;this.#transition=null;this.#next=null;this.#meter=null;this.#phase='idle';this.#running=false;await job?.dispose();await prefetch?.dispose();await alternate?.dispose();await tailPrepared?.dispose();await prepared?.dispose();this.controller.release();
    }
  }
}
