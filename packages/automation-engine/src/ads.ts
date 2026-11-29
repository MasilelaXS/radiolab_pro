import { minute } from '../../scheduler/src/index.js';
export interface Window { start: string; end: string }
export interface Campaign {
  id: string; assetId: string; validFrom: string; validUntil: string;
  dailyTarget: number; windows: readonly Window[];
}
export interface AdPlay { campaignId: string; startedAt: string; completedAt: string }
export interface AdLedger {
  count(campaignId: string, date: string): number;
  record(play: AdPlay): void;
}
export class StationClock {
  private formatter: Intl.DateTimeFormat;
  constructor(timezone = 'Africa/Johannesburg') {
    this.formatter = new Intl.DateTimeFormat('en-CA', {timeZone: timezone, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  }
  local(now: Date): { date: string; seconds: number } {
    const p = Object.fromEntries(this.formatter.formatToParts(now).map(x=>[x.type,x.value]));
    return {date:`${p.year}-${p.month}-${p.day}`,seconds:minute(`${p.hour}:${p.minute}`)*60+Number(p.second)+now.getUTCMilliseconds()/1000};
  }
}
export class MemoryAdLedger implements AdLedger {
  private plays: AdPlay[];
  constructor(private readonly clock: StationClock, initial: readonly AdPlay[] = []) { this.plays = structuredClone([...initial]); }
  count(id: string, date: string): number { return this.plays.filter(p=>p.campaignId===id && this.clock.local(new Date(p.startedAt)).date===date).length; }
  record(play: AdPlay): void {
    if (!this.plays.some(p=>p.campaignId===play.campaignId && p.startedAt===play.startedAt)) this.plays.push({...play});
  }
  snapshot(): AdPlay[] { return structuredClone(this.plays); }
}
function validDate(date: string): boolean {
  const d = new Date(date+'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(+d) && d.toISOString().slice(0,10)===date;
}
function ranges(windows: readonly Window[]): [number,number][] {
  const out: [number,number][] = [];
  for (const w of windows) {
    const a=minute(w.start)*60, b=minute(w.end)*60;
    if(a===b) out.push([0,86400]);
    else if(a<b) out.push([a,b]);
    else {out.push([a,86400]); if(b>0) out.push([0,b]);}
  }
  out.sort((a,b)=>a[0]-b[0]);
  const merged: [number,number][]=[];
  for(const range of out) { const last=merged.at(-1); if(last && range[0]<=last[1]) last[1]=Math.max(last[1],range[1]); else merged.push([...range]); }
  return merged;
}
function jitter(key: string): number { let h=2166136261; for(const c of key) h=Math.imul(h^c.charCodeAt(0),16777619); return (h>>>0)/4294967296; }
export class AdPlanner {
  private campaigns: Campaign[];
  constructor(campaigns: readonly Campaign[], private readonly clock: StationClock, private readonly ledger: AdLedger) {
    const ids=new Set<string>();
    for(const c of campaigns) {
      if(!c.id || !c.assetId || ids.has(c.id) || !validDate(c.validFrom) || !validDate(c.validUntil) || c.validFrom>c.validUntil || !Number.isSafeInteger(c.dailyTarget) || c.dailyTarget<1 || !c.windows.length) throw Error('Invalid ad campaign');
      ranges(c.windows); ids.add(c.id);
    }
    this.campaigns=structuredClone([...campaigns]);
  }
  // An ad must fit completely in the eligible period, including across midnight.
  eligible(c: Campaign, now: Date, seconds: number): boolean {
    if(!Number.isFinite(seconds) || seconds<=0 || seconds>86400) return false;
    const start=this.clock.local(now);
    if(this.ledger.count(c.id,start.date)>=c.dailyTarget) return false;
    const r=ranges(c.windows);
    const allowed=(ms:number)=>{const p=this.clock.local(new Date(ms));return p.date>=c.validFrom && p.date<=c.validUntil && r.some(([a,b])=>a<=p.seconds && p.seconds<b);};
    const end=+now+seconds*1000;
    if(!allowed(+now) || !allowed(Math.max(+now,end-1))) return false;
    for(let t=(Math.floor(+now/60000)+1)*60000;t<end;t+=60000) if(!allowed(t)) return false;
    return true;
  }
  due(now: Date, duration: (id:string)=>number, exclude: ReadonlySet<string>): Campaign | undefined {
    const p=this.clock.local(now);
    const candidates=this.campaigns.flatMap(c=>{
      if(exclude.has(c.id) || !this.eligible(c,now,duration(c.assetId))) return [];
      const r=ranges(c.windows), total=r.reduce((s,[a,b])=>s+b-a,0);
      const elapsed=r.reduce((s,[a,b])=>s+Math.max(0,Math.min(p.seconds,b)-a),0);
      const played=this.ledger.count(c.id,p.date);
      const dueAt=(played+0.15+0.55*jitter(`${c.id}/${p.date}/${played}`))*total/c.dailyTarget;
      return elapsed>=dueAt ? [{c,score:elapsed*c.dailyTarget/total-played}] : [];
    });
    candidates.sort((a,b)=>b.score-a.score || a.c.id.localeCompare(b.c.id));
    return candidates[0] ? structuredClone(candidates[0].c) : undefined;
  }
  report(date: string): {campaignId:string;target:number;completed:number;remaining:number}[] {
    if(!validDate(date)) throw Error('Invalid report date');
    return this.campaigns.filter(c=>c.validFrom<=date && date<=c.validUntil).map(c=>{const completed=this.ledger.count(c.id,date);return {campaignId:c.id,target:c.dailyTarget,completed,remaining:Math.max(0,c.dailyTarget-completed)};});
  }
}
