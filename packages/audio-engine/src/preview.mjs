import { open, rm } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { prepareAudio } from './decode.mjs';
import { renderPcm, transition, SAMPLE_RATE, CHANNELS, FRAME_BYTES } from './pcm.mjs';
function header(bytes) {
  if(bytes>0xffffffff-36) throw Error('WAV exceeds RIFF size limit');
  const h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(bytes+36,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(CHANNELS,22);h.writeUInt32LE(SAMPLE_RATE,24);h.writeUInt32LE(SAMPLE_RATE*FRAME_BYTES,28);h.writeUInt16LE(FRAME_BYTES,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(bytes,40);return h;
}
async function writeAll(file,buf) {
  let offset=0;while(offset<buf.length){const {bytesWritten}=await file.write(buf,offset,buf.length-offset,null);if(!bytesWritten)throw Error('Short WAV write');offset+=bytesWritten;}
}
// Offline, bounded preview. No journal entries or advertising counts are created.
export async function writePreview(entries,output,{decoder={},transitions={}}={}) {
  if(!Array.isArray(entries)||entries.length<1||entries.length>10||!isAbsolute(output))throw Error('Preview requires 1–10 clips and an absolute output path');
  const prepared=[];let file,created=false;
  try {
    let frames=0;
    for(const entry of entries){const item=await prepareAudio(entry.path,entry.kind,{...decoder,maxSeconds:Math.min(decoder.maxSeconds??1800,1800)});prepared.push(item);frames+=item.frames;if(frames>1800*SAMPLE_RATE)throw Error('Preview exceeds 30 minutes');}
    for(let i=1;i<prepared.length;i++)frames-=transition(prepared[i-1],prepared[i],transitions).overlap;
    const bytes=frames*FRAME_BYTES;
    file=await open(output,'wx');created=true;await writeAll(file,header(bytes));let written=0;
    for await(const chunk of renderPcm(prepared,transitions)){await writeAll(file,chunk);written+=chunk.length;}
    if(written!==bytes)throw Error('Preview length mismatch');await file.close();file=undefined;
    return {frames,durationSeconds:frames/SAMPLE_RATE,bytes:bytes+44};
  } catch(error){await file?.close();if(created)await rm(output,{force:true});throw error;}
  finally{for(const item of prepared)await item.dispose();}
}
