import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { openStation } from '../apps/server/station.mjs';
import { LivePlayout, PcmClock, writableSink } from '../packages/audio-engine/src/index.mjs';
const at=t=>new Date('2026-11-29T'+t+'+02:00');
async function station(t,{ads=false,slots=false}={}){
  const dir=await mkdtemp(join(tmpdir(),'radiolab-live-'));const s=await openStation({dataDir:dir,timezone:'Africa/Johannesburg'});
  t.after(async()=>{s.close();await rm(dir,{recursive:true,force:true});});
  const add=(kind,digit)=>{const sha256=digit.repeat(64);return s.db.addAsset({kind,sha256,filename:kind+'-'+sha256+'.wav',title:kind,artist:'',durationSeconds:1,bytes:100}).id;};
  const intro=add('jingle','a'), jingle=add('jingle','b'), music=add('music','c'), other=add('music','d'), ad=add('advert','e');
  const playlist=(id,track)=>({id,tracks:[track],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}});
  s.save({timezone:'Africa/Johannesburg',playlists:[playlist('p',music),playlist('q',other)],slots:slots?[{id:'p1',playlistId:'p',kind:'weekly',days:[0],start:'08:00',end:'14:00'},{id:'p2',playlistId:'q',kind:'weekly',days:[0],start:'14:00',end:'18:00'}]:[],generalJingles:[jingle],campaigns:ads?[{id:'ad',assetId:ad,validFrom:'2026-11-29',validUntil:'2026-11-29',dailyTarget:1,windows:[{start:'08:00',end:'09:00'}]}]:[],maxAdsPerBreak:2,fallbackId:'p'},0);
  const path=join(dir,'prepared.pcm'),buf=Buffer.alloc(48000*4);for(let i=0;i<buf.length;i+=2)buf.writeInt16LE(5000,i);await writeFile(path,buf);
  const decoder=async(_,kind)=>({kind,path,frames:48000,dispose:async()=>{}});
  return {s,decoder,music,other,ad,jingle,intro,dir};
}
function timeHarness(start){let ms=+start,frames=0,peak=0;const sink={write:async b=>{frames+=b.length/4;for(let i=0;i<b.length;i+=2)peak=Math.max(peak,Math.abs(b.readInt16LE(i)));}};const clock=new PcmClock(sink,{monotonic:()=>ms,wait:async n=>{ms+=n;}});return {clock,now:()=>new Date(ms),frames:()=>frames,peak:()=>peak};}
function finish(c,item){c.finish(item.playbackId,'completed',new Date(Date.parse(item.startedAt)+1000));}
test('preview leaves journal untouched and claim rechecks programme boundary',async t=>{
 const {s,music}=await station(t,{slots:true});const c=s.createAutomation();const intro=c.next(at('13:59:50'));finish(c,intro);const preview=c.preview(at('13:59:55'));assert.equal(preview.item.assetId,music);assert.equal(s.db.history().length,1);assert.equal(c.claim(preview,at('14:00:00')),null);assert.equal(s.db.history().length,1);const next=c.claim(c.preview(at('14:00:00')),at('14:00:00'));assert.equal(next.kind,'intro');assert.equal(next.playlistId,'q');finish(c,next);c.release();
});
test('expired ad candidate is not claimed after preparation delay',async t=>{
 const {s}=await station(t,{ads:true});const c=s.createAutomation();const intro=c.next(at('08:58:00'));finish(c,intro);const song=c.next(at('08:58:01'));finish(c,song);const p=c.preview(at('08:59:58'));assert.equal(p.item.kind,'advert');assert.equal(c.claim(p,at('09:00:00')),null);assert.equal(s.db.count('ad','2026-11-29'),0);assert.equal(s.db.history().length,2);c.release();
});
test('real-time adapter sends scheduled PCM, counts only completed ad and follows it with jingle',async t=>{
 const {s,decoder}=await station(t,{ads:true});const h=timeHarness(at('08:50:00'));const events=[];const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,...h,onEvent:e=>events.push(e)});await live.run({maxItems:5});assert.deepEqual(events.filter(e=>e.type==='start').map(e=>e.item.kind),['intro','music','advert','jingle','music']);assert.equal(s.db.count('ad','2026-11-29'),1);assert.equal(s.db.pendingJingle(),null);assert.equal(s.db.history().length,5);assert.ok(h.frames()>=5*48000);assert.equal(s.status().plannerOwned,false);
});
test('manual skip affects only songs; interruption is not completed',async t=>{
 const {s,decoder}=await station(t);const h=timeHarness(at('08:00:00'));const abort=new AbortController();let live;live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,...h,onEvent:e=>{if(e.type==='start'&&e.item.kind==='intro')assert.equal(live.requestSkip(),false);if(e.type==='start'&&e.item.kind==='music')assert.equal(live.requestSkip(),true);if(e.type==='end'&&e.skipped)abort.abort();}});await live.run({signal:abort.signal});assert.ok(s.db.history().some(x=>x.outcome==='skipped'));assert.equal(s.db.openPlayback(),null);assert.equal(s.status().plannerOwned,false);
});
test('sink failure during an active advert interrupts rather than billing it',async t=>{
 const {s,decoder}=await station(t,{ads:true});let ms=+at('08:50:00'),fail=false;const clock=new PcmClock({write:async()=>{if(fail)throw Error('broken');}},{monotonic:()=>ms,wait:async n=>{ms+=n;}});const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,clock,now:()=>new Date(ms),onEvent:e=>{if(e.type==='start'&&e.item.kind==='advert')fail=true;}});await assert.rejects(live.run({maxItems:5}),/sink failed/);assert.equal(s.db.count('ad','2026-11-29'),0);assert.ok(s.db.pendingJingle());assert.equal(s.db.history().find(x=>x.kind==='advert').outcome,'interrupted');assert.equal(s.status().plannerOwned,false);
});
test('PCM clock paces frames and writable sink respects callback and timeout',async()=>{
 let ms=0,writes=0;const stream=new Writable({write(_b,_e,cb){writes++;cb();}});const sink=writableSink(stream);const clock=new PcmClock(sink,{monotonic:()=>ms,wait:async n=>{ms+=n;}});await clock.write(Buffer.alloc(3840));await clock.write(Buffer.alloc(1920));assert.equal(ms,30);assert.equal(writes,2);sink.close();stream.end();const hung=new Writable({write(){}});const slow=writableSink(hung,{timeoutMs:10});await assert.rejects(slow.write(Buffer.alloc(4)),/timed out/);slow.close();hung.destroy();
});
test('real FFmpeg source plays on wall clock and commits journal after audio output',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radiolab-real-live-'));const s=await openStation({dataDir:dir,timezone:'Africa/Johannesburg'});t.after(async()=>{s.close();await rm(dir,{recursive:true,force:true});});
 const b=Buffer.alloc(16044);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);for(let i=0;i<8000;i++)b.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*440*i/8000)),44+i*2);
 const source=join(dir,'tone.wav');await writeFile(source,b);const j=(await s.library.importFile(source,'jingle')).asset,m=(await s.library.importFile(source,'music')).asset;
 s.save({timezone:'Africa/Johannesburg',playlists:[{id:'p',tracks:[m.id],shuffle:false,introJingleId:j.id,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:1,fallbackId:'p'},0);
 let nonzero=false,frames=0;const live=new LivePlayout({controller:s.createAutomation(),library:s.library,sink:{write:async b=>{frames+=b.length/4;if(b.some(x=>x!==0))nonzero=true;}},decoderOptions:{tempRoot:dir}});const started=Date.now();await live.run({maxItems:1});assert.ok(Date.now()-started>=950);assert.ok(frames>=48000);assert.ok(nonzero);assert.equal(s.db.history()[0].outcome,'completed');assert.equal(s.db.history()[0].kind,'intro');
});

