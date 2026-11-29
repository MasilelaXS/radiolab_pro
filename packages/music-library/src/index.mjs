import { createHash, randomUUID } from 'node:crypto';
import { copyFile, link, mkdir, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { basename, extname, isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const extensions=new Set(['.mp3','.wav','.flac','.ogg','.opus','.aac','.m4a']);
export async function probeAudio(path, ffprobe='ffprobe') {
  const { stdout }=await exec(ffprobe,['-v','error','-protocol_whitelist','file','-format_whitelist','mp3,wav,flac,ogg,aac,mov,m4a,3gp,3g2,mj2','-select_streams','a:0','-show_entries','stream=codec_type,duration:format=duration:format_tags=title,artist','-of','json',path],{timeout:30000,maxBuffer:1024*1024,windowsHide:true});
  const data=JSON.parse(stdout), durationSeconds=Number(data.format?.duration??data.streams?.[0]?.duration);
  if(data.streams?.[0]?.codec_type!=='audio'||!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>86400) throw Error('Unsupported audio or missing duration');
  const tags=Object.fromEntries(Object.entries(data.format?.tags??{}).map(([k,v])=>[k.toLowerCase(),v]));
  return {durationSeconds,title:typeof tags.title==='string'?tags.title.trim():'',artist:typeof tags.artist==='string'?tags.artist.trim():''};
}
async function sha256(path) { const hash=createHash('sha256'); for await(const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex'); }
export class MusicLibrary {
  constructor(database, root, {ffprobe='ffprobe',maxBytes=512*1024*1024}={}) {
    if(!isAbsolute(root)||!Number.isSafeInteger(maxBytes)||maxBytes<1) throw Error('Invalid library settings');
    this.database=database; this.root=root; this.ffprobe=ffprobe; this.maxBytes=maxBytes;
  }
  async importFile(source,kind='music') {
    const ext=extname(source).toLowerCase();
    if(!isAbsolute(source)||!extensions.has(ext)||!['music','jingle','advert'].includes(kind)) throw Error('Unsupported local media');
    const info=await stat(source); if(!info.isFile()||info.size<1||info.size>this.maxBytes) throw Error('Invalid media size');
    await mkdir(this.root,{recursive:true});
    const stage=join(this.root,'.import-'+randomUUID()+ext);
    try {
      await copyFile(source,stage);
      const copied=await stat(stage); if(copied.size<1||copied.size>this.maxBytes) throw Error('Invalid copied media size');
      const hash=await sha256(stage), existing=this.database.findAsset(kind,hash);
      if(existing) { if(existing.archived) throw Error('Asset is archived; restore it explicitly'); if(await sha256(this.pathFor(existing.id))!==hash) throw Error('Managed asset is damaged'); return {asset:existing,duplicate:true}; }
      const meta=await probeAudio(stage,this.ffprobe);
      const filename=kind+'-'+hash+ext, final=join(this.root,filename);
      // Same-volume hard link installs atomically without overwriting an existing file.
      try { await link(stage,final); } catch(error) { if(error.code!=='EEXIST'||await sha256(final)!==hash) throw error; }
      // An orphaned file after a database failure is harmless and reusable on retry.
      const asset=this.database.addAsset({kind,sha256:hash,filename,title:meta.title||basename(source,extname(source)),artist:meta.artist,durationSeconds:meta.durationSeconds,bytes:copied.size});
      return {asset,duplicate:asset.filename!==filename};
    } finally { await rm(stage,{force:true}); }
  }
  pathFor(id) {
    const asset=this.database.getAsset(id);
    if(!asset||!new RegExp('^'+asset.kind+'-'+asset.sha256+'\\.[a-z0-9]+$').test(asset.filename)) throw Error('Unknown or invalid managed asset');
    return join(this.root,asset.filename);
  }
  async verify(id) { const asset=this.database.getAsset(id); if(!asset) return false; try { return await sha256(this.pathFor(id))===asset.sha256; } catch { return false; } }
}
