import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectSilence } from '../packages/audio-engine/src/pcm.mjs';
import { musicTrimRange } from '../packages/audio-engine/src/silence-trim.mjs';
test('actual stereo PCM: removes only edge silence, preserves internal quiet section and generates trimmed waveform',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'radio-trim-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const frames=48000,buf=Buffer.alloc(frames*4);
 for(let i=9600;i<33600;i++)if(i<18000||i>=22000){buf.writeInt16LE(6000,i*4);buf.writeInt16LE(-4000,i*4+2);}
 const path=join(dir,'audio.pcm');await writeFile(path,buf);const item={kind:'music',path,frames};
 const a=await inspectSilence(item,{thresholdDb:-55,waveformBins:12});
 assert.equal(a.leadingFrames,9600);assert.equal(a.trailingFrames,14400);
 const range=musicTrimRange('music',frames,a);assert.deepEqual(range,{startFrame:9600,frames:24000,trimmedFrames:24000});
 const playable=await inspectSilence(item,{thresholdDb:-55,startFrame:range.startFrame,frameCount:range.frames,waveformBins:12});
 assert.equal(playable.leadingFrames,0);assert.equal(playable.trailingFrames,0);assert.ok(playable.waveform.includes(0));assert.ok(playable.waveform[0]>0&&playable.waveform.at(-1)>0);
 for(const kind of ['advert','intro','jingle'])assert.deepEqual(musicTrimRange(kind,frames,a),{startFrame:0,frames,trimmedFrames:0});
 assert.equal(musicTrimRange('music',frames,{silent:false,leadingFrames:4799,trailingFrames:4799}).trimmedFrames,0);
 assert.equal(musicTrimRange('music',frames,{silent:true}).trimmedFrames,0);
});
