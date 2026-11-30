import { randomUUID } from 'node:crypto';
import { validateSchedule } from '../../dist/scheduler/src/index.js';
import { PlaylistError, configurationView } from './playlists.mjs';
const check=(ok,status,message)=>{if(!ok)throw new PlaylistError(status,message);};
const time=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const id=value=>typeof value==='string'&&value.length>0&&value.length<=128;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function scheduleView(station,timezone){
  const db=station.db;
  return db.atomic(()=>{
    const desired=configurationView(db),cfg=desired.config;
    return {timezone,revision:desired.revision,pending:desired.pending,editToken:desired.editToken,playlists:(cfg?.playlists??[]).map(p=>({id:p.id})),slots:(cfg?.slots??[]).map(s=>({id:s.id,playlistId:s.playlistId,kind:s.kind,start:s.start,end:s.end,...(s.kind==='weekly'?{days:s.days}:{date:s.date})})),fallbackId:cfg?.fallbackId??null};
  });
}
export function mutateSchedule(station,action,body){
  check(Number.isSafeInteger(body.revision)&&body.revision>=0,400,'Invalid configuration revision');
  check(['schedule-save','schedule-delete'].includes(action),400,'Unknown schedule action');
  const db=station.db;
  return db.atomic(()=>{
    const saved=configurationView(db);check(saved.config,409,'Create a playlist before scheduling.');
    check(saved.revision===body.revision,409,'Configuration changed. Reload before saving.');
    check(saved.pending?!!saved.editToken&&body.editToken===saved.editToken:body.editToken==null,409,'Configuration changed. Reload before saving.');
    const cfg=structuredClone(saved.config);
    if(action==='schedule-delete'){
      check(id(body.id),400,'Invalid slot ID');
      check(cfg.slots.some(s=>s.id===body.id),404,'Schedule slot not found.');
      cfg.slots=cfg.slots.filter(s=>s.id!==body.id);
    }else{
      const s=body.slot;
      check(s&&id(s.playlistId)&&time(s.start)&&time(s.end)&&['weekly','date'].includes(s.kind),400,'Select a playlist and valid start and end times.');
      check(cfg.playlists.some(p=>p.id===s.playlistId),422,'Playlist no longer exists.');
      check(s.kind==='weekly'?Array.isArray(s.days)&&s.days.length>0&&s.days.length<=7&&new Set(s.days).size===s.days.length&&s.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6):date(s.date),400,'Select valid weekdays or a calendar date.');
      check(s.id===undefined||id(s.id),400,'Invalid slot ID');
      const existing=s.id===undefined?null:cfg.slots.find(x=>x.id===s.id);
      check(s.id===undefined||existing,404,'Schedule slot not found.');
      check(existing||cfg.slots.length<2000,422,'Schedule limit reached.');
      const clean={id:existing?.id??randomUUID(),playlistId:s.playlistId,kind:s.kind,start:s.start,end:s.end,...(s.kind==='weekly'?{days:[...s.days].sort((a,b)=>a-b)}:{date:s.date})};
      cfg.slots=existing?cfg.slots.map(x=>x.id===existing.id?clean:x):[...cfg.slots,clean];
    }
    try{validateSchedule(cfg.slots);}catch(error){if(error.message==='Overlapping slots of equal priority')throw new PlaylistError(422,'Schedule conflict: programmes of the same priority cannot overlap, including overnight continuations.');throw new PlaylistError(422,'Invalid programme schedule.');}
    const result=station.save(cfg,saved.revision,body.editToken??null);
    return result.pending?{pending:true,revision:result.baseRevision}:{pending:false,revision:result.revision};
  });
}
