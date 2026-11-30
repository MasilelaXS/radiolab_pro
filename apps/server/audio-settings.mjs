import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export class AudioSettingsError extends Error {constructor(status,message){super(message);this.status=status;}}
const check=(ok,status,message)=>{if(!ok)throw new AudioSettingsError(status,message);};
const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=512&&!/[\x00-\x1f]/.test(x);
const range=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b;
const defaults=()=>({output:null,microphone:null,micGainDb:0,duckDb:-15,outputRetries:3,musicFade:4});
export function validateAudioSettings(s){
  check(s&&typeof s==='object'&&!Array.isArray(s),400,'Invalid audio settings.');
  const o=s.output;
  check(o===null||o&&Number.isSafeInteger(o.id)&&o.id>=0&&text(o.name)&&text(o.hostApi),400,'Invalid output selection.');
  check(s.microphone===null||text(s.microphone),400,'Invalid microphone selection.');
  check(range(s.micGainDb,-24,18)&&range(s.duckDb,-36,0)&&Number.isSafeInteger(s.outputRetries)&&range(s.outputRetries,0,10),400,'Invalid gain, ducking or retry settings.');
  const musicFade=s.musicFade??4;check(range(musicFade,0,5),400,'Crossfade must be between zero and five seconds.');
  return {musicFade,output:o===null?null:{id:o.id,name:o.name,hostApi:o.hostApi},microphone:s.microphone,micGainDb:s.micGainDb,duckDb:s.duckDb,outputRetries:s.outputRetries};
}
const pathFor=dir=>join(dir,'audio-settings.json');
export async function readAudioSettings(dir){
  let raw;try{raw=await readFile(pathFor(dir),'utf8');}catch(e){if(e.code==='ENOENT')return {revision:'default',settings:defaults()};throw e;}
  try{const d=JSON.parse(raw);check(d.version===1&&typeof d.revision==='string'&&/^[a-f0-9-]{36}$/.test(d.revision),400,'Invalid stored audio settings.');return {revision:d.revision,settings:validateAudioSettings(d.settings)};}catch{throw new AudioSettingsError(503,'Stored audio settings are invalid. Restore or remove audio-settings.json before restarting.');}
}
export function resolveOutput(selection,devices){
  const d=devices.find(d=>d.id===selection.id&&d.name===selection.name&&d.hostApi===selection.hostApi);
  check(d,409,'Saved output device identity changed or is unavailable. Select it again in Audio Settings.');return d;
}
export function effectiveAudioSettings(saved,args){
  const normal=!args.pcm&&!args['ignore-audio-settings'];const s=normal?saved:defaults();
  const number=(v,fallback)=>{if(v===undefined)return fallback;check(typeof v==='string'&&v.trim(),400,'Invalid audio setting.');return Number(v);};
  check(!(args['mic-off']&&args.mic!==undefined)&&!(args['system-output']&&args['output-device']!==undefined),400,'Conflicting audio options.');
  const settings=validateAudioSettings({...s,output:args['system-output']||args['output-device']!==undefined?null:s.output,microphone:args['mic-off']?null:args.mic??s.microphone,micGainDb:number(args['mic-gain'],s.micGainDb),duckDb:number(args['duck-db'],s.duckDb),outputRetries:number(args['output-retries'],s.outputRetries)});
  check(!args['mic-on']||settings.microphone,400,'Microphone must be selected before enabling it.');return settings;
}
export function audioSettingsService(dir,{outputs,microphones,platform=process.platform}={}){
  let writing=false,discovering=false;
  async function discover(){
    check(!discovering,409,'Device discovery already running.');discovering=true;
    try{const [o,m]=await Promise.allSettled([Promise.resolve().then(outputs),platform==='linux'?Promise.resolve(['default']):Promise.resolve().then(microphones)]);
      return {outputs:o.status==='fulfilled'?o.value:[],microphones:m.status==='fulfilled'?m.value:[],outputAvailable:o.status==='fulfilled',microphoneAvailable:m.status==='fulfilled',platform};
    }finally{discovering=false;}
  }
  async function save(body){
    check(!writing,409,'Audio settings are being saved.');writing=true;
    try{const current=await readAudioSettings(dir);check(body.revision===current.revision,409,'Audio settings changed. Refresh before saving.');const settings=validateAudioSettings(body.settings);
      if(settings.output&&JSON.stringify(settings.output)!==JSON.stringify(current.settings.output)){let devices;try{devices=await outputs();}catch{throw new AudioSettingsError(503,'Output device discovery unavailable.');}resolveOutput(settings.output,devices);}
      if(settings.microphone&&settings.microphone!==current.settings.microphone){let devices;try{devices=platform==='linux'?['default']:await microphones();}catch{throw new AudioSettingsError(503,'Microphone discovery unavailable.');}check(devices.includes(settings.microphone),422,'Select a discovered microphone.');}
      const revision=randomUUID(),temp=pathFor(dir)+'.'+revision+'.tmp';try{await writeFile(temp,JSON.stringify({version:1,revision,settings}),{flag:'wx',mode:0o600,flush:true});await rename(temp,pathFor(dir));}finally{await rm(temp,{force:true});}return {revision,settings};
    }finally{writing=false;}
  }
  return {read:()=>readAudioSettings(dir),discover,save};
}
