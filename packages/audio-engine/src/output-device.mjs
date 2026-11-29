import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const script=fileURLToPath(new URL('./output-device.py',import.meta.url));
const defaultPython=process.platform==='win32'?'python':'python3';
export function outputDeviceId(value){
  if(typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('Invalid output device ID');
  return Number(value);
}
export async function listOutputDevices({python=defaultPython,env=process.env}={}){
  const {stdout}=await exec(python,[script,'--list'],{env,windowsHide:true,timeout:10000,maxBuffer:1024*1024});
  const rows=JSON.parse(stdout);
  if(!Array.isArray(rows)||rows.some(r=>!Number.isSafeInteger(r.id)||r.id<0||typeof r.name!=='string'||typeof r.hostApi!=='string'||!Number.isSafeInteger(r.channels)||r.channels<2))throw Error('Invalid output device response');
  return rows;
}
// Startup must be acknowledged by the device worker before a journal item is claimed.
export async function openOutputDevice(id,{python=defaultPython,env=process.env,timeoutMs=10000,stderr='inherit'}={}){
  if(!Number.isSafeInteger(id)||id<0||!Number.isSafeInteger(timeoutMs)||timeoutMs<1)throw Error('Invalid output device settings');
  const child=spawn(python,[script,'--device',String(id)],{env,windowsHide:true,stdio:['pipe','pipe',stderr]});
  let failure,ready=false,buffer='';
  const closed=new Promise(resolve=>child.once('close',code=>{failure??=Error('Output device exited: '+code);resolve();}));
  child.stdin.on('error',error=>{failure??=error;});
  child.on('error',error=>{failure??=error;});
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(Error('Output device startup timed out')),timeoutMs);
      function finish(error){clearTimeout(timer);child.stdout.off('data',data);child.off('error',finish);child.off('close',exit);if(error)reject(error);else resolve();}
      function exit(code){finish(failure??Error('Output device exited: '+code));}
      function data(chunk){buffer+=chunk.toString();if(buffer.length>128)return finish(Error('Invalid output device handshake'));if(buffer.includes('\n')){if(buffer.trim()!=='READY')return finish(Error('Invalid output device handshake'));ready=true;finish();}}
      child.stdout.on('data',data);child.once('error',finish);child.once('close',exit);
    });
    if(!ready||failure)throw failure??Error('Output device not ready');
    child.stdout.resume();
    return {stream:child.stdin,get failure(){return failure;},async close(){child.stdin.end();child.kill();await closed;}};
  }catch(cause){child.kill();await closed;throw Object.assign(Error('Selected audio output unavailable',{cause}),{code:'RADIOLAB_SINK'});}
}
