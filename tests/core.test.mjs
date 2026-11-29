import test from 'node:test';
import assert from 'node:assert/strict';
import { Scheduler, validateSchedule, minute } from '../dist/scheduler/src/index.js';
import { PlaylistRotation, ProgrammePlanner } from '../dist/playlist-engine/src/index.js';
const at = t => new Date(`2026-11-29T${t}:00+02:00`);
const slot = (id, start, end, days = [0]) => ({ id, playlistId: id, start, end, days, kind: 'weekly' });
const playlist = id => ({ id, tracks: ['a','b','c'], shuffle: false, introJingleId: `${id}-intro` });
test('schedule uses local station time and half-open boundaries', () => {
  const s = new Scheduler([slot('a','08:00','14:00'),slot('b','14:00','18:00')]);
  assert.equal(s.resolve(at('13:59')).playlistId,'a');
  assert.equal(s.resolve(at('14:00')).playlistId,'b');
  assert.equal(s.resolve(at('18:00')),null);
});
test('Saturday overnight slot remains active on Sunday', () => {
  const s = new Scheduler([slot('night','22:00','06:00',[6])]);
  assert.equal(s.resolve(at('02:00')).date,'2026-11-28');
  assert.equal(s.resolve(at('06:00')),null);
});
test('date overrides weekly only in its own interval', () => {
  const s = new Scheduler([slot('a','08:00','14:00'),{id:'x',playlistId:'x',start:'10:00',end:'11:00',kind:'date',date:'2026-11-29'}]);
  assert.equal(s.resolve(at('09:00')).playlistId,'a');
  assert.equal(s.resolve(at('10:00')).playlistId,'x');
  assert.equal(s.resolve(at('11:00')).playlistId,'a');
});
test('reject overlap across week wrap and bad dates/times', () => {
  assert.throws(()=>validateSchedule([slot('a','22:00','06:00',[6]),slot('b','05:00','07:00')]));
  assert.throws(()=>minute('24:00'));
  assert.throws(()=>validateSchedule([{id:'x',playlistId:'x',start:'00:00',end:'00:00',kind:'date',date:'2026-02-30'}]));
});
test('13:55 eight-minute track predicts handover, intro plays at boundary callback', () => {
  const s = new Scheduler([slot('a','08:00','14:00'),slot('b','14:00','18:00')]);
  const p = new ProgrammePlanner([playlist('a'),playlist('b')]);
  const a = s.resolve(at('13:55'));
  assert.equal(p.next(a).assetId,'a-intro');
  assert.equal(p.next(a).kind,'music');
  assert.equal(s.willHandover(at('13:55'),480,a.key),true);
  assert.equal(s.willHandover(at('13:55'),240,a.key),false);
  assert.equal(p.next(s.resolve(at('14:03'))).assetId,'b-intro');
  assert.equal(p.next(s.resolve(at('14:07'))).kind,'music');
});
test('sequential exhaustion activates shuffle without changing setting or immediate repeat', () => {
  const p = playlist('a'); const r = new PlaylistRotation(p,()=>0);
  assert.deepEqual([r.next(),r.next(),r.next()],['a','b','c']);
  assert.equal(r.effectiveShuffle,false);
  const next = [r.next(),r.next(),r.next()];
  assert.equal(r.effectiveShuffle,true); assert.equal(p.shuffle,false);
  assert.notEqual(next[0],'c'); assert.deepEqual([...next].sort(),['a','b','c']);
});
test('gaps continue current playlist; next occurrence reintroduces it', () => {
  const p = new ProgrammePlanner([playlist('a')],()=>0);
  assert.equal(p.next(null),null);
  const a = {slotId:'a',playlistId:'a',date:'2026-11-29',key:'a@2026-11-29'};
  assert.equal(p.next(a).kind,'intro'); assert.equal(p.next(null).assetId,'a');
  assert.equal(p.next(null).assetId,'b');
  assert.equal(p.next({...a,key:'a@2026-12-06',date:'2026-12-06'}).kind,'intro');
});
test('cold start fallback and one-track rotation', () => {
  const p = new ProgrammePlanner([{...playlist('a'),tracks:['one']}]);
  assert.equal(p.next(null,'a').kind,'intro');
  assert.equal(p.next(null).assetId,'one'); assert.equal(p.next(null).assetId,'one');
});