function twoSongs(s,music,other){const cfg=s.db.loadStation();const p=cfg.config.playlists[0];s.save({...cfg.config,playlists:[{...p,tracks:[music,other]},...cfg.config.playlists.slice(1)]},cfg.revision);}
test('prefetch of completed advert is speculative and leaves actual count and debt untouched',async t=>{
 const {s,jingle}=await station(t,{ads:true});const c=s.createAutomation();const intro=c.next(at('08:50:00'));finish(c,intro);const music=c.next(at('08:50:01'));finish(c,music);const ad=c.next(at('08:50:02'));assert.equal(ad.kind,'advert');const predicted=c.previewFollowing(ad.playbackId,at('08:50:03'));assert.equal(predicted.item.assetId,jingle);assert.equal(s.db.count('ad','2026-11-29'),0);assert.equal(s.db.history().length,3);assert.equal(s.db.pendingJingle(),null);finish(c,ad);assert.equal(c.claim(predicted,at('08:50:03')).assetId,jingle);
});
test('live prefetch overlaps actual music samples and completes each durable journal separately',async t=>{
 const {s,decoder,music,other}=await station(t);twoSongs(s,music,other);const h=timeHarness(at('08:00:00'));const events=[];let preparedDuringSong=false;
 const wrapped=async(path,kind,opts)=>{if(path===s.library.pathFor(other)&&s.db.openPlayback())preparedDuringSong=true;return decoder(path,kind,opts);};
 const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder:wrapped,...h,musicFade:0.2,onEvent:e=>{events.push({...e,frames:h.frames(),time:+h.now()});if(e.type==='start'&&e.item.assetId===other)assert.equal(s.db.history().filter(x=>x.outcome===null).length,2);}});
 await live.run({maxItems:3});const starts=events.filter(e=>e.type==='start'),ends=events.filter(e=>e.type==='end');assert.equal(starts.length,3);assert.equal(ends.length,3);assert.equal(preparedDuringSong,true);assert.equal(ends[0].frames,starts[1].frames);assert.equal(ends[1].frames-starts[2].frames,9600);assert.equal(ends[2].frames-starts[0].frames,134400);assert.ok(h.peak()>7000&&h.peak()<7100);assert.ok(s.db.history().every(x=>x.outcome==='completed'));assert.equal(s.db.openTail(),null);assert.equal(s.status().plannerOwned,false);
});
test('overlap journal cannot complete early; recovery interrupts both songs and fences old owner',async t=>{
 const {s,music,other}=await station(t);twoSongs(s,music,other);const c=s.createAutomation();finish(c,c.next(at('08:00:00')));const a=c.next(at('08:00:01')),end=at('08:00:02'),p=c.previewFollowing(a.playbackId,end);const b=c.claimOverlap(p,a.playbackId,at('08:00:01.800'),end);assert.equal(b.assetId,other);assert.equal(s.db.openTail().id,a.playbackId);assert.throws(()=>c.finishOverlap(a.playbackId,at('08:00:01.800')),/Premature/);assert.throws(()=>c.finish(b.playbackId,'failed',at('08:00:01.800')),/outgoing/);const recovered=s.createAutomation({recover:true,now:at('08:00:01.900')});assert.equal(s.db.openTail(),null);assert.equal(s.db.openPlayback(),null);assert.equal(s.db.history().filter(x=>x.outcome==='interrupted').length,2);assert.equal(recovered.status().completedSongs,0);assert.throws(()=>c.finishOverlap(a.playbackId,end),/ownership/);recovered.release();
});
test('final song and pending configuration prohibit live overlap',async t=>{
 const {s,music,other}=await station(t,{slots:true});twoSongs(s,music,other);const c=s.createAutomation();finish(c,c.next(at('13:59:57')));const a=c.next(at('13:59:58'));const end=at('13:59:59'),p=c.previewFollowing(a.playbackId,end);assert.equal(p.item.kind,'music');const cfg=s.db.loadStation();s.save({...cfg.config,maxAdsPerBreak:3},cfg.revision);assert.equal(c.claimOverlap(p,a.playbackId,at('13:59:58.800'),end),null);finish(c,a);const last=c.claim(c.preview(end),end);assert.equal(last.finalSong,true);const later=at('14:00:00');const next=c.previewFollowing(last.playbackId,later);assert.equal(next.item.kind,'intro');assert.equal(c.claimOverlap(next,last.playbackId,at('13:59:59.800'),later),null);finish(c,last);assert.equal(c.claim(next,later).playlistId,'q');
});
test('sink failure during mixed audio interrupts both journal entries',async t=>{
 const {s,decoder,music,other}=await station(t);twoSongs(s,music,other);let ms=+at('08:00:00'),fail=false;const clock=new PcmClock({write:async()=>{if(fail)throw Error('broken');}},{monotonic:()=>ms,wait:async n=>{ms+=n;}});const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,clock,now:()=>new Date(ms),musicFade:0.2,onEvent:e=>{if(e.type==='start'&&e.item.assetId===other)fail=true;}});await assert.rejects(live.run({maxItems:3}),/sink failed/);assert.equal(s.db.history().filter(x=>x.outcome==='interrupted').length,2);assert.equal(s.db.openTail(),null);assert.equal(s.db.openPlayback(),null);assert.equal(s.status().plannerOwned,false);
});
test('presenter mix runs in live output without modifying advert or jingle accounting',async t=>{
 const {s,decoder}=await station(t,{ads:true});const {PresenterMixer}=await import('../packages/audio-engine/src/index.mjs');const presenter=new PresenterMixer({attackMs:1});presenter.setMuted(false);
 let ms=+at('08:50:00'),kind='idle',musicPeak=0,speechFrames=0;const voice=Buffer.alloc(3840);for(let i=0;i<voice.length;i+=2)voice.writeInt16LE(7000,i);
 const clock=new PcmClock({write:async b=>{if(kind==='music'){for(let i=0;i<b.length;i+=2)musicPeak=Math.max(musicPeak,Math.abs(b.readInt16LE(i)));}else if(['advert','intro','jingle'].includes(kind)){for(let i=0;i<b.length;i+=2)assert.equal(b.readInt16LE(i),5000);speechFrames+=b.length/4;}presenter.microphone.push(voice);}},{monotonic:()=>ms,wait:async n=>{ms+=n;}});
 const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,clock,now:()=>new Date(ms),presenter,onEvent:e=>{if(e.type==='start'){kind=e.item.kind;presenter.microphone.push(voice);}else if(e.type==='end')kind='idle';}});
 await live.run({maxItems:4});assert.ok(musicPeak>7000);assert.equal(speechFrames,3*48000);assert.equal(s.db.count('ad','2026-11-29'),1);assert.equal(s.db.pendingJingle(),null);assert.equal(s.db.history().length,4);
});

