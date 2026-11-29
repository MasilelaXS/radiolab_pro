import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SAMPLE_RATE, CHANNELS, FRAME_BYTES } from './pcm.mjs';
const kinds=new Set(['music','intro','jingle','advert']);
// Decode to a disposable disk spool, never buffer a full track in RAM.
export async function prepareAudio(source,kind,{ffmpeg='ffmpeg',targetLufs=-16,maxSeconds=1800,timeoutMs=180000,tempRoot=tmpdir(),signal}={}) {
  if(!isAbsolute(source)||!isAbsolute(tempRoot)||!kinds.has(kind)||!Number.isFinite(targetLufs)||targetLufs<-30||targetLufs>-10||!Number.isFinite(maxSeconds)||maxSeconds<=0||maxSeconds>86400||!Number.isSafeInteger(timeoutMs)||timeoutMs<1) throw Error('Invalid decoder configuration');
  const info=await stat(source);if(!info.isFile())throw Error('Source is not a file');
  signal?.throwIfAborted();
  const directory=await mkdtemp(join(tempRoot,'radiolab-pcm-')),path=join(directory,'audio.pcm');
  let child,timer;
  try {
    child=spawn(ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-xerror','-protocol_whitelist','file','-format_whitelist','mp3,wav,flac,ogg,aac,mov,m4a,3gp,3g2,mj2','-i',source,'-map','0:a:0','-vn','-sn','-dn','-af',`loudnorm=I=${targetLufs}:LRA=11:TP=-2`,'-ar',String(SAMPLE_RATE),'-ac',String(CHANNELS),'-c:a','pcm_s16le','-f','s16le','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stderr='',bytes=0;
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-4096);});
    const exit=new Promise(resolve=>{child.once('error',error=>resolve({error}));child.once('close',code=>resolve({code}));});
    const limit=new Transform({transform(chunk,encoding,callback){bytes+=chunk.length;if(bytes>Math.floor(maxSeconds*SAMPLE_RATE)*FRAME_BYTES)callback(Error('Decoded audio exceeds duration limit'));else callback(null,chunk);}});
    const stop=()=>child.kill('SIGKILL');
    signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
    timer=setTimeout(stop,timeoutMs);
    try {await pipeline(child.stdout,limit,createWriteStream(path,{flags:'wx'}),{signal});const result=await exit;if(result.error)throw result.error;if(result.code!==0)throw Error('FFmpeg decode failed: '+stderr);signal?.throwIfAborted();}
    catch(error){stop();await exit;throw error;}
    finally {signal?.removeEventListener('abort',stop);}
    if(bytes<FRAME_BYTES||bytes%FRAME_BYTES)throw Error('Invalid decoded PCM');
    return {kind,path,frames:bytes/FRAME_BYTES,async dispose(){await rm(directory,{recursive:true,force:true});}};
  } catch(error) {await rm(directory,{recursive:true,force:true});throw error;}
  finally {clearTimeout(timer);}
}
