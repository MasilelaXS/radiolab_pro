import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
export function parseDirectShowDevices(log){
  const devices=new Set();let audioSection=false;
  for(const line of log.split(/\r?\n/)){
    if(/DirectShow audio devices/i.test(line))audioSection=true;
    if(/DirectShow video devices/i.test(line))audioSection=false;
    const match=line.match(/\]\s*"([^"]+)"\s*(?:\((audio|video)\))?\s*$/i);
    if(match&&(match[2]?.toLowerCase()==='audio'||!match[2]&&audioSection)&&!line.includes('Alternative name'))devices.add(match[1]);
  }
  return [...devices];
}
export async function listMicrophones({ffmpeg='ffmpeg',platform=process.platform}={}){
  if(platform!=='win32')throw Error('Device discovery requires Windows DirectShow; on Linux specify a PulseAudio source or default');
  let log;
  try{const r=await exec(ffmpeg,['-hide_banner','-list_devices','true','-f','dshow','-i','dummy'],{timeout:10000,maxBuffer:1024*1024,windowsHide:true});log=r.stderr;}
  catch(error){if(typeof error.code!=='number'||error.killed)throw error;log=error.stderr??'';}
  if(!/DirectShow|\[dshow @/i.test(log))throw Error('FFmpeg DirectShow device discovery unavailable');
  return parseDirectShowDevices(log);
}
export function microphoneArgs(device,platform=process.platform){
  if(typeof device!=='string'||!device.trim()||device.length>512||/[\0\r\n]/.test(device))throw Error('Invalid microphone device');
  if(!['win32','linux'].includes(platform))throw Error('Microphone capture supported for Windows DirectShow and Linux PulseAudio');
  return ['-nostdin','-hide_banner','-loglevel','error','-f',platform==='win32'?'dshow':'pulse','-i',platform==='win32'?'audio='+device:device,'-vn','-ac','2','-ar','48000','-c:a','pcm_s16le','-f','s16le','pipe:1'];
}
// Capture is opt-in. Child failure mutes the microphone without stopping playout.
export function startMicrophone(buffer,device,{ffmpeg='ffmpeg',platform=process.platform,onError=()=>{},spawnProcess=spawn}={}){
  const child=spawnProcess(ffmpeg,microphoneArgs(device,platform),{stdio:['ignore','pipe','pipe'],windowsHide:true});
  let stopping=false,failed=false,stderr='';
  const fail=error=>{if(stopping||failed)return;failed=true;buffer.setMuted(true);onError(error);};
  child.stdout.on('data',chunk=>{if(!failed&&!stopping)buffer.push(chunk);});
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-2048);});
  const done=new Promise(resolve=>{child.once('error',fail);child.once('close',code=>{fail(Error('Microphone capture exited ('+code+'): '+stderr));resolve();});});
  return {get failed(){return failed;},async close(){stopping=true;buffer.setMuted(true);child.kill();await done;}};
}