test('failed music is quarantined once, other music continues and repair restores eligibility',async t=>{
 const {s,decoder,music,other}=await station(t);twoSongs(s,music,other);const h=timeHarness(at('08:00:00'));let failures=0;
 const wrapped=async(path,kind,opts)=>{if(path===s.library.pathFor(music)){failures++;throw Error('damaged media');}return decoder(path,kind,opts);};
 const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder:wrapped,...h,retryMs:20});await live.run({maxItems:5});assert.equal(failures,1);assert.equal(s.db.quarantinedAssets()[0].assetId,music);assert.equal(s.db.history().filter(x=>x.assetId===other&&x.outcome==='completed').length,3);s.db.clearQuarantine(music);assert.equal(s.db.quarantinedAssets().length,0);
});
test('quarantined advert never gets billed or selected again; failed mandatory jingle is protected',async t=>{
 const {s,ad,jingle}=await station(t,{ads:true});let c=s.createAutomation();finish(c,c.next(at('08:50:00')));finish(c,c.next(at('08:50:01')));const a=c.next(at('08:50:02'));assert.equal(a.assetId,ad);c.failMedia(a.playbackId,'bad ad',at('08:50:02'));const j=c.next(at('08:50:02'));assert.equal(j.assetId,jingle);c.failMedia(j.playbackId,'bad jingle',at('08:50:02'));assert.ok(c.status().fault);assert.ok(s.db.pendingJingle());assert.equal(s.db.count('ad','2026-11-29'),0);c.release();c=s.createAutomation();s.db.clearQuarantine(jingle);assert.equal(c.status().fault,null);finish(c,c.next(at('08:50:03')));assert.equal(s.db.pendingJingle(),null);finish(c,c.next(at('08:50:04')));assert.equal(c.next(at('08:50:05')).kind,'music');assert.equal(s.db.quarantinedAssets()[0].assetId,ad);
});
test('all quarantined tracks use emergency PCM without fabricating completed playback',async t=>{
 const {s,decoder,music}=await station(t);s.db.quarantineAsset(music,'damaged');const c=s.createAutomation();finish(c,c.next(at('08:00:00')));c.release();let ms=+at('08:00:01'),calls=0;const abort=new AbortController();const clock=new PcmClock({write:async b=>{assert.equal(b.readInt16LE(0),1234);if(++calls===4)abort.abort();}},{monotonic:()=>ms,wait:async n=>{ms+=n;}});const emergency={read:async n=>{const b=Buffer.alloc(n*4);for(let i=0;i<b.length;i+=2)b.writeInt16LE(1234,i);return b;}};
 await new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,clock,now:()=>new Date(ms),emergency,retryMs:20}).run({signal:abort.signal});assert.equal(calls,4);assert.equal(s.db.history().length,1);assert.equal(s.db.openPlayback(),null);
});

test('output restart acquires a fresh owner and resumes owed jingle after interrupted advert',async t=>{
 const {s,decoder}=await station(t,{ads:true});const {superviseOutput}=await import('../packages/audio-engine/src/index.mjs');let ms=+at('08:50:00'),fail=false;const starts=[];
 await superviseOutput(async attempt=>{const clock=new PcmClock({write:async()=>{if(fail)throw Error('speaker disconnected');}},{monotonic:()=>ms,wait:async n=>{ms+=n;}});const live=new LivePlayout({controller:s.createAutomation(),library:s.library,decoder,clock,now:()=>new Date(ms),onEvent:e=>{if(e.type==='start'){starts.push(e.item.kind);if(attempt===0&&e.item.kind==='advert')fail=true;}}});return live.run({maxItems:attempt===0?5:2});},{maxRetries:1,wait:async()=>{fail=false;}});
 assert.deepEqual(starts,['intro','music','advert','jingle','music']);assert.equal(s.db.count('ad','2026-11-29'),0);assert.equal(s.db.pendingJingle(),null);assert.equal(s.status().plannerOwned,false);assert.equal(s.db.quarantinedAssets().length,0);
});
