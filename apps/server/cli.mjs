import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readConfig } from './config.mjs';
import { openStation } from './station.mjs';
import { prepareAudio, inspectSilence, SAMPLE_RATE } from '../../packages/audio-engine/src/index.mjs';
import { backupStation, restoreStation } from '../../packages/database/src/backup.mjs';

const usage='status | import <music|jingle|advert> <file> | list [kind|all] [search] [offset] | edit <id> <title> <artist> | archive <id> | restore <id> | verify <id> | quarantine-list | quarantine-repair <id> | config-get | config-save <revision> <json-file> | config-pending | config-cancel <revision> | history [offset] | ad-report <YYYY-MM-DD> | backup <new-directory> | restore-backup <source> <new-directory>';
function revision(raw) {if(!/^\d+$/.test(raw??'')||!Number.isSafeInteger(Number(raw))) throw Error('Invalid nonnegative revision or offset');return Number(raw);}
export async function runCommand(args,config) {
  const [cmd,...a]=args;
  const lengths={status:[0],import:[2],list:[0,1,2,3],edit:[3],archive:[1],restore:[1],verify:[1],'quarantine-list':[0],'quarantine-repair':[1],'config-get':[0],'config-save':[2],'config-pending':[0],'config-cancel':[1],history:[0,1],'ad-report':[1],backup:[1],'restore-backup':[2]};
  if(!Object.hasOwn(lengths,cmd)||!lengths[cmd].includes(a.length)) throw Error(usage);
  if(cmd==='restore-backup') return restoreStation(resolve(a[0]),resolve(a[1]));
  const station=await openStation(config), {db,library}=station;
  try {
    switch(cmd) {
      case 'status': return station.status();
      case 'import': return await library.importFile(resolve(a[1]),a[0]);
      case 'list': return db.listAssets({kind:a[0]&&a[0]!=='all'?a[0]:null,search:a[1]??'',offset:revision(a[2]??'0')});
      case 'edit': return db.editAsset(a[0],{title:a[1],artist:a[2]});
      case 'archive': return db.archiveAsset(a[0]);
      case 'restore': return db.restoreAsset(a[0]);
      case 'verify': return {valid:await library.verify(a[0])};
      case 'quarantine-list': return db.quarantinedAssets();
      case 'quarantine-repair': {
        const asset=db.getAsset(a[0]);if(!asset||!await library.verify(a[0]))throw Error('Restore the original managed audio before repair');
        const item=await prepareAudio(library.pathFor(a[0]),asset.kind);
        try{if((await inspectSilence(item)).silent||Math.abs(item.frames/SAMPLE_RATE-asset.durationSeconds)>0.05)throw Error('Media failed playback validation');db.clearQuarantine(a[0]);return {repaired:true};}
        finally{await item.dispose();}
      }
      case 'config-get': return db.loadStation();
      case 'config-save': return station.save(JSON.parse(await readFile(resolve(a[1]),'utf8')),revision(a[0]));
      case 'config-pending': return db.loadPending();
      case 'config-cancel': db.cancelPending(revision(a[0]));return {cancelled:true};
      case 'history': return db.history(100,revision(a[0]??'0'));
      case 'ad-report': return station.adReport(a[0]);
      case 'backup': if(db.loadAutomation()?.owner||db.openPlayback()) throw Error('Stop automation and all library/config writes before backup');return await backupStation(db,library.root,resolve(a[0]),config.timezone);
    }
  } finally {station.close();}
}
export async function main(args=process.argv.slice(2)) {
  if(args[0]==='--help'||args.length===0) {console.log(usage);return;}
  try {console.log(JSON.stringify(await runCommand(args,readConfig()),null,2));}
  catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
}
