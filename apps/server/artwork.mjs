import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const input=['-protocol_whitelist','file','-format_whitelist','mp3,wav,flac,ogg,aac,mov,m4a,3gp,3g2,mj2'];
// Read real embedded pictures only; prefer the front cover and try alternate pictures.
export async function extractArtwork(path,{ffprobe='ffprobe',ffmpeg='ffmpeg'}={}){
  const {stdout}=await exec(ffprobe,['-v','error',...input,'-select_streams','v','-show_entries','stream=index:stream_disposition=attached_pic:stream_tags=title,comment','-of','json',path],{timeout:12000,maxBuffer:256*1024,windowsHide:true});
  const pictures=(JSON.parse(stdout).streams??[]).filter(s=>s.disposition?.attached_pic===1&&Number.isSafeInteger(s.index)&&s.index>=0);
  const front=s=>/front/i.test(Object.values(s.tags??{}).join(' '));
  pictures.sort((a,b)=>Number(front(b))-Number(front(a)));
  if(!pictures.length)return null;
  let failure;
  for(const stream of pictures.slice(0,8)){
    try{
      const {stdout:body}=await exec(ffmpeg,['-nostdin','-v','error',...input,'-i',path,'-map','0:'+stream.index,'-frames:v','1','-an','-sn','-dn','-vf','scale=384:384:force_original_aspect_ratio=decrease','-c:v','mjpeg','-q:v','4','-threads','1','-f','image2pipe','pipe:1'],{encoding:'buffer',timeout:12000,maxBuffer:1024*1024,windowsHide:true});
      if(!Buffer.isBuffer(body)||body.length<4||body[0]!==255||body[1]!==216||body.at(-2)!==255||body.at(-1)!==217)throw Error('Embedded picture did not decode to JPEG');
      return body;
    }catch(error){failure=error;}
  }
  throw Error('Embedded artwork could not be decoded',{cause:failure});
}
export function artworkService(station,{extract=extractArtwork,maxEntries=64,maxConcurrent=2,maxQueued=16}={}){
  const cache=new Map(),inflight=new Map(),queue=[];let active=0;
  function drain(){
    while(active<maxConcurrent&&queue.length){
      const {key,path,resolve,reject}=queue.shift();active++;
      Promise.resolve().then(()=>extract(path)).then(value=>{
        // Cache only definitive results. An extraction failure remains retryable.
        cache.set(key,value);while(cache.size>maxEntries)cache.delete(cache.keys().next().value);resolve(value);
      },reject).finally(()=>{active--;inflight.delete(key);drain();});
    }
  }
  return async function artwork(id){
    if(typeof id!=='string'||id.length>128)return null;
    const asset=station?.db.getAsset(id);if(!asset||asset.kind!=='music'||asset.archived)return null;
    const key=asset.sha256;
    if(cache.has(key)){const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit;}
    if(inflight.has(key))return inflight.get(key);
    if(queue.length>=maxQueued)throw Error('Artwork extraction queue is busy');
    const path=station.library.pathFor(id);
    const task=new Promise((resolve,reject)=>queue.push({key,path,resolve,reject}));
    inflight.set(key,task);drain();return task;
  };
}
