import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { readConfig } from './config.mjs';
import { openStation } from './station.mjs';
import { LivePlayout, writableSink, PresenterMixer, startMicrophone, listMicrophones } from '../../packages/audio-engine/src/index.mjs';

let station,child,sink,controller,childExit,capture;
const stop=new AbortController();
const abort=()=>stop.abort();
process.once('SIGINT',abort);process.once('SIGTERM',abort);
try {
  const {values:args}=parseArgs({options:{help:{type:'boolean'},listen:{type:'boolean'},pcm:{type:'boolean'},recover:{type:'boolean'},devices:{type:'boolean'},mic:{type:'string'},'mic-on':{type:'boolean'},'mic-gain':{type:'string'},'duck-db':{type:'string'}}});
  if(args.help)console.error('Usage: node apps/server/playout-main.mjs [--listen | --pcm] [--recover] [--mic DEVICE] [--mic-on] [--mic-gain=DB] [--duck-db=DB] | --devices');
  else if(args.devices)console.log(JSON.stringify(await listMicrophones(),null,2));
  else {
    if(args.listen&&args.pcm||args['mic-on']&&!args.mic)throw Error('Invalid playout arguments');
    const number=(value,fallback)=>{if(value===undefined)return fallback;if(!value.trim())throw Error('Invalid audio gain');return Number(value);};
    const presenter=new PresenterMixer({micGainDb:number(args['mic-gain'],0),duckDb:number(args['duck-db'],-15)});
    station=await openStation(readConfig());
    controller=station.createAutomation({recover:!!args.recover});
    let output=process.stdout;
    if(!args.pcm){
      child=spawn('ffplay',['-hide_banner','-loglevel','error','-nodisp','-autoexit','-f','s16le','-ar','48000','-ch_layout','stereo','-i','pipe:0'],{windowsHide:true,stdio:['pipe','ignore','inherit']});
      childExit=new Promise(resolve=>{child.once('error',error=>{console.error(error.message);process.exitCode=1;abort();resolve();});child.once('close',code=>{if(!stop.signal.aborted){console.error('Audio player exited: '+code);process.exitCode=1;abort();}resolve();});});
      output=child.stdin;
    }
    sink=writableSink(output);
    if(args.mic){
      capture=startMicrophone(presenter.microphone,args.mic,{onError:error=>console.error('Microphone muted: '+error.message)});
      if(args['mic-on'])presenter.setMuted(false);
    }
    const live=new LivePlayout({controller,library:station.library,sink,presenter,onEvent:event=>console.error(JSON.stringify(event))});
    // Local keyboard control for speaker mode; microphone is opt-in and muted by default.
    let input='';
    const key=chunk=>{
      input+=chunk.toString();const lines=input.split(/\r?\n/);input=lines.pop()??'';
      for(const line of lines){
        const command=line.trim();
        if(command==='s')console.error(live.requestSkip()?'Skip requested':'No song playing');
        if(command==='m'){
          if(!capture||capture.failed)console.error('Microphone unavailable');
          else {presenter.setMuted(!presenter.muted);console.error(presenter.muted?'Microphone muted':'Microphone enabled (music only)');}
        }
        if(command==='+'||command==='-'){presenter.setMicGain(Math.min(18,Math.max(-24,presenter.micGainDb+(command==='+'?1:-1))));console.error('Microphone gain: '+presenter.micGainDb+' dB');}
      }
    };
    if(!args.pcm&&process.stdin.isTTY){process.stdin.on('data',key);process.stdin.resume();}
    try {await live.run({signal:stop.signal});}finally{controller=undefined;process.stdin.off('data',key);process.stdin.pause();}
  }
} catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
finally{
  abort();
  if(controller){try{controller.release();}catch(error){console.error(error.message);process.exitCode=1;}}
  await capture?.close();
  if(child){child.stdin.end();child.kill();await childExit;}
  sink?.close();station?.close();
  process.off('SIGINT',abort);process.off('SIGTERM',abort);
}
