import { randomUUID } from 'node:crypto';
import { PlaylistError, configurationView } from './playlists.mjs';
const check=(ok,status,message)=>{if(!ok)throw new PlaylistError(status,message);};
const id=x=>typeof x==='string'&&x.length>0&&x.length<=128;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const initial=timezone=>({timezone,playlists:[],slots:[],generalJingles:[],campaigns:[],maxAdsPerBreak:2});
function localDate(now,timezone){const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));return [p.year,p.month,p.day].join('-');}
export function campaignView(station,url,timezone,now=new Date()){
  const today=localDate(now,timezone),day=url.searchParams.get('date')??today;
  check(date(day),400,'Invalid report date.');
  const db=station.db;
  return db.atomic(()=>{
    const saved=configurationView(db),cfg=saved.config??initial(timezone),blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
    const campaigns=cfg.campaigns.map(c=>{
      const a=db.getAsset(c.assetId),eligible=day>=c.validFrom&&day<=c.validUntil,completed=db.count(c.id,day),target=eligible?c.dailyTarget:null;
      return {id:c.id,name:c.name??a?.title??'Advertisement',assetId:c.assetId,title:a?.title??'Unavailable media',unavailable:!a||!!a.archived||blocked.has(c.assetId),durationSeconds:a?.durationSeconds??0,validFrom:c.validFrom,validUntil:c.validUntil,dailyTarget:c.dailyTarget,windows:c.windows,status:today<c.validFrom?'Upcoming':today>c.validUntil?'Expired':'Active',completed,target,remaining:target===null?null:Math.max(0,target-completed)};
    });
    return {timezone,today,date:day,revision:saved?.revision??0,pending:saved.pending,editToken:saved.editToken,maxAdsPerBreak:cfg.maxAdsPerBreak,campaigns};
  });
}
export function mutateCampaign(station,action,body,timezone){
  check(integer(body.revision,0,Number.MAX_SAFE_INTEGER),400,'Invalid configuration revision.');
  check(['campaign-save','campaign-delete','campaign-limit'].includes(action),400,'Unknown campaign action.');
  const db=station.db;
  return db.atomic(()=>{
    const saved=configurationView(db),revision=saved.revision;
    check(body.revision===revision,409,'Configuration changed. Reload before saving.');
    check(saved.pending?!!saved.editToken&&body.editToken===saved.editToken:body.editToken==null,409,'Configuration changed. Reload before saving.');
    const cfg=structuredClone(saved?.config??initial(timezone));
    if(action==='campaign-limit'){
      check(integer(body.maxAdsPerBreak,1,100),400,'Break limit must be between 1 and 100.');cfg.maxAdsPerBreak=body.maxAdsPerBreak;
    }else if(action==='campaign-delete'){
      check(id(body.id),400,'Invalid campaign ID.');check(cfg.campaigns.some(c=>c.id===body.id),404,'Campaign not found.');cfg.campaigns=cfg.campaigns.filter(c=>c.id!==body.id);
    }else{
      const c=body.campaign;
      check(c&&typeof c.name==='string'&&c.name.trim()&&c.name.length<=128&&id(c.assetId)&&date(c.validFrom)&&date(c.validUntil)&&c.validFrom<=c.validUntil&&integer(c.dailyTarget,1,10000)&&Array.isArray(c.windows)&&c.windows.length>0&&c.windows.length<=24&&c.windows.every(w=>w&&time(w.start)&&time(w.end)),400,'Enter a campaign name, valid dates, daily target and allowed hours.');
      check(c.id===undefined||id(c.id),400,'Invalid campaign ID.');const old=cfg.campaigns.find(x=>x.id===c.id);
      check(c.id===undefined||old,404,'Campaign not found.');check(old||cfg.campaigns.length<1000,422,'Campaign limit reached.');
      check(!old||old.assetId===c.assetId,422,'Create a new campaign to use different audio.');
      const blocked=new Set(db.quarantinedAssets().map(q=>q.assetId)),a=db.getAsset(c.assetId);
      check(a&&a.kind==='advert'&&!a.archived&&(old||!blocked.has(c.assetId)),422,'Select an available advertisement.');
      const clean={id:old?.id??randomUUID(),name:c.name.trim(),assetId:c.assetId,validFrom:c.validFrom,validUntil:c.validUntil,dailyTarget:c.dailyTarget,windows:c.windows.map(w=>({start:w.start,end:w.end}))};
      cfg.campaigns=old?cfg.campaigns.map(x=>x.id===old.id?clean:x):[...cfg.campaigns,clean];
    }
    if(cfg.campaigns.length){
      const blocked=new Set(db.quarantinedAssets().map(q=>q.assetId));
      const available=i=>{const a=db.getAsset(i);return a&&a.kind==='jingle'&&!a.archived&&!blocked.has(i);};
      check(cfg.playlists.length&&cfg.playlists.every(p=>[...cfg.generalJingles,...p.jingles.specialIds].some(available)),422,'Configure at least one playlist and an available post-advert jingle for every playlist.');
    }
    const r=station.save(cfg,revision,body.editToken??null);return r.pending?{pending:true,revision:r.baseRevision}:{pending:false,revision:r.revision};
  });
}
