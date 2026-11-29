import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openStation } from '../apps/server/station.mjs';
import { runCommand } from '../apps/server/cli.mjs';
import { createHost } from '../apps/server/host.mjs';
import { readConfig } from '../apps/server/config.mjs';
const at=t=>new Date('2026-11-29T'+t+'+02:00');
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'radiolab-integration-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return readConfig({RADIOLAB_DATA_DIR:dir});
}
function configure(service,ads=false) {
  const add=(kind,digit,durationSeconds)=>{const sha256=digit.repeat(64);return service.db.addAsset({kind,sha256,filename:kind+'-'+sha256+'.wav',title:kind,artist:'',durationSeconds,bytes:100}).id;};
  const intro=add('jingle','a',5), jingle=add('jingle','b',5), s1=add('music','c',60),s2=add('music','d',60),ad=add('advert','e',30),extra=add('music','f',60);
  const config={timezone:'Africa/Johannesburg',playlists:[{id:'p',tracks:[s1,s2],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}],slots:[{id:'slot',playlistId:'p',kind:'weekly',days:[0],start:'08:00',end:'14:00'}],generalJingles:[jingle],campaigns:ads?[{id:'c',assetId:ad,validFrom:'2026-11-29',validUntil:'2026-11-29',dailyTarget:1,windows:[{start:'08:00',end:'09:00'}]}]:[],maxAdsPerBreak:2};
  service.save(config,0);return {config,intro,jingle,s1,s2,ad,extra};
}
function play(c,now) {const item=c.next(now),end=new Date(+now+item.durationSeconds*1000);c.finish(item.playbackId,'completed',end);return {item,end};}
test('host status reads actual persisted station, without claiming broadcast',async t=>{
  const cfg=await fixture(t), service=await openStation(cfg);
  const server=await createHost(cfg,service);server.listen(0,'127.0.0.1');await once(server,'listening');
  try {const url='http://127.0.0.1:'+server.address().port;assert.equal((await (await fetch(url+'/api/v1/station/status')).json()).configured,false);configure(service);const body=await (await fetch(url+'/api/v1/station/status')).json();assert.deepEqual(body,{storage:'ready',configured:true,revision:1,pendingConfiguration:false,plannerOwned:false,playbackOutstanding:false});assert.equal((await (await fetch(url+'/api/v1/health')).json()).engine,'not-installed');assert.equal((await fetch(url+'/api/v1/station/status',{method:'POST'})).status,405);}finally{await new Promise(resolve=>server.close(resolve));service.close();}
});
test('staged edits wait until song completion, preserve unchanged playlist rotation',async t=>{
  const cfg=await fixture(t),s=await openStation(cfg);try{const {config,s1,s2}=configure(s);const c=s.createAutomation();let now=play(c,at('08:00:00')).end;const song=c.next(now);assert.equal(song.assetId,s1);assert.equal(s.save({...config,maxAdsPerBreak:3},1).pending,true);assert.equal(c.next(now).playbackId,song.playbackId);assert.equal(s.status().revision,1);now=new Date(+now+60000);c.finish(song.playbackId,'completed',now);assert.equal(c.next(now).assetId,s2);assert.equal(s.status().revision,2);assert.equal(s.status().pendingConfiguration,false);}finally{s.close();}
});
test('pending edits survive restart and wait for mandatory post-ad jingle',async t=>{
  const cfg=await fixture(t);let s=await openStation(cfg);const {config,jingle}=configure(s,true);let c=s.createAutomation();let now=play(c,at('08:50:00')).end;now=play(c,now).end;const ad=c.next(now);assert.equal(ad.kind,'advert');s.save({...config,campaigns:[]},1);now=new Date(+now+30000);c.finish(ad.playbackId,'completed',now);s.close();s=await openStation(cfg);try{c=s.createAutomation({recover:true,now});const post=c.next(now);assert.equal(post.assetId,jingle);assert.equal(s.status().revision,1);now=new Date(+now+5000);c.finish(post.playbackId,'completed',now);assert.equal(c.next(now).kind,'music');assert.equal(s.status().revision,2);assert.equal(s.db.count('c','2026-11-29'),1);}finally{s.close();}
});
test('changed active playlist reintroduces and pending references cannot be archived',async t=>{
  const s=await openStation(await fixture(t));try{const {config,extra,intro}=configure(s);const c=s.createAutomation();let now=play(c,at('08:00:00')).end;now=play(c,now).end;const changed={...config,playlists:[{...config.playlists[0],tracks:[extra]}]};s.save(changed,1);assert.throws(()=>s.db.archiveAsset(extra),/configuration/);assert.throws(()=>s.save(config,1),/Cancel pending/);const next=play(c,now);assert.equal(next.item.assetId,intro);assert.equal(c.next(next.end).assetId,extra);}finally{s.close();}
});
test('invalid revisions, shapes, references and active removal rejected; cancel pending',async t=>{
  const s=await openStation(await fixture(t));try{const {config}=configure(s);const c=s.createAutomation();play(c,at('08:00:00'));assert.throws(()=>s.save(config,0),/changed/);assert.throws(()=>s.save({...config,playlists:[{...config.playlists[0],shuffle:'false'}]},1),/shape/);assert.throws(()=>s.save({...config,generalJingles:['unknown']},1),/asset/);assert.throws(()=>s.save({...config,playlists:[],slots:[]},1),/fallback/);s.save(config,1);s.db.cancelPending(1);assert.equal(s.status().pendingConfiguration,false);assert.equal(s.status().revision,1);}finally{s.close();}
});
test('operator commands import real audio and configure by ID; history and storage persist',async t=>{
  const cfg=await fixture(t);const wav=Buffer.alloc(16044);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);
  const source=join(cfg.dataDir,'track.wav');await writeFile(source,wav);const {asset}=await runCommand(['import','music',source],cfg);const j=(await runCommand(['import','jingle',source],cfg)).asset;
  await runCommand(['edit',asset.id,'Title','Artist'],cfg);assert.equal((await runCommand(['list','music','Artist'],cfg))[0].title,'Title');assert.equal((await runCommand(['verify',asset.id],cfg)).valid,true);
  const path=join(cfg.dataDir,'config.json');await writeFile(path,JSON.stringify({timezone:cfg.timezone,playlists:[{id:'p',tracks:[asset.id],shuffle:false,introJingleId:j.id,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:1,fallbackId:'p'}));assert.equal((await runCommand(['config-save','0',path],cfg)).revision,1);assert.equal((await runCommand(['config-get'],cfg)).revision,1);await assert.rejects(runCommand(['archive',asset.id],cfg),/configuration/);assert.equal((await runCommand(['history'],cfg)).length,0);
});
