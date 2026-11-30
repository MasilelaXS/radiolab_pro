import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { presenterActions, openPresenterControl, presenterClient } from '../apps/server/presenter-control.mjs';
function fixture(){
  const cp={playlistId:'p',manualJingles:[],fault:null},capture={failed:false},presenter={muted:true,micGainDb:0,setMuted(v){this.muted=v;},setMicGain(v){this.micGainDb=v;}};
  const live={current:{playbackId:'play1',kind:'music',assetId:'m',playlistId:'p',startedAt:'2026-11-30T00:00:00Z',durationSeconds:60},skips:0,requestSkip(){this.skips++;return true;}};
  const controller={status:()=>cp,requestJingle:id=>cp.manualJingles.push(id)};
  const assets={m:{title:'Music',kind:'music',filename:'private.wav'},j:{title:'Jingle',kind:'jingle'},a:{title:'Advert',kind:'advert'}};
  const blocked=[];const station={db:{getAsset:id=>assets[id],quarantinedAssets:()=>blocked}};
  const actions=presenterActions({live,controller,station,presenter,capture,session:'session'});
  return {actions,live,cp,capture,presenter,blocked,assets};
}
const send=(f,action,body={})=>f.actions.command({session:'session',action,...body});
const rejects=(fn,status)=>assert.throws(fn,e=>e.status===status);
test('skip targets a specific active music record and never speech or stale session',()=>{const f=fixture();assert.equal(send(f,'skip',{playbackId:'play1'}).accepted,true);assert.equal(f.live.skips,1);rejects(()=>send(f,'skip',{playbackId:'old'}),409);rejects(()=>send(f,'skip',{playbackId:'play1',session:'old'}),409);f.live.current.kind='advert';rejects(()=>send(f,'skip',{playbackId:'play1'}),409);assert.equal(f.live.skips,1);});
test('manual jingles use controller queue with type, quarantine, fault and capacity checks',()=>{const f=fixture();send(f,'jingle',{id:'j'});assert.deepEqual(f.actions.status().queued,[{id:'j',title:'Jingle',artist:''}]);rejects(()=>send(f,'jingle',{id:'a'}),422);f.blocked.push({assetId:'j'});rejects(()=>send(f,'jingle',{id:'j'}),422);f.blocked.length=0;f.cp.fault='broken';rejects(()=>send(f,'jingle',{id:'j'}),409);f.cp.fault=null;f.cp.manualJingles=Array(32).fill('j');rejects(()=>send(f,'jingle',{id:'j'}),409);});
test('microphone commands validate gain, mute and disconnected capture',()=>{const f=fixture();send(f,'mute',{muted:false});send(f,'gain',{gainDb:6});assert.deepEqual(f.actions.status().microphone,{available:true,muted:false,gainDb:6});rejects(()=>send(f,'gain',{gainDb:19}),400);rejects(()=>send(f,'mute',{muted:'false'}),400);f.capture.failed=true;rejects(()=>send(f,'mute',{muted:false}),409);send(f,'mute',{muted:true});assert.equal(f.actions.status().microphone.muted,true);});
test('actual loopback bridge checks token, acknowledges actions, reports offline after close',async t=>{const dir=await mkdtemp(join(tmpdir(),'radio-control-'));t.after(()=>rm(dir,{recursive:true,force:true}));const f=fixture(),client=presenterClient(dir);assert.equal((await client.status()).connected,false);const service=await openPresenterControl(dir,f.actions);try{const d=JSON.parse(await readFile(join(dir,'presenter-control.json'),'utf8'));const url='http://127.0.0.1:'+d.port;assert.equal((await fetch(url+'/status')).status,403);assert.equal((await fetch(url+'/status',{headers:{Authorization:'Bearer '+'0'.repeat(64)}})).status,403);const s=await client.status();assert.equal(s.current.title,'Music');assert.ok(!JSON.stringify(s).includes('private'));assert.ok(!JSON.stringify(s).includes(d.token));await assert.rejects(client.command({session:'old',action:'skip',playbackId:'play1'}),e=>e.status===409);assert.equal((await client.command({session:s.session,action:'jingle',id:'j'})).accepted,true);assert.equal((await client.status()).queued.length,1);}finally{await service.close();}assert.equal((await client.status()).connected,false);await assert.rejects(client.command({session:'session',action:'skip',playbackId:'play1'}),e=>e.status===503);});

test('fast telemetry uses live PCM state without querying the database',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-telemetry-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const station={db:new Proxy({},{get(){throw Error('Unexpected database access');}})};
 let sample=0;
 const live={studioStatus(options){assert.equal(options.compact,true);return {phase:'playing',sampleRate:48000,meter:{leftDb:-12,rightDb:-18,scope:[.1,.2],at:Date.now()},current:{position:++sample*4800}};}};
 const actions=presenterActions({live,controller:{},station,presenter:{},session:'test-telemetry'});
 const service=await openPresenterControl(dir,actions);try{
  const client=presenterClient(dir);const a=await client.telemetry(),b=await client.telemetry();
  assert.equal(a.connected,true);assert.equal(a.session,'test-telemetry');assert.equal(b.studio.current.position-a.studio.current.position,4800);assert.equal(b.studio.meter.rightDb,-18);
  assert.equal(b.playlist,undefined);assert.equal(b.studio.current.waveform,undefined);
  const d=JSON.parse(await readFile(join(dir,'presenter-control.json'),'utf8'));assert.equal((await fetch('http://127.0.0.1:'+d.port+'/telemetry')).status,403);
 }finally{await service.close();}
 assert.equal((await presenterClient(dir).telemetry()).connected,false);
});
