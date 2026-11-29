import { open } from 'node:fs/promises';
import { prepareAudio } from './decode.mjs';
import { inspectSilence, FRAME_BYTES } from './pcm.mjs';

// An explicitly selected, fully decoded local emergency bed. No station ledger
// entries are created, and the presenter is suppressed during emergency output.
export async function openEmergency(path, options={}) {
  const item=await prepareAudio(path,'music',options);let file,position=0;
  try {
    if((await inspectSilence(item)).silent)throw Error('Emergency audio is silent');
    file=await open(item.path,'r');
    return {
      async read(frames){
        if(!Number.isSafeInteger(frames)||frames<1||frames>960)throw Error('Invalid emergency block');
        const output=Buffer.alloc(frames*FRAME_BYTES);let offset=0;
        while(offset<output.length){
          const count=Math.min(output.length-offset,(item.frames-position)*FRAME_BYTES);
          let read=0;
          while(read<count){const result=await file.read(output,offset+read,count-read,position*FRAME_BYTES+read);if(!result.bytesRead)throw Error('Emergency audio truncated');read+=result.bytesRead;}
          position=(position+count/FRAME_BYTES)%item.frames;offset+=count;
        }
        return output;
      },
      async close(){try{await file.close();}finally{await item.dispose();}}
    };
  } catch(error){await file?.close();await item.dispose();throw error;}
}
