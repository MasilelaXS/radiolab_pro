import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { RadioDatabase } from '../packages/database/src/index.mjs';
import { backupStation, restoreStation } from '../packages/database/src/backup.mjs';
import { MusicLibrary } from '../packages/music-library/src/index.mjs';
const start='2026-11-29T08:00:00Z';
function add(db,kind,sha256,durationSeconds=1,bytes=5) { return db.addAsset({kind,sha256,filename:kind+'-'+sha256+'.wav',title:'Original',artist:'Artist',durationSeconds,bytes}); }
async function fixture(t) { const dir=await mkdtemp(join(tmpdir(),'radiolab-maint-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir; }
function wav() { const b=Buffer.alloc(16044);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);return b; }
test('metadata edits, reversible archive, catalogue and history preservation',()=>{
 const db=new RadioDatabase(':memory:');try{const a=add(db,'music','a'.repeat(64));const p=db.beginPlayback({kind:'music',assetId:a.id,playlistId:'p',startedAt:start});assert.throws(()=>db.archiveAsset(a.id),/active playback/);db.finishPlayback(p,'completed','2026-11-29T08:00:01Z');assert.equal(db.editAsset(a.id,{title:' Updated ',artist:'New'}).title,'Updated');assert.throws(()=>db.editAsset(a.id,{title:'',artist:'New'}));assert.equal(db.archiveAsset(a.id).archived,1);assert.equal(db.listAssets().length,0);assert.equal(db.listAssets({includeArchived:true})[0].title,'Updated');assert.equal(db.history()[0].assetId,a.id);assert.throws(()=>db.beginPlayback({kind:'music',assetId:a.id,playlistId:'p',startedAt:start}));assert.equal(db.restoreAsset(a.id).archived,0);assert.equal(db.listAssets().length,1);}finally{db.close();}
});
test('configured assets and owed jingles cannot be archived',()=>{
 const db=new RadioDatabase(':memory:');try{const a=add(db,'music','a'.repeat(64)),j=add(db,'jingle','b'.repeat(64)),ad=add(db,'advert','c'.repeat(64));db.saveStation({timezone:'Africa/Johannesburg',playlists:[{tracks:[a.id],introJingleId:j.id,jingles:{specialIds:[]}}]},0,()=>{});assert.throws(()=>db.archiveAsset(a.id),/configuration/);assert.throws(()=>db.archiveAsset(j.id),/configuration/);db.saveStation({timezone:'Africa/Johannesburg',playlists:[]},1,()=>{});const p=db.beginPlayback({kind:'advert',assetId:ad.id,playlistId:'p',campaignId:'c',startedAt:start},{postAdJingleId:j.id});db.finishPlayback(p,'failed',start);assert.throws(()=>db.archiveAsset(j.id),/obligation/);const jp=db.beginPlayback({kind:'jingle',assetId:j.id,playlistId:'p',startedAt:start},{afterAdId:p});db.finishPlayback(jp,'completed','2026-11-29T08:00:01Z');assert.equal(db.archiveAsset(j.id).archived,1);}finally{db.close();}
});
test('schema v1 migrates existing rows to active assets',async t=>{
 const dir=await fixture(t),path=join(dir,'station.db');let db=new RadioDatabase(path);const a=add(db,'music','a'.repeat(64));db.close();const old=new DatabaseSync(path);old.exec('DROP TABLE media_quarantine; DROP TABLE pending_config; DROP TABLE automation_state; DROP INDEX one_open_play; ALTER TABLE playback DROP COLUMN tail; CREATE UNIQUE INDEX one_open_play ON playback((1)) WHERE outcome IS NULL; ALTER TABLE assets DROP COLUMN archived; PRAGMA user_version=1');old.close();db=new RadioDatabase(path);try{assert.equal(db.getAsset(a.id).archived,0);assert.equal(db.listAssets().length,1);}finally{db.close();}
});
test('archived duplicate import requires explicit restore',async t=>{
 const dir=await fixture(t),source=join(dir,'track.wav');await writeFile(source,wav());const db=new RadioDatabase(':memory:');try{const lib=new MusicLibrary(db,join(dir,'media'));const {asset}=await lib.importFile(source);db.archiveAsset(asset.id);await assert.rejects(lib.importFile(source),/archived/);db.restoreAsset(asset.id);assert.equal((await lib.importFile(source)).duplicate,true);}finally{db.close();}
});
test('backup and restore keep archived media, ad ledger, history and metadata',async t=>{
 const dir=await fixture(t),root=join(dir,'media'),backup=join(dir,'backup'),restored=join(dir,'restored');await mkdir(root);const db=new RadioDatabase(join(dir,'station.db'));try{const bytes=Buffer.from('audio');const hash=createHash('sha256').update(bytes).digest('hex');const a=add(db,'music',hash);await writeFile(join(root,a.filename),bytes);db.editAsset(a.id,{title:'Renamed',artist:'Artist'});db.archiveAsset(a.id);db.record({campaignId:'c',startedAt:start,completedAt:'2026-11-29T08:00:01Z'});assert.equal((await backupStation(db,root,backup)).assetCount,1);await assert.rejects(backupStation(db,root,backup),/EEXIST/);const result=await restoreStation(backup,restored);const copy=new RadioDatabase(result.databasePath);try{assert.equal(copy.count('c','2026-11-29'),1);assert.equal(copy.getAsset(a.id).archived,1);assert.equal(copy.getAsset(a.id).title,'Renamed');assert.deepEqual(await readFile(join(result.mediaRoot,a.filename)),bytes);}finally{copy.close();}await assert.rejects(restoreStation(backup,restored),/EEXIST/);await writeFile(join(backup,'media',a.filename),'tampered');const bad=join(dir,'bad');await assert.rejects(restoreStation(backup,bad),/integrity/);await assert.rejects(stat(bad),/ENOENT/);}finally{db.close();}
});
