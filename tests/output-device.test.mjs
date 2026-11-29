import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listOutputDevices, openOutputDevice, outputDeviceId } from '../packages/audio-engine/src/output-device.mjs';
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'radio-device-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'sounddevice.py'),`import os
import time
def query_devices(): return [{'name':'Microphone','hostapi':0,'max_output_channels':0},{'name':'USB Speakers','hostapi':0,'max_output_channels':2}]
def query_hostapis(): return [{'name':'Mock API'}]
def check_output_settings(**kw):
    assert kw == dict(device=1, channels=2, dtype='int16', samplerate=48000)
class RawOutputStream:
    def __init__(self, **kw): pass
    def __enter__(self):
        if os.environ.get('FAIL_DEVICE'): raise RuntimeError('Disconnected')
        return self
    def __exit__(self,*args): pass
    def write(self,block):
        with open(os.environ['CAPTURE_PATH'],'ab') as f: f.write(block)
        return False
`);
  return {env:{...process.env,PYTHONPATH:dir,PYTHONDONTWRITEBYTECODE:'1',CAPTURE_PATH:join(dir,'pcm.bin')},stderr:'ignore'};
}
test('device ID validation rejects malformed values',()=>{assert.equal(outputDeviceId('0'),0);assert.equal(outputDeviceId('123'),123);for(const bad of ['-1','1.5','1e3',' 1','', '9007199254740992'])assert.throws(()=>outputDeviceId(bad));});
test('real Python worker enumerates stereo outputs using simulated PortAudio',async t=>{const options=await fixture(t);assert.deepEqual(await listOutputDevices(options),[{id:1,name:'USB Speakers',hostApi:'Mock API',channels:2}]);});
test('selected device receives exact PCM; unavailable device fails before readiness',async t=>{const options=await fixture(t);const output=await openOutputDevice(1,options);try{const block=Buffer.alloc(3840,91);await new Promise((resolve,reject)=>output.stream.write(block,e=>e?reject(e):resolve()));let result;for(let i=0;i<100;i++){try{result=await readFile(options.env.CAPTURE_PATH);if(result.length===block.length)break;}catch{}await new Promise(r=>setTimeout(r,10));}assert.deepEqual(result,block);}finally{await output.close();}await assert.rejects(openOutputDevice(0,options),e=>e.code==='RADIOLAB_SINK');await assert.rejects(openOutputDevice(1,{...options,env:{...options.env,FAIL_DEVICE:'1'}}),e=>e.code==='RADIOLAB_SINK');});
