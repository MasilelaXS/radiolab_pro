import { spawn } from 'node:child_process';
import { readConfig } from './config.mjs';
import { openStation } from './station.mjs';
import { LivePlayout, writableSink } from '../../packages/audio-engine/src/index.mjs';

let station,child,sink,controller,childExit;
const stop=new AbortController();
const abort=()=>stop.abort();
process.once('SIGINT',abort);process.once('SIGTERM',abort);
try {
  const args=process.argv.slice(2);
  if(args.includes('--help'))console.error('Usage: node apps/server/playout-main.mjs [--listen | --pcm] [--recover]');
  else {
    if(args.some(a=>!['--listen','--pcm','--recover'].includes(a))||args.includes('--listen')&&args.includes('--pcm'))throw Error('Invalid playout arguments');
    station=await openStation(readConfig());
    controller=station.createAutomation({recover:args.includes('--recover')});
    let output=process.stdout;
    if(!args.includes('--pcm')){
      child=spawn('ffplay',['-hide_banner','-loglevel','error','-nodisp','-autoexit','-f','s16le','-ar','48000','-ch_layout','stereo','-i','pipe:0'],{windowsHide:true,stdio:['pipe','ignore','inherit']});
      childExit=new Promise(resolve=>{child.once('error',error=>{console.error(error.message);process.exitCode=1;abort();resolve();});child.once('close',code=>{if(!stop.signal.aborted){console.error('Audio player exited: '+code);process.exitCode=1;abort();}resolve();});});
      output=child.stdin;
    }
    sink=writableSink(output);
    const live=new LivePlayout({controller,library:station.library,sink,onEvent:event=>console.error(JSON.stringify(event))});
    // Local keyboard control only for speaker mode; 's' followed by Enter skips music.
    const key=chunk=>{for(const line of chunk.toString().split(/\r?\n/))if(line.trim()==='s')console.error(live.requestSkip()?'Skip requested':'No song playing');};
    if(!args.includes('--pcm')&&process.stdin.isTTY){process.stdin.on('data',key);process.stdin.resume();}
    try {await live.run({signal:stop.signal});}finally{controller=undefined;process.stdin.off('data',key);process.stdin.pause();}
  }
} catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
finally{
  abort();
  if(controller){try{controller.release();}catch(error){console.error(error.message);process.exitCode=1;}}
  if(child){child.stdin.end();child.kill();await childExit;}
  sink?.close();station?.close();
  process.off('SIGINT',abort);process.off('SIGTERM',abort);
}
