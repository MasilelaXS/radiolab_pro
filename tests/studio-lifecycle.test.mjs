import test from 'node:test';
import assert from 'node:assert/strict';
import { createLifecycle } from '../apps/server/lifecycle.mjs';
test('Studio reuses the authenticated presenter snapshot when deriving transport status',async()=>{
 let calls=0;
 const station={status:()=>({plannerOwned:true}),db:{loadStation:()=>({config:{playlists:[{id:'p'}],fallbackId:'p',slots:[]}})}};
 const presenter={status:async()=>{calls++;return {connected:true,session:'test',launchId:null};}};
 const lifecycle=createLifecycle({dataDir:'.'},station,presenter);
 const s=await lifecycle.status({connected:true,session:'test',launchId:null});
 assert.equal(calls,0);assert.equal(s.phase,'external');assert.equal(s.canStop,true);assert.equal(s.canStart,false);
 assert.equal((await lifecycle.status()).phase,'external');assert.equal(calls,1);
});
