import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RadioDatabase } from '../packages/database/src/index.mjs';
import { PersistentAutomation } from '../packages/database/src/controller.mjs';
import { AutomationEngine } from '../dist/automation-engine/src/index.js';
const at=(t)=>new Date('2026-11-29T'+t+'+02:00');
function config(db,ads=false) {
 const add=(kind,digit,durationSeconds)=>{const sha256=digit.repeat(64);return db.addAsset({kind,sha256,filename:kind+'-'+sha256+'.wav',title:kind,artist:'',durationSeconds,bytes:100}).id;};
 const intro=add('jingle','a',5), jingle=add('jingle','b',5), s1=add('music','c',60),s2=add('music','d',60),ad=add('advert','e',30);
 const station={timezone:'Africa/Johannesburg',assets:[],playlists:[{id:'p',tracks:[s1,s2],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}],slots:[{id:'slot',playlistId:'p',kind:'weekly',days:[0],start:'08:00',end:'14:00'}],generalJingles:[jingle],campaigns:ads?[{id:'c',assetId:ad,validFrom:'2026-11-29',validUntil:'2026-11-29',dailyTarget:1,windows:[{start:'08:00',end:'09:00'}]}]:[],maxAdsPerBreak:2};
 db.saveStation(station,0,c=>new AutomationEngine(c,db));return {intro,jingle,s1,s2,ad,station};
}
function play(controller,now) {const item=controller.next(now);const end=new Date(+now+item.durationSeconds*1000);controller.finish(item.playbackId,'completed',end);return {item,end};}
async function disk(t) {const dir=await mkdtemp(join(tmpdir(),'radiolab-state-'));t.after(()=>rm(dir,{recursive:true,force:true}));return join(dir,'station.db');}
test('restart resumes rotation in gap without repeated introduction',async t=>{
 const path=await disk(t);let db=new RadioDatabase(path);const {s1,s2}=config(db);let c=new PersistentAutomation(db);let now=play(c,at('13:59:00')).end;const first=play(c,now);assert.equal(first.item.assetId,s1);c.release();db.close();db=new RadioDatabase(path);try{c=new PersistentAutomation(db);const next=c.next(first.end);assert.equal(next.assetId,s2);assert.equal(next.kind,'music');assert.equal(c.next(first.end).playbackId,next.playbackId);assert.equal(db.history().length,3);}finally{db.close();}
});
test('completed ad and post-ad jingle survive crash, failed retry and handover',async t=>{
 const path=await disk(t);let db=new RadioDatabase(path);const {jingle}=config(db,true);let c=new PersistentAutomation(db);let now=play(c,at('08:50:00')).end;now=play(c,now).end;const ad=play(c,now);assert.equal(ad.item.kind,'advert');assert.equal(db.count('c','2026-11-29'),1);db.close();db=new RadioDatabase(path);try{c=new PersistentAutomation(db,{recover:true,now:ad.end});const j=c.next(ad.end);assert.equal(j.assetId,jingle);c.finish(j.playbackId,'failed',ad.end);assert.throws(()=>c.next(ad.end),/Jingle failed/);c.clearFault();const retry=play(c,ad.end);assert.equal(retry.item.assetId,jingle);assert.equal(db.pendingJingle(),null);assert.equal(c.next(retry.end).kind,'music');assert.equal(db.count('c','2026-11-29'),1);}finally{db.close();}
});
test('interrupted ad not counted; recovery fences stale owners and requires its jingle',()=>{
 const db=new RadioDatabase(':memory:');try{const {jingle}=config(db,true);const a=new PersistentAutomation(db);let now=play(a,at('08:50:00')).end;now=play(a,now).end;const ad=a.next(now);assert.equal(ad.kind,'advert');assert.throws(()=>new PersistentAutomation(db),/owner/);const b=new PersistentAutomation(db,{recover:true,now});assert.equal(db.count('c','2026-11-29'),0);assert.throws(()=>a.finish(ad.playbackId,'failed',now),/ownership/);assert.equal(b.next(now).assetId,jingle);}finally{db.close();}
});
test('failed transaction leaves outstanding play and checkpoint intact',()=>{
 const db=new RadioDatabase(':memory:');try{config(db);const c=new PersistentAutomation(db);const now=at('08:00:00'), intro=c.next(now);assert.throws(()=>c.finish(intro.playbackId,'completed',now),/Premature/);assert.equal(c.next(now).playbackId,intro.playbackId);assert.equal(db.history()[0].outcome,null);assert.throws(()=>c.release(),/active/);c.finish(intro.playbackId,'completed',new Date(+now+5000));assert.equal(db.history()[0].outcome,'completed');}finally{db.close();}
});
test('configuration edits require explicit safe reset; queued jingles protected',()=>{
 const db=new RadioDatabase(':memory:');try{const {station}=config(db);const sha256='f'.repeat(64),j=db.addAsset({kind:'jingle',sha256,filename:'jingle-'+sha256+'.wav',title:'Extra',artist:'',durationSeconds:5,bytes:100});const c=new PersistentAutomation(db);c.requestJingle(j.id);assert.throws(()=>db.archiveAsset(j.id),/queued/);assert.throws(()=>db.saveStation(station,1,()=>{}),/Reset/);c.reset();assert.equal(db.saveStation(station,1,x=>new AutomationEngine(x,db)).revision,2);assert.equal(db.archiveAsset(j.id).archived,1);}finally{db.close();}
});
