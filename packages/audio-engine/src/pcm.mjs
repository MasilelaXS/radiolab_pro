import { open } from 'node:fs/promises';
import { waveformAccumulator } from './studio-metrics.mjs';
export const SAMPLE_RATE=48000, CHANNELS=2, FRAME_BYTES=4;
const BLOCK=4096, MAX_FADE=5*SAMPLE_RATE, PEAK=Math.floor(32767*10**(-1/20));
const kinds=new Set(['music','intro','jingle','advert']);
function frameCount(seconds,max) {
  if(!Number.isFinite(seconds)||seconds<0||seconds>max) throw Error('Invalid transition duration');
  return Math.round(seconds*SAMPLE_RATE);
}
function clip(value) {return Math.max(-PEAK,Math.min(PEAK,Math.round(value)));}
export function transition(left,right,{musicFade=2,speechEdge=0.3}={}) {
  const fade=frameCount(musicFade,5), edge=frameCount(speechEdge,1);
  if(!left||!right) return {overlap:0,out:0,in:0};
  if(!kinds.has(left.kind)||!kinds.has(right.kind)) throw Error('Invalid audio kind');
  const a=Math.floor(left.frames/2),b=Math.floor(right.frames/2);
  if(left.kind==='music'&&right.kind==='music') return {overlap:Math.min(fade,a,b),out:0,in:0};
  return {overlap:0,out:left.kind==='music'?Math.min(edge,a):0,in:right.kind==='music'?Math.min(edge,b):0};
}
export function crossfade(left,right) {
  if(left.length!==right.length||left.length%FRAME_BYTES||left.length/FRAME_BYTES>MAX_FADE) throw Error('Invalid crossfade buffers');
  const frames=left.length/FRAME_BYTES, out=Buffer.alloc(left.length);
  for(let f=0;f<frames;f++) {
    const t=frames===1?0.5:f/(frames-1), a=Math.cos(t*Math.PI/2),b=Math.sin(t*Math.PI/2);
    for(let c=0;c<CHANNELS;c++) {const i=f*FRAME_BYTES+c*2;out.writeInt16LE(clip(left.readInt16LE(i)*a+right.readInt16LE(i)*b),i);}
  }
  return out;
}
async function read(file,from,count) {
  const buffer=Buffer.alloc(count*FRAME_BYTES);let offset=0;
  while(offset<buffer.length) {
    const result=await file.read(buffer,offset,buffer.length-offset,from*FRAME_BYTES+offset);
    if(!result.bytesRead) throw Error('Truncated PCM source');offset+=result.bytesRead;
  }
  return buffer;
}
function shape(buffer,from,total,fadeIn,fadeOut) {
  for(let f=0;f<buffer.length/FRAME_BYTES;f++) {
    const pos=from+f;
    const gain=Math.min(1,fadeIn?pos/Math.max(1,fadeIn-1):1,fadeOut?(total-1-pos)/Math.max(1,fadeOut-1):1);
    for(let c=0;c<CHANNELS;c++) {const i=f*FRAME_BYTES+c*2;buffer.writeInt16LE(clip(buffer.readInt16LE(i)*gain),i);}
  }
  return buffer;
}
function check(item) {
  if(!item||!kinds.has(item.kind)||typeof item.path!=='string'||!Number.isSafeInteger(item.frames)||item.frames<1) throw Error('Invalid prepared audio');
}
// Streaming output with bounded overlap buffers. The caller owns prepared files.
export async function* renderPcm(items,options={}) {
  const iterator=items[Symbol.asyncIterator]?.()??items[Symbol.iterator]();
  let file,nextFile;
  try {
    let cursor=await iterator.next(); if(cursor.done)return;
    let current=cursor.value;check(current);file=await open(current.path,'r');
    let incoming=0,fadeIn=0;
    while(true) {
      cursor=await iterator.next();const next=cursor.done?null:cursor.value;
      if(next)check(next);
      const plan=transition(current,next,options);
      const end=current.frames-plan.overlap;
      for(let pos=incoming;pos<end;) {
        const n=Math.min(BLOCK,end-pos);
        yield shape(await read(file,pos,n),pos,current.frames,fadeIn,plan.out);pos+=n;
      }
      if(!next)break;
      nextFile=await open(next.path,'r');
      if(plan.overlap) yield crossfade(await read(file,end,plan.overlap),await read(nextFile,0,plan.overlap));
      await file.close();file=nextFile;nextFile=undefined;
      current=next;incoming=plan.overlap;fadeIn=plan.in;
    }
  } finally {await file?.close();await nextFile?.close();await iterator.return?.();}
}
export async function inspectSilence(item,{thresholdDb=-50,waveformBins=0,signal,startFrame=0,frameCount=item.frames}={}) {
  check(item);if(!Number.isFinite(thresholdDb)||thresholdDb>0||thresholdDb<-100)throw Error('Invalid silence threshold');
  if(!Number.isSafeInteger(startFrame)||startFrame<0||!Number.isSafeInteger(frameCount)||frameCount<1||startFrame+frameCount>item.frames)throw Error('Invalid PCM analysis range');
  const threshold=32768*10**(thresholdDb/20),file=await open(item.path,'r');let first=-1,last=-1;const waveform=waveformBins?waveformAccumulator(frameCount,waveformBins):null;
  try {
    for(let pos=0;pos<frameCount;) {
      signal?.throwIfAborted();const count=Math.min(BLOCK,frameCount-pos),buf=await read(file,startFrame+pos,count);
      for(let f=0;f<count;f++){const peak=Math.max(Math.abs(buf.readInt16LE(f*4)),Math.abs(buf.readInt16LE(f*4+2)));if(peak>=threshold){if(first<0)first=pos+f;last=pos+f;}waveform?.add(pos+f,peak);}
      pos+=count;
    }
    return {silent:first<0,leadingFrames:first<0?frameCount:first,trailingFrames:last<0?frameCount:frameCount-1-last,...(waveform?{waveform:waveform.snapshot()}:{})};
  } finally {await file.close();}
}
