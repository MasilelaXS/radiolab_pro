import { SAMPLE_RATE, FRAME_BYTES } from './pcm.mjs';
const MAX_BLOCK=960;
const dbToGain=db=>10**(db/20);
function bounded(value,min,max,name){if(!Number.isFinite(value)||value<min||value>max)throw Error('Invalid '+name);return value;}

// Bounded ring of interleaved PCM frames. Drop oldest frames on overflow to
// keep live voice current, and retain partial frames across FFmpeg chunks.
export class MicrophoneBuffer {
  #ring; #read=0; #size=0; #partial=Buffer.alloc(0); #muted=true; #dropped=0;
  constructor({capacityMs=250}={}){bounded(capacityMs,20,2000,'microphone buffer');this.#ring=Buffer.alloc(Math.round(capacityMs*SAMPLE_RATE/1000)*FRAME_BYTES);}
  get muted(){return this.#muted;}
  get availableFrames(){return this.#size/FRAME_BYTES;}
  get droppedFrames(){return this.#dropped;}
  setMuted(value){if(typeof value!=='boolean')throw Error('Invalid mute state');this.#muted=value;this.discard();}
  clear(){this.#read=0;this.#size=0;this.#partial=Buffer.alloc(0);}
  discard(){this.#read=0;this.#size=0;this.#partial.fill(0);}
  push(chunk){
    if(!Buffer.isBuffer(chunk))throw Error('Invalid microphone PCM');
    // Keep frame alignment even while muted; never retain muted audio.
    const data=this.#partial.length?Buffer.concat([this.#partial,chunk]):chunk;
    const bytes=data.length-data.length%FRAME_BYTES;this.#partial=Buffer.from(data.subarray(bytes));
    if(this.#muted)return;
    let start=Math.max(0,bytes-this.#ring.length),count=bytes-start;
    const dropped=Math.max(0,this.#size+count-this.#ring.length);
    this.#dropped+=(dropped+start)/FRAME_BYTES;this.#read=(this.#read+dropped)%this.#ring.length;this.#size-=dropped;
    const write=(this.#read+this.#size)%this.#ring.length,first=Math.min(count,this.#ring.length-write);
    data.copy(this.#ring,write,start,start+first);data.copy(this.#ring,0,start+first,start+count);this.#size+=count;
  }
  read(frames){
    if(!Number.isSafeInteger(frames)||frames<1||frames>MAX_BLOCK)throw Error('Invalid microphone read');
    const out=Buffer.alloc(frames*FRAME_BYTES);if(this.#muted)return out;
    const bytes=Math.min(this.#size,out.length),first=Math.min(bytes,this.#ring.length-this.#read);
    this.#ring.copy(out,0,this.#read,this.#read+first);this.#ring.copy(out,first,0,bytes-first);
    this.#read=(this.#read+bytes)%this.#ring.length;this.#size-=bytes;return out;
  }
}

// Sample-peak lookahead within the current 20 ms block. No delayed samples or
// accounting shift across calls. Attack is immediate when needed; release is smooth.
export class BlockLimiter {
  #gain=1;
  constructor({ceilingDb=-1,lookaheadMs=5,releaseMs=100}={}){
    this.ceiling=32767*dbToGain(bounded(ceilingDb,-12,-0.1,'ceiling'));
    this.lookahead=Math.round(bounded(lookaheadMs,0,20,'lookahead')*SAMPLE_RATE/1000);
    this.release=Math.exp(-1/(SAMPLE_RATE*bounded(releaseMs,10,2000,'limiter release')/1000));
  }
  get gain(){return this.#gain;}
  process(samples){
    if(!(samples instanceof Float32Array)||!samples.length||samples.length%2||samples.length/2>MAX_BLOCK)throw Error('Invalid mixer block');
    const frames=samples.length/2, maxima=new Float32Array(frames),queue=new Int32Array(frames);
    for(let i=0;i<frames;i++){const a=samples[i*2],b=samples[i*2+1];if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('Non-finite audio');maxima[i]=Math.max(Math.abs(a),Math.abs(b));}
    let head=0,tail=0,end=0;
    const out=Buffer.alloc(samples.length*2),ceiling=Math.floor(this.ceiling);
    for(let i=0;i<frames;i++){
      while(head<tail&&queue[head]<i)head++;
      while(end<frames&&end<=i+this.lookahead){while(head<tail&&maxima[queue[tail-1]]<=maxima[end])tail--;queue[tail++]=end++;}
      const desired=Math.min(1,this.ceiling/Math.max(1,maxima[queue[head]]));
      this.#gain=Math.min(desired,1-(1-this.#gain)*this.release);
      for(let c=0;c<2;c++){const n=i*2+c;out.writeInt16LE(Math.max(-ceiling,Math.min(ceiling,Math.round(samples[n]*this.#gain))),n*2);}
    }
    return out;
  }
}
export class PresenterMixer {
  #duckGain=1; #micGain=1;
  constructor({microphone=new MicrophoneBuffer(),micGainDb=0,duckDb=-15,thresholdDb=-38,attackMs=40,releaseMs=350,limiter=new BlockLimiter()}={}){
    this.microphone=microphone;this.limiter=limiter;this.setMicGain(micGainDb);
    this.duckTarget=dbToGain(bounded(duckDb,-36,0,'duck level'));
    this.threshold=32768*dbToGain(bounded(thresholdDb,-70,-10,'voice threshold'));
    this.attack=Math.exp(-1/(SAMPLE_RATE*bounded(attackMs,1,500,'duck attack')/1000));
    this.release=Math.exp(-1/(SAMPLE_RATE*bounded(releaseMs,10,3000,'duck release')/1000));
  }
  setMicGain(db){this.micGainDb=bounded(db,-24,18,'microphone gain');this.#micGain=dbToGain(db);}
  setMuted(value){this.microphone.setMuted(value);}
  get muted(){return this.microphone.muted;}
  get duckGain(){return this.#duckGain;}
  process(programme,kind){
    if(Buffer.isBuffer(programme)&&programme.length%FRAME_BYTES)throw Error('Unaligned programme PCM');
    const samples=Buffer.isBuffer(programme)?Float32Array.from({length:programme.length/2},(_,i)=>programme.readInt16LE(i*2)):programme;
    if(!(samples instanceof Float32Array)||!samples.length||samples.length%2||samples.length/2>MAX_BLOCK)throw Error('Invalid programme PCM');
    const frames=samples.length/2,mixed=new Float32Array(samples.length);
    // Protect spoken material and mandatory announcements; drain mic audio even
    // while suppressed so stale speech is not replayed when music resumes.
    const allowed=kind==='music'&&!this.muted;
    if(!allowed)this.microphone.discard();
    const mic=this.microphone.read(frames);
    let energy=0;
    if(allowed)for(let i=0;i<samples.length;i++)energy+=(mic.readInt16LE(i*2)*this.#micGain)**2;
    const speaking=allowed&&Math.sqrt(energy/samples.length)>=this.threshold;
    const target=speaking?this.duckTarget:1;
    if(kind!=='music')this.#duckGain=1;
    for(let f=0;f<frames;f++){
      this.#duckGain=target+(this.#duckGain-target)*(target<this.#duckGain?this.attack:this.release);
      for(let c=0;c<2;c++){const i=f*2+c;mixed[i]=samples[i]*this.#duckGain+(allowed?mic.readInt16LE(i*2)*this.#micGain:0);}
    }
    return this.limiter.process(mixed);
  }
}
