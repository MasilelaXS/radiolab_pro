import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { RadioDatabase } from '../../packages/database/src/index.mjs';
import { MusicLibrary } from '../../packages/music-library/src/index.mjs';
import { PersistentAutomation, migrateCheckpoint } from '../../packages/database/src/controller.mjs';
import { AutomationEngine, AdPlanner, StationClock } from '../../dist/automation-engine/src/index.js';

function validateShape(config) {
  const ids=value=>Array.isArray(value)&&value.every(x=>typeof x==='string'&&x.trim());
  const str=value=>typeof value==='string'&&!!value.trim();
  if(!config||typeof config!=='object'||!str(config.timezone)||!Array.isArray(config.playlists)||!Array.isArray(config.slots)||!Array.isArray(config.campaigns)||!ids(config.generalJingles)||(config.fallbackId!==undefined&&!str(config.fallbackId))) throw Error('Invalid station configuration shape');
  for(const p of config.playlists) if(!p||!str(p.id)||!str(p.introJingleId)||!ids(p.tracks)||typeof p.shuffle!=='boolean'||!p.jingles||!ids(p.jingles.specialIds)) throw Error('Invalid playlist shape');
  for(const s of config.slots) if(!s||!str(s.id)||!str(s.playlistId)||!str(s.start)||!str(s.end)||!(s.kind==='weekly'&&Array.isArray(s.days)||s.kind==='date'&&str(s.date))) throw Error('Invalid schedule shape');
  for(const c of config.campaigns) if(!c||!str(c.id)||!str(c.assetId)||!str(c.validFrom)||!str(c.validUntil)||!Array.isArray(c.windows)||!c.windows.every(w=>w&&str(w.start)&&str(w.end))) throw Error('Invalid campaign shape');
}
export async function openStation(config) {
  await mkdir(config.dataDir,{recursive:true});
  const db=new RadioDatabase(join(config.dataDir,'station.db'),config.timezone);
  try {
    const library=new MusicLibrary(db,join(config.dataDir,'media'));
    const validate=c=>{validateShape(c);new AutomationEngine(c,db);};
    const migrate=(old,next,checkpoint)=>migrateCheckpoint(db,old,next,checkpoint);
    db.promoteLegacyPending(validate,migrate);
    return {
      db,library,
      status(){const station=db.loadStation(),state=db.loadAutomation();return {storage:'ready',configured:!!station,revision:station?.revision??0,pendingConfiguration:!!db.loadPending(),plannerOwned:!!state?.owner,playbackOutstanding:!!state?.playbackId};},
      save(config,revision,editToken=null){return db.commitStation(config,revision,validate,editToken,migrate);},
      adReport(date){const station=db.loadStation();return station?new AdPlanner(station.config.campaigns,new StationClock(config.timezone),db).report(date):[];},
      createAutomation(options){return new PersistentAutomation(db,options);},
      close(){db.close();}
    };
  } catch(error) {db.close();throw error;}
}
