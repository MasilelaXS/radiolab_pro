// Measurements use the decoded stereo signed-16 PCM, never synthetic data.
export function waveformAccumulator(frames,bins=128){
  if(!Number.isSafeInteger(frames)||frames<1||!Number.isSafeInteger(bins)||bins<1||bins>512)throw Error('Invalid waveform size');
  const peaks=new Uint16Array(bins);
  return {add(frame,peak){const i=Math.min(bins-1,Math.floor(frame*bins/frames));peaks[i]=Math.max(peaks[i],peak);},snapshot(){return Array.from(peaks,p=>Math.round(p/32768*1000)/1000);}};
}
export function measurePcm(buffer){
  if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length%4)throw Error('Invalid stereo PCM');
  let left=0,right=0;const scope=new Array(48).fill(0),frames=buffer.length/4;
  for(let i=0;i<frames;i++){const l=Math.abs(buffer.readInt16LE(i*4)),r=Math.abs(buffer.readInt16LE(i*4+2));left=Math.max(left,l);right=Math.max(right,r);const bin=Math.floor(i*scope.length/frames);scope[bin]=Math.max(scope[bin],l,r);}
  const db=x=>Math.max(-96,Math.round(20*Math.log10(Math.max(1,x)/32768)*10)/10);
  return {leftDb:db(left),rightDb:db(right),scope:scope.map(x=>Math.round(x/32768*1000)/1000)};
}
export function applyMasterGain(buffer,db){
  if(!Number.isFinite(db)||db< -30||db>0)throw Error('Master gain must be between -30 and 0 dB');
  if(db===0)return buffer;
  const gain=10**(db/20),out=Buffer.from(buffer);
  for(let i=0;i<out.length;i+=2)out.writeInt16LE(Math.round(out.readInt16LE(i)*gain),i);
  return out;
}
export function transitionWindow(total,leading=0,trailing=0){
  const max=Math.floor(Math.max(0,total-1)*.35);
  return {start:Math.min(max,Math.max(0,leading)),end:Math.max(0,total-1-Math.min(max,Math.max(0,trailing)))};
}
export function transitionProgress(frame,window){return window.end===window.start ? 0.5:Math.max(0,Math.min(1,(frame-window.start)/(window.end-window.start)));}
export function skipGain(frame,total){return total<=1?0:Math.max(0,1-frame/(total-1));}
