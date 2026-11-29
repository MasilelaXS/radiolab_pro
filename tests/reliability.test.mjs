import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RadioDatabase } from '../packages/database/src/index.mjs';
import { openEmergency } from '../packages/audio-engine/src/index.mjs';
test('quarantine survives database reopen and preserves asset metadata',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-quarantine-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'station.db');let db=new RadioDatabase(path);const sha256='a'.repeat(64),asset=db.addAsset({kind:'music',sha256,filename:'music-'+sha256+'.wav',title:'Track',artist:'',durationSeconds:1,bytes:100});db.quarantineAsset(asset.id,'decode failed');db.close();db=new RadioDatabase(path);try{assert.equal(db.quarantinedAssets()[0].reason,'decode failed');assert.equal(db.getAsset(asset.id).title,'Track');db.clearQuarantine(asset.id);assert.deepEqual(db.quarantinedAssets(),[]);}finally{db.close();}
});
test('emergency audio decodes real WAV and loops without dropping frames',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-emergency-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'tone.wav');const b=Buffer.alloc(16044);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);for(let i=0;i<8000;i++)b.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*440*i/8000)),44+i*2);await writeFile(path,b);const emergency=await openEmergency(path,{tempRoot:dir});try{const first=await emergency.read(960);for(let i=1;i<50;i++)assert.equal((await emergency.read(960)).length,3840);assert.deepEqual(await emergency.read(960),first);assert.ok(first.some(x=>x!==0));}finally{await emergency.close();}
});

test('output supervisor retries sink errors only with bounded backoff and stops on abort',async()=>{
 const {superviseOutput}=await import('../packages/audio-engine/src/index.mjs');const delays=[],attempts=[];const fault=()=>Object.assign(Error('speaker failed'),{code:'RADIOLAB_SINK'});
 const result=await superviseOutput(async n=>{attempts.push(n);if(n<2)throw fault();return 'ready';},{maxRetries:2,baseDelayMs:10,wait:async n=>delays.push(n)});assert.equal(result,'ready');assert.deepEqual(attempts,[0,1,2]);assert.deepEqual(delays,[10,20]);let calls=0;await assert.rejects(superviseOutput(async()=>{calls++;throw Error('database failure');},{wait:async()=>{}}),/database failure/);assert.equal(calls,1);await assert.rejects(superviseOutput(async()=>{throw fault();},{maxRetries:0}),/speaker failed/);const c=new AbortController();await superviseOutput(async()=>{throw fault();},{signal:c.signal,wait:async()=>c.abort()});assert.equal(c.signal.aborted,true);
});
