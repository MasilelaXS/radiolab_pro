import test from 'node:test';
import assert from 'node:assert/strict';
import { fullPlaylistRows } from '../apps/server/presenter-control.mjs';
const activePlaylist={id:'p',tracks:['a','b','c','d'],shuffle:true};
const item=(assetId,kind='music')=>({assetId,kind,playlistId:'p',state:'ready'});
test('all tracks remain visible including played and pending additions',()=>{
 const q=fullPlaylistRows({playlist:{...activePlaylist,tracks:['a','b','c','d','e']},activePlaylist,rotation:{cycle:1,bag:['d','c']},studio:{current:item('b'),next:item('d')},unavailable:new Set(['c']),pending:true});
 assert.deepEqual(q.map(x=>[x.id,x.role]),[['b','playing'],['d','next'],['a','played'],['c','unavailable'],['e','pending']]);
});
test('no 100-track cap on complete membership',()=>{
 const p={id:'p',tracks:Array.from({length:250},(_,i)=>'t'+i),shuffle:false};
 const q=fullPlaylistRows({playlist:p,activePlaylist:p,rotation:{cycle:1,bag:p.tracks.slice(100)},studio:{current:item('t99')}});
 assert.equal(q.length,250);assert.equal(new Set(q.map(x=>x.id)).size,250);
});
