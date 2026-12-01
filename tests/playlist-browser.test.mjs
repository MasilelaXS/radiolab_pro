import test from 'node:test';
import assert from 'node:assert/strict';
import { browseAvailable, appendUnique } from '../apps/web/playlists.mjs';
const media=Array.from({length:230},(_,i)=>({id:String(i),title:'Song '+i}));
const readPage=async({offset,limit,search})=>{const matching=media.filter(a=>a.title.includes(search));return {items:matching.slice(offset,offset+limit),hasMore:offset+limit<matching.length};};
test('catalogue skips existing songs before pagination, including completely excluded pages',async()=>{
 const excluded=new Set(media.slice(0,125).map(a=>a.id));
 const first=await browseAvailable(readPage,{excluded,limit:30});
 assert.deepEqual(first.items.map(a=>a.id),media.slice(125,155).map(a=>a.id));assert.equal(first.hasMore,true);
 const second=await browseAvailable(readPage,{excluded,offset:30,limit:30});
 assert.deepEqual(second.items.map(a=>a.id),media.slice(155,185).map(a=>a.id));
 const end=await browseAvailable(readPage,{excluded,offset:90,limit:30});assert.equal(end.items.length,15);assert.equal(end.hasMore,false);
});
test('removed items reappear; already added items and invalid media cannot be appended twice',async()=>{
 const selected=appendUnique([media[0]],[media[0],media[1],media[1],{...media[2],quarantined:true}]);assert.deepEqual(selected.map(a=>a.id),['0','1']);
 assert.deepEqual(appendUnique(selected,[media[3]],2),selected);
 const result=await browseAvailable(readPage,{search:'Song 0',excluded:new Set(['0'])});assert.equal(result.items.length,0);
 const restored=await browseAvailable(readPage,{search:'Song 0',excluded:new Set()});assert.equal(restored.items[0].id,'0');
});
test('unavailable entries never appear and duplicate catalogue rows are ignored',async()=>{
 const r=await browseAvailable(async()=>({items:[media[0],media[0],{...media[1],archived:true},{...media[2],quarantined:true},media[3]],hasMore:false}));
 assert.deepEqual(r.items.map(a=>a.id),['0','3']);
});
