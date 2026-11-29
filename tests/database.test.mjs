import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RadioDatabase } from '../packages/database/src/index.mjs';
import { MusicLibrary } from '../packages/music-library/src/index.mjs';
const start='2026-11-29T21:59:30.000Z', end='2026-11-29T22:00:00.000Z';
function asset(db,kind,digit,durationSeconds=30) { const sha256=digit.repeat(64); return db.addAsset({kind,sha256,filename:kind+'-'+sha256+'.wav',title:kind,artist:'Artist',durationSeconds,bytes:100}); }
async function fixture(t) { const dir=await mkdtemp(join(tmpdir(),'radiolab-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir; }
function wav() { const b=Buffer.alloc(44+16000);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);return b; }
test('durable asset catalogue and ledger survive reopening; local start date, idempotency',async t=>{
 const dir=await fixture(t), path=join(dir,'radio.db');let db=new RadioDatabase(path);const a=asset(db,'music','a');db.record({campaignId:'c',startedAt:start,completedAt:end});db.close();db=new RadioDatabase(path);
 try { assert.equal(db.getAsset(a.id).artist,'Artist');assert.equal(db.count('c','2026-11-29'),1);assert.equal(db.count('c','2026-11-30'),0);db.record({campaignId:'c',startedAt:start,completedAt:end});assert.equal(db.count('c','2026-11-29'),1);assert.throws(()=>db.record({campaignId:'c',startedAt:start,completedAt:'2026-11-29T22:00:01Z'})); }finally{db.close();}assert.throws(()=>new RadioDatabase(path,'UTC'));
});
test('catalogue deduplicates by kind and hash, searches literally and rejects invalid records',()=>{
 const db=new RadioDatabase(':memory:');try{const a=asset(db,'music','a');assert.equal(asset(db,'music','a').id,a.id);asset(db,'jingle','a');assert.equal(db.listAssets({search:'ARTIST'}).length,2);assert.equal(db.listAssets({search:'%'}).length,0);assert.equal(db.listAssets({kind:'music'}).length,1);assert.throws(()=>asset(db,'music','b',0));assert.throws(()=>db.listAssets({limit:501}));}finally{db.close();}
});
test('station config revisions, derived catalogue, rollback on rejected validation',()=>{
 const db=new RadioDatabase(':memory:');try{const a=asset(db,'music','a');const config={timezone:'Africa/Johannesburg',assets:[{id:'fake'}],playlists:[]};const saved=db.saveStation(config,0,c=>assert.deepEqual(c.assets,[{id:a.id,kind:'music',durationSeconds:30}]));assert.equal(saved.revision,1);assert.throws(()=>db.saveStation(config,0,()=>{}));assert.throws(()=>db.saveStation(config,1,()=>{throw Error('Invalid playlist');}));assert.equal(db.loadStation().revision,1);assert.throws(()=>db.saveStation({...config,timezone:'UTC'},1,()=>{}));}finally{db.close();}
});
test('ad completion and owed jingle persist atomically; recovery prevents bypass',async t=>{
 const dir=await fixture(t), path=join(dir,'radio.db');let db=new RadioDatabase(path);const ad=asset(db,'advert','a'),j=asset(db,'jingle','b',5),s=asset(db,'music','c');const id=db.beginPlayback({assetId:ad.id,kind:'advert',playlistId:'p',campaignId:'c',startedAt:start},{postAdJingleId:j.id});assert.throws(()=>db.finishPlayback(id,'completed',start));assert.throws(()=>db.beginPlayback({assetId:s.id,kind:'music',playlistId:'p',startedAt:start}));db.finishPlayback(id,'completed',end);db.close();db=new RadioDatabase(path);
 try{assert.equal(db.count('c','2026-11-29'),1);assert.deepEqual(db.pendingJingle(),{id,postAdJingleId:j.id});assert.throws(()=>db.beginPlayback({assetId:s.id,kind:'music',playlistId:'p',startedAt:end}));const jp=db.beginPlayback({assetId:j.id,kind:'jingle',playlistId:'p',startedAt:end},{afterAdId:id});db.finishPlayback(jp,'failed',end);assert.equal(db.pendingJingle().id,id);const retry=db.beginPlayback({assetId:j.id,kind:'jingle',playlistId:'p',startedAt:end},{afterAdId:id});db.finishPlayback(retry,'completed','2026-11-29T22:00:05Z');assert.equal(db.pendingJingle(),null);assert.equal(db.history().length,3);}finally{db.close();}
});
test('interrupted ads are not billed but still owe a jingle',()=>{
 const db=new RadioDatabase(':memory:');try{const ad=asset(db,'advert','a'),j=asset(db,'jingle','b');const id=db.beginPlayback({assetId:ad.id,kind:'advert',playlistId:'p',campaignId:'c',startedAt:start},{postAdJingleId:j.id});assert.equal(db.recoverInterrupted(end).id,id);assert.equal(db.count('c','2026-11-29'),0);assert.equal(db.history()[0].outcome,'interrupted');}finally{db.close();}
});
test('real WAV import, duration probing, managed copies, duplicate detection and integrity',async t=>{
 const dir=await fixture(t);const db=new RadioDatabase(':memory:');t.after(()=>db.close());const library=new MusicLibrary(db,join(dir,'media'));const source=join(dir,'Test Song.wav');await writeFile(source,wav());const first=await library.importFile(source);assert.equal(first.duplicate,false);assert.equal(first.asset.title,'Test Song');assert.equal(first.asset.durationSeconds,1);assert.equal(await library.verify(first.asset.id),true);const other=join(dir,'Renamed.wav');await copyFile(source,other);const duplicate=await library.importFile(other);assert.equal(duplicate.duplicate,true);assert.equal(duplicate.asset.id,first.asset.id);await rm(source);assert.equal(await library.verify(first.asset.id),true);await writeFile(library.pathFor(first.asset.id),'corrupt');assert.equal(await library.verify(first.asset.id),false);await assert.rejects(library.importFile(other),/damaged/);
});
test('reject corrupt and unsupported media without cataloguing',async t=>{
 const dir=await fixture(t);const db=new RadioDatabase(':memory:');t.after(()=>db.close());const library=new MusicLibrary(db,join(dir,'media'));const source=join(dir,'bad.wav');await writeFile(source,'not audio');await assert.rejects(library.importFile(source));await assert.rejects(library.importFile(join(dir,'bad.exe')));assert.equal(db.listAssets().length,0);
});
