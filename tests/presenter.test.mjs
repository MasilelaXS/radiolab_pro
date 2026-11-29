import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { MicrophoneBuffer, BlockLimiter, PresenterMixer, parseDirectShowDevices, microphoneArgs, startMicrophone } from '../packages/audio-engine/src/index.mjs';
function pcm(frames,value){const b=Buffer.alloc(frames*4);for(let i=0;i<b.length;i+=2)b.writeInt16LE(value,i);return b;}
function max(b){let peak=0;for(let i=0;i<b.length;i+=2)peak=Math.max(peak,Math.abs(b.readInt16LE(i)));return peak;}
test('microphone ring stays bounded, preserves frame alignment, and drops stale frames',()=>{
 const b=new MicrophoneBuffer({capacityMs:20});assert.equal(b.muted,true);b.push(pcm(100,99));assert.equal(b.availableFrames,0);b.setMuted(false);
 const input=Buffer.concat([pcm(960,123),pcm(960,456)]);b.push(input.subarray(0,5));b.push(input.subarray(5));assert.equal(b.availableFrames,960);assert.equal(b.droppedFrames,960);assert.deepEqual(b.read(960),pcm(960,456));assert.deepEqual(b.read(10),pcm(10,0));
 b.push(pcm(20,777));b.setMuted(true);b.setMuted(false);assert.equal(b.availableFrames,0);
});
test('block limiter anticipates a peak, preserves stereo relation and releases without clipping',()=>{
 const l=new BlockLimiter({lookaheadMs:5,releaseMs:100});const samples=new Float32Array(1920).fill(10000);samples[800]=60000;samples[801]=30000;const out=l.process(samples);
 assert.equal(out.length,3840);assert.equal(out.readInt16LE(0),10000);assert.ok(out.readInt16LE(200*4)<6000);assert.ok(max(out)<=29203);assert.ok(Math.abs(out.readInt16LE(400*4)-2*out.readInt16LE(400*4+2))<=2);
 const gain=l.gain;for(let i=0;i<40;i++)l.process(new Float32Array(1920).fill(1000));assert.ok(l.gain>gain&&l.gain>0.99);assert.throws(()=>l.process(new Float32Array([NaN,1])));
});
test('voice ducks music with attack and release; mic gain and mute work',()=>{
 const m=new PresenterMixer({attackMs:10,releaseMs:100,duckDb:-12});m.setMuted(false);const music=pcm(960,8000);let out;
 for(let i=0;i<15;i++){m.microphone.push(pcm(960,3000));out=m.process(music,'music');}
 assert.ok(m.duckGain<0.26);assert.ok(out.readInt16LE(3836)>4900&&out.readInt16LE(3836)<5200);m.setMicGain(6);m.microphone.push(pcm(960,3000));out=m.process(music,'music');assert.ok(out.readInt16LE(3836)>7900);m.setMuted(true);for(let i=0;i<40;i++)out=m.process(music,'music');assert.ok(m.duckGain>0.99);assert.ok(out.readInt16LE(3836)>7900);assert.throws(()=>m.setMicGain(19));
});
test('speech assets are protected from microphone and ducking, queued voice discarded',()=>{
 const m=new PresenterMixer({attackMs:1});m.setMuted(false);m.microphone.push(pcm(960,6000));m.process(pcm(960,5000),'music');for(const kind of ['advert','jingle','intro','idle']){m.microphone.push(pcm(960,12000));const original=pcm(960,4321);assert.deepEqual(m.process(original,kind),original);assert.equal(m.microphone.availableFrames,0);}assert.equal(m.duckGain,1);
});
test('DirectShow device parsing and platform arguments exclude video and preserve device names',()=>{
 const log='[dshow @ 1] "Camera" (video)\n[dshow @ 1] "USB Mic (Realtek)" (audio)\n[dshow @ 1] Alternative name "@device_cm_123"\n[dshow @ 1] DirectShow audio devices\n[dshow @ 1]  "Line In"\n[dshow @ 1]  "Line In"\n';assert.deepEqual(parseDirectShowDevices(log),['USB Mic (Realtek)','Line In']);assert.ok(microphoneArgs('USB Mic (Realtek)','win32').includes('audio=USB Mic (Realtek)'));assert.ok(microphoneArgs('default','linux').includes('pulse'));assert.throws(()=>microphoneArgs('bad\nname','win32'));assert.throws(()=>microphoneArgs('default','darwin'));
});
test('microphone failure mutes and clears buffered speech without throwing into playout',async()=>{
 const b=new MicrophoneBuffer();b.setMuted(false);const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{child.emit('close',0);};const errors=[];const c=startMicrophone(b,'default',{platform:'linux',spawnProcess:()=>child,onError:e=>errors.push(e)});child.stdout.write(pcm(100,100));assert.equal(b.availableFrames,100);child.emit('error',Error('device disconnected'));assert.equal(c.failed,true);assert.equal(b.muted,true);assert.equal(b.availableFrames,0);assert.equal(errors.length,1);await c.close();assert.equal(errors.length,1);
});
