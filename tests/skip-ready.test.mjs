import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LivePlayout } from '../packages/audio-engine/src/live.mjs';
test('skip prepares its own successor before fading the current track',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-skip-ready-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const frames=240000,pcm=Buffer.alloc(frames*4);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(5000,i);
 const path=join(dir,'pcm');await writeFile(path,pcm);
 let time=0,active=null,idx=0,live,requested=false,waiting=false,releaseNext;
 const ready=new Promise(r=>releaseNext=r),decoded=[],events=[];
 const candidate=(id,kind='music',seed=17)=>({seed,item:{assetId:id,kind,durationSeconds:5,playlistId:'p',token:idx+1}});
 let outcome;
 const controller={status:()=>({}),preview:(now,seed)=>idx===0?candidate('A','music',seed):idx===1?candidate(outcome==='skipped'?'B':'J',outcome==='skipped'?'music':'jingle',seed):null,
 previewFollowing:()=>candidate('J','jingle'),previewAfterSkip:()=>candidate('B'),
 claim:(c,now)=>{active={...c.item,playbackId:c.item.assetId,startedAt:now.toISOString()};idx++;return active;},
 claimOverlap:()=>null,finish:(id,o)=>{outcome=o;active=null;},interrupt:()=>{},release:()=>{}};
 live=new LivePlayout({controller,library:{pathFor:id=>id},decoder:async(id,kind)=>{decoded.push(id);if(id==='B')await ready;return {kind,path,frames,dispose:async()=>{}};},
 clock:{async write(b){time+=b.length/4/48000*1000;const s=live.studioStatus();if(s.current?.assetId==='A'&&!requested&&s.current.position>=9600){requested=true;assert.ok(live.requestSkip());}
 if(s.current?.assetId==='A'&&s.skipPending&&s.current.state==='skip pending'){waiting=true;assert.ok(b.some(v=>v!==0),'Current track must remain audible while preparing');if(s.current.position>=28800)releaseNext();}
 await new Promise(r=>setTimeout(r,2));}},now:()=>new Date(time),musicFade:0,onEvent:e=>events.push([e.type,e.item?.assetId,time])});
 const result=await live.run({maxItems:2,signal:AbortSignal.timeout(15000)});
 assert.equal(result.handled,2);assert.ok(requested&&waiting);assert.deepEqual(decoded.slice().sort(),['A','B','J']);const end=events.find(x=>x[0]==='end'&&x[1]==='A'),start=events.find(x=>x[0]==='start'&&x[1]==='B');assert.ok(end&&start);assert.equal(start[2],end[2]);
});
