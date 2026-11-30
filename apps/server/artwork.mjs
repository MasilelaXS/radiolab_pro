import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const input=['-protocol_whitelist','file','-format_whitelist','mp3,wav,flac,ogg,aac,mov,m4a,3gp,3g2,mj2'];
// Only embedded attached pictures; never search the internet or open external URLs.
export async function extractArtwork(path,{ffprobe='ffprobe',ffmpeg='ffmpeg'}={}){
  const {stdout}=await exec(ffprobe,['-v','error',...input,'-select_streams','v','-show_entries','stream=index:stream_disposition=attached_pic','-of','json',path],{timeout:12000,maxBuffer:256*1024,windowsHide:true});
  const stream=JSON.parse(stdout).streams?.find(s=>s.disposition?.attached_pic===1&&Number.isSafeInteger(s.index)&&s.index>=0);
  if(!stream)return null;
  const {stdout:body}=await exec(ffmpeg,['-nostdin','-v','error',...input,'-i',path,'-map','0:'+stream.index,'-frames:v','1','-an','-sn','-dn','-vf','scale=384:384:force_original_aspect_ratio=decrease','-c:v','mjpeg','-q:v','4','-threads','1','-f','image2pipe','pipe:1'],{encoding:'buffer',timeout:12000,maxBuffer:1024*1024,windowsHide:true});
  if(!Buffer.isBuffer(body)||body.length<4||body[0]!==255||body[1]!==216||body.at(-2)!==255||body.at(-1)!==217)return null;
  return body;
}
export function artworkService(station,{extract=extractArtwork,maxEntries=32,maxConcurrent=2}={}){
  const cache=new Map(),inflight=new Map();let active=0;
  return async function artwork(id){
    if(typeof id!=='string'||id.length>128)return null;
    const asset=station?.db.getAsset(id);if(!asset||asset.kind!=='music'||asset.archived)return null;
    const key=asset.sha256;
    if(cache.has(key)){const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit;}
    if(inflight.has(key))return inflight.get(key);
    if(active>=maxConcurrent)return null;
    active++;
    const task=Promise.resolve().then(()=>extract(station.library.pathFor(id))).then(value=>{
      cache.set(key,value);while(cache.size>maxEntries)cache.delete(cache.keys().next().value);return value;
    }).catch(()=>null).finally(()=>{active--;inflight.delete(key);});
    inflight.set(key,task);return task;
  };
}
