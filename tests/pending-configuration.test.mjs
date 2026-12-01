import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStation } from '../apps/server/station.mjs';
import { playlistView, mutatePlaylist } from '../apps/server/playlists.mjs';
import { scheduleView, mutateSchedule } from '../apps/server/schedule.mjs';
import { presenterActions } from '../apps/server/presenter-control.mjs';
const timezone='Africa/Johannesburg';
const at=new Date('2026-11-30T10:00:00Z');
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'radio-config-')),options={dataDir:dir,timezone};
 const station=await openStation(options);t.after(async()=>{station.close();await rm(dir,{recursive:true,force:true});});
 const asset=(kind,n)=>station.db.addAsset({kind,sha256:n.toString(16).padStart(64,'0'),filename:kind+'-'+n.toString(16).padStart(64,'0')+'.wav',title:kind+n,artist:'',durationSeconds:4,bytes:100}).id;
 const a=asset('music',1),b=asset('music',2),c=asset('music',3),intro=asset('jingle',4);
 const p={id:'Test',tracks:[a,b],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}};
 mutatePlaylist(station,'playlist-save',{revision:0,create:true,fallback:true,playlist:p},timezone);
 return {station,options,a,b,c,p};
}
const url=new URL('http://localhost/api/v1/playlists?id=Test');
const edit=(s,p,revision,editToken=null)=>mutatePlaylist(s,'playlist-save',{revision,editToken,create:false,fallback:true,playlist:p},timezone);
test('playlist editor, scheduler, studio and actual playout share the same revision while playing',async t=>{
 const {station:s,options,a,b,c,p}=await fixture(t);
 const worker=await openStation(options);
 try{
 const controller=worker.createAutomation({now:at});
 const intro=controller.next(at),now=new Date(+at+4000);controller.finish(intro.playbackId,'completed',now);
 const song=controller.next(now);assert.equal(song.assetId,a);
 const old=controller.previewFollowing(song.playbackId,new Date(+now+4000));assert.equal(old.item.assetId,b);
 const schedule=mutateSchedule(s,'schedule-save',{revision:1,slot:{playlistId:'Test',kind:'weekly',days:[1],start:'00:00',end:'00:00'}});
 assert.equal(schedule.pending,false);assert.equal(scheduleView(s,timezone).revision,2);
 // Remove the playing and upcoming tracks, add a new track; current audio remains valid.
 assert.deepEqual(edit(s,{...p,tracks:[c]},2),{pending:false,revision:3});
 assert.equal(s.db.loadPending(),null);assert.deepEqual(worker.db.loadStation().config.playlists[0].tracks,[c]);
 assert.deepEqual(playlistView(s,url,timezone).playlist.tracks.map(x=>x.id),[c]);assert.equal(scheduleView(s,timezone).slots.length,1);
 assert.equal(controller.status().outstanding.assetId,a);assert.equal(worker.db.openPlayback().id,song.playbackId);
 const live={current:song,studioStatus:()=>({current:song,next:{...old.item,state:'ready'}})};
 const status=presenterActions({live,controller,station:worker,presenter:{muted:true,micGainDb:0}}).status();
 assert.equal(status.configurationRevision,3);assert.deepEqual(status.playQueue.map(x=>x.id),[c]);assert.equal(status.current.playbackId,song.playbackId);
 assert.throws(()=>edit(s,p,2),e=>e.status===409);
 const end=new Date(+now+4000);controller.finish(song.playbackId,'completed',end);
 assert.equal(controller.claim(old,end),null);
 let next=controller.next(end);if(next.kind==='intro'){const after=new Date(+end+4000);controller.finish(next.playbackId,'completed',after);next=controller.next(after);}
 assert.equal(next.assetId,c);controller.interrupt(next.playbackId,new Date(next.startedAt));controller.release();
 }finally{worker.close();}
});
test('stopped station applies edits immediately after a persisted controller has released ownership',async t=>{
 const {station:s,a,c,p}=await fixture(t);const controller=s.createAutomation({now:at});controller.release();
 assert.deepEqual(edit(s,{...p,tracks:[a,c]},1),{pending:false,revision:2});assert.equal(s.db.loadPending(),null);
 assert.equal(s.db.loadAutomation().owner,'');assert.equal(s.db.loadAutomation().revision,2);
 assert.deepEqual(s.db.loadStation().config.playlists[0].tracks,[a,c]);
});
test('existing pending edits are promoted on startup without discarding them',async t=>{
 const {station:s,options,a,c,p}=await fixture(t);const controller=s.createAutomation({now:at});controller.release();
 const config=s.db.loadStation().config;s.db.stageStation({...config,playlists:[{...p,tracks:[a,c]}]},1,()=>{});
 assert.ok(s.db.loadPending());const upgraded=await openStation(options);try{
 assert.equal(upgraded.db.loadPending(),null);assert.deepEqual(upgraded.db.loadStation().config.playlists[0].tracks,[a,c]);assert.equal(upgraded.db.loadAutomation().revision,2);
 }finally{upgraded.close();}
});

test('live addition and reorder update unplayed rotation without replaying consumed songs',async t=>{
 const {station:s,a,b,c,p}=await fixture(t);
 const controller=s.createAutomation({now:at});
 const intro=controller.next(at),now=new Date(+at+4000);controller.finish(intro.playbackId,'completed',now);
 const song=controller.next(now);assert.equal(song.assetId,a);
 assert.deepEqual(edit(s,{...p,tracks:[a,c,b]},1),{pending:false,revision:2});
 assert.deepEqual(controller.status().rotation.bag,[c,b]);assert.equal(controller.status().outstanding.assetId,a);
 const end=new Date(+now+4000);controller.finish(song.playbackId,'completed',end);
 const next=controller.next(end);assert.equal(next.assetId,c);
 controller.finish(next.playbackId,'completed',new Date(+end+4000));
 const last=controller.next(new Date(+end+4000));assert.equal(last.assetId,b);
 controller.interrupt(last.playbackId,new Date(last.startedAt));controller.release();
});
