import { createInterface } from 'node:readline';
import { writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

// Private parent/child handshake. No new network endpoint or arbitrary path.
export function desktopSession(dir,id,{input=process.stdin}={}){
  if(id===undefined)return null;
  if(!/^[a-f0-9]{32}$/.test(id))throw Error('Invalid desktop session ID');
  const path=join(dir,'desktop-'+id+'.json'),temp=path+'.tmp';
  let reader,closed=false;
  return {
    async ready(origin){
      if(closed)return;
      try{await writeFile(temp,JSON.stringify({id,origin,pid:process.pid}),{flag:'wx',mode:0o600});if(!closed)await rename(temp,path);}
      finally{await rm(temp,{force:true});if(closed)await rm(path,{force:true});}
    },
    onStop(fn){reader=createInterface({input,terminal:false});reader.on('line',line=>{if(line==='stop:'+id)fn();});},
    async close(){closed=true;reader?.close();if(reader)input.pause();await rm(path,{force:true});}
  };
}
