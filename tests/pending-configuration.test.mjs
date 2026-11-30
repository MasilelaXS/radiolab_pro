import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStation } from '../apps/server/station.mjs';
import { playlistView, mutatePlaylist } from '../apps/server/playlists.mjs';
import { scheduleView, mutateSchedule } from '../apps/server/schedule.mjs';
test('pending schedule and playlist edits compose without stale writes and preserve active state until boundary',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-config-')),timezone='Africa/Johannesburg';
 const station=await openStation({dataDir:dir,timezone});t.after(async()=>{station.close();await rm(dir,{recursive:true,force:true});});
 const asset=(kind,n)=>station.db.addAsset({kind,sha256:n.toString(16).padStart(64,'0'),filename:kind+'-'+n.toString(16).padStart(64,'0')+'.wav',title:kind+n,artist:'',durationSeconds:4,bytes:100}).id;
 const a=asset('music',1),b=asset('music',2),intro=asset('jingle',3);
 const p={id:'Test',tracks:[a],shuffle:false,introJingleId:intro,jingles:{generalEvery:0,specialEvery:0,specialIds:[]}};
 mutatePlaylist(station,'playlist-save',{revision:0,create:true,fallback:true,playlist:p},timezone);
 const controller=station.createAutomation({now:new Date('2026-11-30T10:00:00Z')});
 try{
  const scheduled=mutateSchedule(station,'schedule-save',{revision:1,slot:{playlistId:'Test',kind:'weekly',days:[1],start:'00:00',end:'00:00'}});
  assert.ok(scheduled.pending);const first=scheduleView(station,timezone);assert.equal(first.slots.length,1);assert.ok(first.editToken);
  const view=playlistView(station,new URL('http://localhost/api/v1/playlists?id=Test'),timezone);assert.equal(view.editToken,first.editToken);
  mutatePlaylist(station,'playlist-save',{revision:1,editToken:view.editToken,create:false,fallback:true,playlist:{...p,tracks:[a,b]}},timezone);
  const second=playlistView(station,new URL('http://localhost/api/v1/playlists?id=Test'),timezone);
  assert.equal(second.playlist.tracks.length,2);assert.notEqual(second.editToken,first.editToken);assert.equal(scheduleView(station,timezone).slots.length,1);assert.equal(station.db.loadStation().config.playlists[0].tracks.length,1);
  assert.throws(()=>mutatePlaylist(station,'playlist-save',{revision:1,editToken:first.editToken,create:false,fallback:true,playlist:p},timezone),e=>e.status===409);
  const item=controller.next(new Date('2026-11-30T10:00:00Z'));assert.equal(item.kind,'intro');assert.equal(station.db.loadPending(),null);assert.deepEqual(station.db.loadStation().config.playlists[0].tracks,[a,b]);controller.interrupt(item.playbackId,new Date('2026-11-30T10:00:01Z'));
 }finally{controller.release();}
});
