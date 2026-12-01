import test from 'node:test';
import assert from 'node:assert/strict';
import { fullPlaylistRows } from '../apps/server/presenter-control.mjs';
const activePlaylist={id:'p',tracks:['a','b','c','d'],shuffle:true};
const item=(assetId,kind='music')=>({assetId,kind,playlistId:'p',state:'ready'});
test('all tracks remain visible including played and pending additions',()=>{
 const q=fullPlaylistRows({playlist:{...activePlaylist,tracks:['a','b','c','d','e']},activePlaylist,rotation:{cycle:1,last:'b',bag:['d','c'],order:['a','b','d','c']},studio:{current:item('b'),next:item('d')},unavailable:new Set(['c']),pending:true});
 assert.deepEqual(q.map(x=>[x.id,x.role]),[['a','played'],['b','playing'],['d','next'],['c','unavailable'],['e','pending']]);
});
test('no 100-track cap on complete membership',()=>{
 const p={id:'p',tracks:Array.from({length:250},(_,i)=>'t'+i),shuffle:false};
 const q=fullPlaylistRows({playlist:p,activePlaylist:p,rotation:{cycle:1,bag:p.tracks.slice(100)},studio:{current:item('t99')}});
 assert.equal(q.length,250);assert.equal(new Set(q.map(x=>x.id)).size,250);
});

test('the next song advances without changing the stable rotation order',()=>{
 const rotation={cycle:1,order:['d','a','c','b'],bag:['a','c','b'],last:'d'};
 const first=fullPlaylistRows({playlist:activePlaylist,activePlaylist,rotation,studio:{current:item('d'),next:item('a')}});
 const second=fullPlaylistRows({playlist:activePlaylist,activePlaylist,rotation:{...rotation,bag:['c','b'],last:'a'},studio:{current:item('a'),next:item('c')}});
 assert.deepEqual(first.map(x=>x.id),['d','a','c','b']);assert.deepEqual(second.map(x=>x.id),first.map(x=>x.id));
 assert.deepEqual(second.map(x=>x.role),['played','playing','next','queued']);
});
