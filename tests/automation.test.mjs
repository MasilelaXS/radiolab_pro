import test from 'node:test';
import assert from 'node:assert/strict';
import { AutomationEngine, StationClock, MemoryAdLedger, AdPlanner } from '../dist/automation-engine/src/index.js';
const at=(time,date='2026-11-29')=>new Date(`${date}T${time}+02:00`);
const asset=(id,kind,durationSeconds)=>({id,kind,durationSeconds});
const playlist=id=>({id,tracks:['s1','s2'],shuffle:false,introJingleId:'intro',jingles:{generalEvery:0,specialEvery:0,specialIds:['special']}});
const slot=(id,start,end)=>({id,playlistId:id,kind:'weekly',days:[0],start,end});
const campaign=(id,extra={})=>({id,assetId:'ad',validFrom:'2026-11-29',validUntil:'2026-11-30',dailyTarget:1,windows:[{start:'08:00',end:'09:00'}],...extra});
const config=(extra={})=>({timezone:'Africa/Johannesburg',assets:[asset('s1','music',480),asset('s2','music',240),asset('intro','jingle',10),asset('general','jingle',5),asset('special','jingle',6),asset('ad','advert',30)],playlists:[playlist('a'),playlist('b')],slots:[slot('a','08:00','14:00'),slot('b','14:00','18:00')],generalJingles:['general'],campaigns:[],maxAdsPerBreak:2,...extra});
const clock=new StationClock();
function setup(cfg=config(),initial=[]){const ledger=new MemoryAdLedger(clock,initial);return {ledger,engine:new AutomationEngine(cfg,ledger,()=>0)};}
function complete(engine,item){const time=new Date(Date.parse(item.startedAt)+item.durationSeconds*1000);engine.finish(item.token,'completed',time);return time;}
function play(engine,now){const item=engine.next(now);return {item,end:complete(engine,item)};}
test('engine honours natural song completion and intro at programme handover',()=>{
 const {engine}=setup();const intro=play(engine,at('13:54:50'));assert.equal(intro.item.kind,'intro');const song=engine.next(intro.end);assert.equal(song.finalSong,true);assert.equal(engine.next(at('14:00:00')).token,song.token);const end=complete(engine,song);assert.equal(end.toISOString(),at('14:03:00').toISOString());const next=play(engine,end);assert.equal(next.item.playlistId,'b');assert.equal(next.item.kind,'intro');assert.equal(engine.next(next.end).kind,'music');
});
test('rotation continues during schedule gap and does not reintroduce programme',()=>{
 const {engine}=setup(config({slots:[slot('a','08:00','08:01')]}));let now=play(engine,at('08:00:00')).end;const first=play(engine,now);now=first.end;const second=play(engine,now);assert.equal(second.item.assetId,'s2');const third=engine.next(second.end);assert.equal(third.kind,'music');assert.equal(third.playlistId,'a');assert.notEqual(third.assetId,second.item.assetId);
});
test('two different campaigns in a break, each followed by a jingle and counted once',()=>{
 const {engine,ledger}=setup(config({campaigns:[campaign('a'),campaign('b')]}));let now=play(engine,at('08:43:00')).end;now=play(engine,now).end;const kinds=[];for(let i=0;i<4;i++){const r=play(engine,now);kinds.push(r.item.kind);now=r.end;}assert.deepEqual(kinds,['advert','jingle','advert','jingle']);assert.equal(engine.next(now).kind,'music');assert.equal(ledger.snapshot().length,2);assert.deepEqual(engine.adReport('2026-11-29').map(r=>r.remaining),[0,0]);
});
test('campaign pacing, validity, overnight windows, full duration fit, and daily cap',()=>{
 const ledger=new MemoryAdLedger(clock);const c=campaign('a',{windows:[{start:'22:00',end:'06:00'}]});const p=new AdPlanner([c],clock,ledger);assert.equal(p.eligible(c,at('02:00:00'),30),true);assert.equal(p.eligible(c,at('12:00:00'),30),false);assert.equal(p.eligible(c,at('05:59:50'),30),false);assert.equal(p.eligible(c,at('23:59:50','2026-11-30'),30),false);assert.equal(p.eligible(c,at('02:00:00','2026-12-01'),30),false);assert.equal(p.due(at('00:00:00'),()=>30,new Set()),undefined);assert.equal(p.due(at('23:00:00'),()=>30,new Set()).id,'a');ledger.record({campaignId:'a',startedAt:at('23:00:00').toISOString(),completedAt:at('23:00:30').toISOString()});assert.equal(p.eligible(c,at('23:30:00'),30),false);assert.equal(p.eligible(c,at('01:00:00','2026-11-30'),30),true);
});
test('ledger snapshot restored after restart preserves completed ad counts',()=>{
 const cfg=config({campaigns:[campaign('a')]});const {engine,ledger}=setup(cfg);let now=play(engine,at('08:43:00')).end;now=play(engine,now).end;const ad=play(engine,now);assert.equal(ad.item.kind,'advert');const restored=setup(cfg,ledger.snapshot()).engine;assert.equal(restored.adReport('2026-11-29')[0].remaining,0);now=play(restored,ad.end).end;now=play(restored,now).end;assert.notEqual(restored.next(now).kind,'advert');
});
test('invalid, skipped or failed adverts cannot earn completed plays',()=>{
 const {engine,ledger}=setup(config({campaigns:[campaign('a')]}));let now=play(engine,at('08:43:00')).end;now=play(engine,now).end;const ad=engine.next(now);assert.throws(()=>engine.finish(ad.token,'skipped',now));assert.throws(()=>engine.finish(ad.token,'completed',now));assert.throws(()=>engine.finish(ad.token+1,'failed',now));engine.finish(ad.token,'failed',now);assert.equal(ledger.snapshot().length,0);assert.equal(engine.next(now).kind,'jingle');
});
test('programme handover preempts new commercial break',()=>{
 const {engine}=setup(config({campaigns:[campaign('a',{windows:[{start:'13:00',end:'15:00'}]})]}));let now=play(engine,at('13:51:30')).end;now=play(engine,now).end;assert.equal(now.toISOString(),at('13:59:40').toISOString());assert.equal(engine.next(now).kind,'music');
});
test('configured general and special jingle cadence and manual insertion at safe boundary',()=>{
 const a=playlist('a');a.jingles={generalEvery:2,specialEvery:1,specialIds:['special']};const {engine}=setup(config({playlists:[a,playlist('b')]}));let now=play(engine,at('08:00:00')).end;const song=engine.next(now);engine.requestJingle('general');assert.equal(engine.next(now).token,song.token);now=complete(engine,song);const special=play(engine,now);assert.equal(special.item.assetId,'special');const manual=play(engine,special.end);assert.equal(manual.item.assetId,'general');assert.equal(engine.next(manual.end).kind,'music');
});
test('invalid configuration rejects missing jingle and incompatible references',()=>{
 assert.throws(()=>setup(config({campaigns:[campaign('a')],generalJingles:[],playlists:[{...playlist('a'),jingles:{generalEvery:0,specialEvery:0,specialIds:[]}},playlist('b')]})));
 assert.throws(()=>setup(config({campaigns:[campaign('a',{assetId:'s1'})]})));
 assert.throws(()=>setup(config({campaigns:[campaign('a',{validUntil:'2026-02-30'})]})));
});
test('manual song skip cannot interrupt ad or trigger a commercial break',()=>{
 const {engine}=setup(config({campaigns:[campaign('a')]}));const now=play(engine,at('08:45:00')).end;const song=engine.next(now);engine.finish(song.token,'skipped',now);assert.equal(engine.next(now).kind,'music');
});
test('both jingle categories are honoured when their cadences coincide',()=>{
 const a=playlist('a');a.jingles={generalEvery:1,specialEvery:1,specialIds:['special']};const {engine}=setup(config({playlists:[a,playlist('b')]}));let now=play(engine,at('08:00:00')).end;now=play(engine,now).end;const special=play(engine,now);assert.equal(special.item.assetId,'special');const general=play(engine,special.end);assert.equal(general.item.assetId,'general');assert.equal(engine.next(general.end).kind,'music');
});
test('failed mandatory intro blocks rather than spins or plays music without intro',()=>{
 const {engine}=setup();const now=at('08:00:00');const intro=engine.next(now);engine.finish(intro.token,'failed',now);assert.ok(engine.blockedReason);assert.throws(()=>engine.next(now));engine.clearFault();assert.equal(engine.next(now).kind,'intro');
});
test('late ad completion still owes a jingle before programme switch',()=>{
 const {engine}=setup(config({campaigns:[campaign('a',{windows:[{start:'08:00',end:'15:00'}]})]}));let now=play(engine,at('13:50:00')).end;now=play(engine,now).end;const ad=engine.next(now);assert.equal(ad.kind,'advert');const late=at('14:00:00');engine.finish(ad.token,'completed',late);const jingle=play(engine,late);assert.equal(jingle.item.kind,'jingle');assert.equal(engine.next(jingle.end).kind,'intro');
});
