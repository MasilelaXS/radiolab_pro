import test from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { endurance, options } from '../scripts/audio-endurance.mjs';
test('endurance command validates duration and sampling bounds',()=>{assert.deepEqual(options(['--seconds=86400']),{help:false,seconds:86400,reportEvery:10});assert.throws(()=>options(['--seconds=86401']));assert.throws(()=>options(['--seconds=0']));assert.throws(()=>options(['--report-every=0']));});
test('endurance harness isolates files, collects metrics, rejects leftovers and cleans up',async()=>{
 let root,closed=false,id=0;
 const openStation=async({dataDir})=>{root=dataDir;return {library:{importFile:async()=>({asset:{id:String(++id)}})},save(){},createAutomation(){return {};},status(){return {plannerOwned:false};},db:{openPlayback:()=>null,openTail:()=>null},close(){closed=true;}};};
 class MockLive {constructor({sink,onEvent}){this.sink=sink;this.onEvent=onEvent;}async run({signal}){const b=Buffer.alloc(3840,1);this.onEvent({type:'end'});while(!signal.aborted){await this.sink.write(b);await sleep(20);}}}
 const result=await endurance({seconds:1,reportEvery:1},{openStation,LivePlayout:MockLive,report:()=>{}});assert.equal(result.completed,1);assert.equal(result.spoolEntries,0);assert.ok(result.nonzeroSeconds>0);assert.ok(result.diskBytes>0);assert.equal(closed,true);await assert.rejects(stat(root),/ENOENT/);
 class BadLive extends MockLive {async run(){this.onEvent({type:'media-error'});}}
 await assert.rejects(endurance({seconds:1,reportEvery:1},{openStation,LivePlayout:BadLive,report:()=>{}}),/acceptance/);await assert.rejects(stat(root),/ENOENT/);
});
