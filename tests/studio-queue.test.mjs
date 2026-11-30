import test from 'node:test';
import assert from 'node:assert/strict';
import { projectMusicQueue } from '../apps/server/presenter-control.mjs';
const playlist={id:'p',tracks:['a','b','c','d'],shuffle:true};
const item=(assetId,kind='music',playlistId='p')=>({assetId,kind,playlistId,state:'ready'});
test('queue follows committed shuffle bag, not configured track order',()=>{
 const q=projectMusicQueue({playlist,rotation:{cycle:1,bag:['d','a','c']},studio:{current:item('b'),next:item('d')},unavailable:new Set(['a'])});
 assert.deepEqual(q.rows.map(x=>[x.id,x.role]),[['b','playing'],['d','next'],['c','queued']]);
});
test('crossfade keeps outgoing before incoming, then remaining bag',()=>{
 const q=projectMusicQueue({playlist,rotation:{cycle:2,bag:['c','a']},studio:{outgoing:item('b'),current:item('d'),next:item('c')}});
 assert.deepEqual(q.rows.map(x=>x.id),['b','d','c','a']);
});
test('uncommitted shuffled rotation is not fabricated; prepared jingle precedes remaining songs',()=>{
 assert.deepEqual(projectMusicQueue({playlist,rotation:{cycle:0,bag:[]},studio:{current:item('intro','intro'),next:item('c')}}).rows.map(x=>x.id),['intro','c']);
 assert.deepEqual(projectMusicQueue({playlist,rotation:{cycle:1,bag:['c','a']},studio:{current:item('b'),next:item('j','jingle')}}).rows.map(x=>x.id),['b','j','c','a']);
});
test('handover and pending revisions do not advertise stale rotation',()=>{
 for(const input of [{pending:true,next:item('c')},{next:item('intro','intro','other')}])assert.equal(projectMusicQueue({playlist,rotation:{cycle:1,bag:['c','a']},studio:{current:item('b'),next:input.next},pending:input.pending}).rows.length,2);
});

test('the capped preview is explicitly truncated and failed preparation is not queued',()=>{
 const q=projectMusicQueue({playlist,rotation:{cycle:1,bag:['c','a','d']},studio:{current:item('b'),next:{...item('c'),state:'failed'}},limit:2});
 assert.deepEqual(q.rows.map(x=>[x.id,x.role]),[['b','playing'],['c','queued']]);
 assert.equal(q.truncated,true);
});
