import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LivePlayout } from '../packages/audio-engine/src/live.mjs';
test('seek uses prepared PCM, skip reuses next spool and forward seek does not pad original duration',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-skip-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const frames=144000,pcm=Buffer.alloc(frames*4);
 for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(5000,i);
 const path=join(dir,'sample.pcm');await writeFile(path,pcm);
 let time=0,index=0,active=null,live,seekA=false,skipA=false,seekB=false;
 const ids=['A','B'],decoded=[],finishes=[];
 const candidate=(i,seed=17)=>i<ids.length?{seed,item:{assetId:ids[i],kind:'music',durationSeconds:3,playlistId:'p',token:i+1}}:null;
 const controller={status:()=>({}),preview:(now,seed)=>candidate(index,seed),previewFollowing:()=>candidate(index),claim:(c,now)=>{assert.equal(c.item.assetId,ids[index]);active={...c.item,playbackId:ids[index++],startedAt:now.toISOString()};return active;},claimOverlap:()=>null,finish:(id,outcome,now,effective)=>{finishes.push({id,outcome,effective,elapsed:(+now-Date.parse(active.startedAt))/1000});active=null;},interrupt:()=>{throw Error('Unexpected interruption');},release:()=>{}};
 live=new LivePlayout({controller,library:{pathFor:id=>id},decoder:async(id,kind)=>{decoded.push(id);return {kind,path,frames,dispose:async()=>{}};},clock:{async write(b){time+=b.length/4/48000*1000;const a=live.studioStatus();
   if(a.current?.assetId==='A'&&a.next?.state==='ready'&&!seekA&&a.current.position>10000){assert.ok(live.requestSeek('A',1.4));seekA=true;}
   if(a.current?.assetId==='A'&&seekA&&!skipA&&a.current.position>=1.4*48000){assert.ok(live.requestSkip());skipA=true;}
   if(a.current?.assetId==='B'&&!seekB&&a.current.position>10000){assert.ok(live.requestSeek('B',2.4));seekB=true;}
   await new Promise(resolve=>setTimeout(resolve,2));
 }},now:()=>new Date(time),musicFade:0});
 const result=await live.run({maxItems:2,signal:AbortSignal.timeout(15000)});
 assert.ok(seekA&&skipA&&seekB);assert.equal(result.handled,2);assert.deepEqual(decoded,['A','B']);assert.equal(finishes[0].outcome,'skipped');assert.equal(finishes[1].outcome,'completed');assert.ok(finishes[1].elapsed<1.1);assert.ok(finishes[1].effective<1.1);
});
