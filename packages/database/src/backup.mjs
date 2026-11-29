import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { RadioDatabase } from './index.mjs';

async function digest(path) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
function allAssets(db) {
  const assets=[];
  for(let offset=0;;offset+=500) {
    const rows=db.listAssets({includeArchived:true,limit:500,offset});
    assets.push(...rows);
    if(rows.length<500) return assets;
  }
}
function safeName(asset) {
  if(!['music','jingle','advert'].includes(asset.kind) || !/^[a-f0-9]{64}$/.test(asset.sha256) || !new RegExp('^'+asset.kind+'-'+asset.sha256+'\\.[a-z0-9]+$').test(asset.filename)) throw Error('Unsafe backup asset name');
  return asset.filename;
}
function requireAbsolute(...paths) { if(paths.some(p=>!isAbsolute(p))) throw Error('Backup paths must be absolute'); }
// Offline operation: stop playout and media/config writes before taking a snapshot.
export async function backupStation(db, mediaRoot, destination, timezone='Africa/Johannesburg') {
  requireAbsolute(mediaRoot,destination);
  await mkdir(destination);
  try {
    const databasePath=join(destination,'station.db');
    db.backupTo(databasePath);
    const snapshot=new RadioDatabase(databasePath,timezone);
    let assets;
    try { assets=allAssets(snapshot); } finally { snapshot.close(); }
    await mkdir(join(destination,'media'));
    for(const asset of assets) {
      const name=safeName(asset), target=join(destination,'media',name);
      await copyFile(join(mediaRoot,name),target);
      if(await digest(target)!==asset.sha256) throw Error('Media integrity failure: '+name);
    }
    const manifest={version:1,timezone,databaseSha256:await digest(databasePath),assetCount:assets.length};
    await writeFile(join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
    return manifest;
  } catch(error) { await rm(destination,{recursive:true,force:true}); throw error; }
}
// Restore into a new directory only; never overwrite a live station.
export async function restoreStation(source,destination) {
  requireAbsolute(source,destination);
  const manifest=JSON.parse(await readFile(join(source,'manifest.json'),'utf8'));
  if(manifest.version!==1 || typeof manifest.timezone!=='string' || !/^[a-f0-9]{64}$/.test(manifest.databaseSha256) || !Number.isSafeInteger(manifest.assetCount) || manifest.assetCount<0) throw Error('Invalid backup manifest');
  await mkdir(destination);
  try {
    const databasePath=join(destination,'station.db');
    await copyFile(join(source,'station.db'),databasePath);
    if(await digest(databasePath)!==manifest.databaseSha256) throw Error('Database integrity failure');
    const db=new RadioDatabase(databasePath,manifest.timezone);
    let assets;
    try { assets=allAssets(db); } finally { db.close(); }
    if(assets.length!==manifest.assetCount) throw Error('Backup asset count mismatch');
    await mkdir(join(destination,'media'));
    for(const asset of assets) {
      const name=safeName(asset), target=join(destination,'media',name);
      await copyFile(join(source,'media',name),target);
      if(await digest(target)!==asset.sha256) throw Error('Media integrity failure: '+name);
    }
    return {databasePath,mediaRoot:join(destination,'media'),timezone:manifest.timezone};
  } catch(error) { await rm(destination,{recursive:true,force:true}); throw error; }
}
