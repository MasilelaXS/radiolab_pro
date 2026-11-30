import { resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { readConfig } from './config.mjs';
import { openStation } from './station.mjs';
import { readAudioSettings, effectiveAudioSettings, resolveOutput } from './audio-settings.mjs';
import { openPresenterControl, presenterActions } from './presenter-control.mjs';
import { LivePlayout, writableSink, PresenterMixer, startMicrophone, listMicrophones, openEmergency, superviseOutput, listOutputDevices, outputDeviceId, openOutputDevice } from '../../packages/audio-engine/src/index.mjs';

let station,capture,emergency,live;
const stop=new AbortController();
const abort=()=>stop.abort();
const ipcStop=message=>{if(message?.type==='radio-stop')abort();};
if(process.send)process.on('message',ipcStop);
process.once('SIGINT',abort);process.once('SIGTERM',abort);
try {
  const {values:args}=parseArgs({options:{help:{type:'boolean'},listen:{type:'boolean'},pcm:{type:'boolean'},recover:{type:'boolean'},devices:{type:'boolean'},'output-devices':{type:'boolean'},'output-device':{type:'string'},python:{type:'string'},emergency:{type:'string'},'output-retries':{type:'string'},mic:{type:'string'},'mic-on':{type:'boolean'},'mic-off':{type:'boolean'},'system-output':{type:'boolean'},'ignore-audio-settings':{type:'boolean'},'mic-gain':{type:'string'},'duck-db':{type:'string'}}});
  if(args.help)console.error('Usage: node apps/server/playout-main.mjs [--listen | --pcm] [--recover] [--output-device ID] [--python EXE] [--emergency FILE] [--output-retries=N] [--mic DEVICE | --mic-off] [--mic-on] [--system-output] [--ignore-audio-settings] [--mic-gain=DB] [--duck-db=DB] | --devices | --output-devices');
  else if(args['output-devices'])console.log(JSON.stringify(await listOutputDevices({python:args.python}),null,2));
  else if(args.devices)console.log(JSON.stringify(await listMicrophones(),null,2));
  else {
    if(args.listen&&args.pcm||args.pcm&&(args['output-retries']!==undefined||args['output-device']!==undefined))throw Error('Invalid playout arguments');
    const config=readConfig();
    const saved=args.pcm||args['ignore-audio-settings']?null:(await readAudioSettings(config.dataDir)).settings;
    const settings=effectiveAudioSettings(saved,args);
    const presenter=new PresenterMixer({micGainDb:settings.micGainDb,duckDb:settings.duckDb});
    execFileSync('ffmpeg',['-version'],{stdio:'ignore',windowsHide:true,timeout:10000});
    const deviceId=args['output-device']===undefined?settings.output?.id??null:outputDeviceId(args['output-device']);
    const deviceOptions={python:args.python};
    const device=deviceId===null?null:settings.output?resolveOutput(settings.output,await listOutputDevices(deviceOptions)):(await listOutputDevices(deviceOptions)).find(d=>d.id===deviceId);
    if(deviceId!==null&&!device)throw Error('Selected stereo output device not found');
    if(!args.pcm&&!device)execFileSync('ffplay',['-version'],{stdio:'ignore',windowsHide:true,timeout:10000});
    if(args.emergency)emergency=await openEmergency(resolve(args.emergency),{signal:stop.signal});
    stop.signal.throwIfAborted();
    station=await openStation(config);
    if(settings.microphone){
      capture=startMicrophone(presenter.microphone,settings.microphone,{onError:error=>console.error('Microphone muted: '+error.message)});
      if(args['mic-on'])presenter.setMuted(false);
    }
    let input='';
    const key=chunk=>{
      input+=chunk.toString();const lines=input.split(/\r?\n/);input=lines.pop()??'';
      for(const line of lines){
        const command=line.trim();
        if(command==='s')console.error(live?.requestSkip()?'Skip requested':'No song playing');
        if(command==='m'){
          if(!capture||capture.failed)console.error('Microphone unavailable');
          else {presenter.setMuted(!presenter.muted);console.error(presenter.muted?'Microphone muted':'Microphone enabled (music only)');}
        }
        if(command==='+'||command==='-'){presenter.setMicGain(Math.min(18,Math.max(-24,presenter.micGainDb+(command==='+'?1:-1))));console.error('Microphone gain: '+presenter.micGainDb+' dB');}
      }
    };
    if(!args.pcm&&process.stdin.isTTY){process.stdin.on('data',key);process.stdin.resume();}
    try {
      await superviseOutput(async attempt=>{
        let controller,child,childExit,sink,playerFailure,selected,control;
        try {
          controller=station.createAutomation({recover:attempt===0&&!!args.recover});
          let output=process.stdout;
          if(device){
            const current=(await listOutputDevices(deviceOptions)).find(d=>d.id===device.id);
            if(!current||current.name!==device.name||current.hostApi!==device.hostApi)throw Error('Output device identity changed; list devices again');
            selected=await openOutputDevice(device.id,deviceOptions);output=selected.stream;
          }else if(!args.pcm){
            child=spawn('ffplay',['-hide_banner','-loglevel','error','-nodisp','-autoexit','-f','s16le','-ar','48000','-ch_layout','stereo','-i','pipe:0'],{windowsHide:true,stdio:['pipe','ignore','inherit']});
            childExit=new Promise(resolve=>{child.once('error',error=>{playerFailure=error;});child.once('close',code=>{playerFailure??=Error('Audio player exited: '+code);resolve();});});
            output=child.stdin;
          }
          sink=writableSink(output);
          const guardedSink={async write(buffer){if(playerFailure||selected?.failure)throw playerFailure??selected.failure;await sink.write(buffer);if(playerFailure||selected?.failure)throw playerFailure??selected.failure;}};
          live=new LivePlayout({controller,library:station.library,sink:guardedSink,presenter,emergency,musicFade:settings.musicFade,onEvent:event=>console.error(JSON.stringify(event))});
          try{control=await openPresenterControl(config.dataDir,presenterActions({live,controller,station,presenter,capture,launchId:process.env.RADIOLAB_LAUNCH_ID??null,requestStop:abort}));}catch{console.error('Presenter control unavailable; playout continues.');}
          // LivePlayout owns release once run begins. A release failure is fatal.
          controller=undefined;
          await live.run({signal:stop.signal});
        } finally {
          live=undefined;
          await control?.close();
          try{controller?.release();}finally{
            if(child){child.stdin.end();child.kill();await childExit;}
            await selected?.close();
            sink?.close();
          }
        }
      },{signal:stop.signal,maxRetries:args.pcm?0:settings.outputRetries,onRetry:event=>{presenter.setMuted(true);console.error(JSON.stringify({type:'output-retry',...event}));}});
    } finally {process.stdin.off('data',key);process.stdin.pause();}
  }
} catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
finally{
  abort();
  await capture?.close();
  await emergency?.close();
  station?.close();
  process.off('SIGINT',abort);process.off('SIGTERM',abort);process.off('message',ipcStop);
  if(process.connected)process.disconnect();
}
