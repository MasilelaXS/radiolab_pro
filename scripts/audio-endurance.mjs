import { mkdtemp, mkdir, writeFile, readdir, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

function positive(value,name,max){if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)>max)throw Error('Invalid '+name);return Number(value);}
export function options(args){
  const {values}=parseArgs({args,options:{help:{type:'boolean'},seconds:{type:'string',default:'60'},'report-every':{type:'string',default:'10'}}});
  return {help:!!values.help,seconds:positive(values.seconds,'seconds',86400),reportEvery:positive(values['report-every'],'report interval',3600)};
}
function tone(seconds,hz){
  const rate=8000,n=rate*seconds,b=Buffer.alloc(44+n*2);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);
  for(let i=0;i<n;i++)b.writeInt16LE(Math.round(3000*Math.sin(2*Math.PI*hz*i/rate)),44+i*2);return b;
}
async function size(path){let total=0;for(const item of await readdir(path,{withFileTypes:true})){const p=join(path,item.name);total+=item.isDirectory()?await size(p):(await stat(p)).size;}return total;}
export async function endurance({seconds,reportEvery},{openStation,LivePlayout,report=console.log}={}){
  const root=await mkdtemp(join(tmpdir(),'radiolab-endurance-'));let station,timer,interval;
  const abort=new AbortController();const cancel=()=>abort.abort();process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
  try {
    const spool=join(root,'spool');await mkdir(spool);
    station=await openStation({dataDir:root,timezone:'Africa/Johannesburg'});
    const ids=[];
    for(const [name,kind,duration,hz] of [['intro','jingle',1,330],['one','music',4,440],['two','music',4,550]]){
      const path=join(root,name+'.wav');await writeFile(path,tone(duration,hz));ids.push((await station.library.importFile(path,kind)).asset.id);
    }
    station.save({timezone:'Africa/Johannesburg',playlists:[{id:'soak',tracks:ids.slice(1),shuffle:false,introJingleId:ids[0],jingles:{generalEvery:0,specialEvery:0,specialIds:[]}}],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:1,fallbackId:'soak'},0);
    let frames=0,nonzeroFrames=0,completed=0,errors=0,peakRss=process.memoryUsage().rss;
    const start=performance.now(),cpu=process.cpuUsage();
    const snapshot=()=>{const elapsed=(performance.now()-start)/1000,usage=process.cpuUsage(cpu),memory=process.memoryUsage();peakRss=Math.max(peakRss,memory.rss);return {elapsedSeconds:elapsed,pcmSeconds:frames/48000,nonzeroSeconds:nonzeroFrames/48000,completed,errors,nodeCpuPercent:(usage.user+usage.system)/10000/Math.max(elapsed,0.001),rssBytes:memory.rss,peakRssBytes:peakRss,heapUsedBytes:memory.heapUsed};};
    timer=setTimeout(cancel,seconds*1000);interval=setInterval(()=>report(JSON.stringify({type:'sample',...snapshot()})),reportEvery*1000);
    const live=new LivePlayout({controller:station.createAutomation(),library:station.library,sink:{async write(b){frames+=b.length/4;for(let i=0;i<b.length;i+=4)if(b.readInt16LE(i)||b.readInt16LE(i+2))nonzeroFrames++;}},decoderOptions:{tempRoot:spool},onEvent:e=>{if(e.type==='end'&&!e.skipped&&!e.interrupted)completed++;if(e.type==='media-error'||e.type==='blocked')errors++;}});
    await live.run({signal:abort.signal});clearInterval(interval);clearTimeout(timer);
    const result={type:'result',...snapshot(),diskBytes:await size(root),spoolEntries:(await readdir(spool)).length,plannerOwned:station.status().plannerOwned,openPlayback:!!station.db.openPlayback(),openTail:!!station.db.openTail()};
    report(JSON.stringify(result));
    if(result.pcmSeconds<result.elapsedSeconds*0.9||result.pcmSeconds>result.elapsedSeconds*1.1||result.errors||result.spoolEntries||result.plannerOwned||result.openPlayback||result.openTail||!result.nonzeroSeconds||!result.completed)throw Error('Endurance acceptance checks failed');
    return result;
  }finally{clearTimeout(timer);clearInterval(interval);process.off('SIGINT',cancel);process.off('SIGTERM',cancel);try{station?.close();}finally{await rm(root,{recursive:true,force:true});}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const opts=options(process.argv.slice(2));if(opts.help)console.log('Usage: npm run audio-endurance -- --seconds=60 --report-every=10');else{const {openStation}=await import('../apps/server/station.mjs');const {LivePlayout}=await import('../packages/audio-engine/src/index.mjs');await endurance(opts,{openStation,LivePlayout});}}
  catch(error){console.error(error.message);process.exitCode=1;}
}
