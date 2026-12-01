import test from 'node:test';
import assert from 'node:assert/strict';
import { artworkService } from '../apps/server/artwork.mjs';
const station={db:{getAsset:id=>({kind:'music',sha256:id})},library:{pathFor:id=>id}};
test('concurrent requests are queued and duplicate requests share extraction',async()=>{
 let active=0,max=0,calls=0;
 const artwork=artworkService(station,{maxConcurrent:1,extract:async path=>{calls++;active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,10));active--;return Buffer.from(path);}});
 const results=await Promise.all(['a','b','c','a'].map(artwork));
 assert.deepEqual(results.map(x=>x.toString()),['a','b','c','a']);assert.equal(max,1);assert.equal(calls,3);
});
test('transient failure is not cached as missing; definitive no cover is cached',async()=>{
 let calls=0;
 const artwork=artworkService(station,{extract:async()=>{calls++;if(calls===1)throw Error('temporary');return null;}});
 await assert.rejects(artwork('a'),/temporary/);assert.equal(await artwork('a'),null);assert.equal(await artwork('a'),null);assert.equal(calls,2);
});
