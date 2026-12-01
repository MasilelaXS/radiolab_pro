import type { Playlist, Slot } from '../../shared/src/index.js';
import { Scheduler } from '../../scheduler/src/index.js';
import { PlaylistRotation, type RotationState } from '../../playlist-engine/src/index.js';
import { AdPlanner, StationClock, type AdLedger, type Campaign } from './ads.js';
import { JinglePicker, type JinglePolicy } from './jingles.js';
export * from './ads.js';
export * from './jingles.js';
export interface Asset { id: string; kind: 'music'|'jingle'|'advert'; durationSeconds: number }
export interface RadioPlaylist extends Playlist { jingles: JinglePolicy }
export interface StationConfig {
  timezone: string; assets: readonly Asset[]; playlists: readonly RadioPlaylist[]; slots: readonly Slot[];
  generalJingles: readonly string[]; campaigns: readonly Campaign[]; maxAdsPerBreak: number; fallbackId?: string;
}
export interface PlannedItem {
  token: number; kind: 'music'|'intro'|'jingle'|'advert'; assetId: string; playlistId: string;
  durationSeconds: number; startedAt: string; finalSong: boolean; campaignId?: string;
}
export type Outcome = 'completed'|'failed'|'skipped';
export interface EngineCheckpoint {
  version: 1; playlistId: string | null; key: string | null; rotation: RotationState | null;
  outstanding: PlannedItem | null; token: number; introPending: boolean; afterSong: boolean;
  completedSongs: number; breakAds: string[]; owedJingle: string | null;
  manualJingles: string[]; regularJingles: string[][]; fault: string | null; lastTime: number | null; lastJingle: string | null;
}
export class AutomationEngine {
  private config: StationConfig;
  private scheduler: Scheduler;
  private ads: AdPlanner;
  private picker: JinglePicker;
  private assets: Map<string,Asset>;
  private playlists: Map<string,RadioPlaylist>;
  private current: RadioPlaylist | undefined;
  private key: string | undefined;
  private rotation: PlaylistRotation | undefined;
  private outstanding: PlannedItem | undefined;
  private token=0;
  private introPending=false;
  private afterSong=false;
  private completedSongs=0;
  private breakAds=new Set<string>();
  private owedJingle: string | undefined;
  private manualJingles: string[]=[];
  private regularJingles: string[][]=[];
  private fault: string | undefined;
  private lastTime=-Infinity;
  private readonly random: ()=>number;
  constructor(config: StationConfig, private readonly ledger: AdLedger, random: ()=>number=Math.random, private readonly unavailable: ReadonlySet<string>=new Set()) {
    this.config=structuredClone(config); this.random=random;
    this.scheduler=new Scheduler(config.slots,config.timezone);
    this.ads=new AdPlanner(config.campaigns,new StationClock(config.timezone),ledger);
    this.picker=new JinglePicker(random);
    this.assets=new Map(); this.playlists=new Map();
    for(const a of this.config.assets) {
      if(!a.id || !['music','jingle','advert'].includes(a.kind) || this.assets.has(a.id) || !Number.isFinite(a.durationSeconds) || a.durationSeconds<=0 || a.durationSeconds>86400) throw Error('Invalid or duplicate asset');
      this.assets.set(a.id,a);
    }
    if(!Number.isSafeInteger(config.maxAdsPerBreak)||config.maxAdsPerBreak<1) throw Error('Invalid break limit');
    for(const id of config.generalJingles) this.asset(id,'jingle');
    for(const p of this.config.playlists) {
      if(this.playlists.has(p.id)) throw Error('Duplicate playlist');
      new PlaylistRotation(p,random);
      this.asset(p.introJingleId,'jingle'); for(const id of p.tracks) this.asset(id,'music');
      for(const n of [p.jingles.generalEvery,p.jingles.specialEvery]) if(!Number.isSafeInteger(n)||n<0) throw Error('Invalid jingle cadence');
      for(const id of p.jingles.specialIds) this.asset(id,'jingle');
      if(p.jingles.generalEvery>0 && !config.generalJingles.length || p.jingles.specialEvery>0 && !p.jingles.specialIds.length) throw Error('Jingle cadence requires eligible assets');
      if(config.campaigns.length && !this.eligibleJingles(p).length) throw Error('Every programme needs a post-ad jingle');
      this.playlists.set(p.id,p);
    }
    for(const slot of config.slots) if(!this.playlists.has(slot.playlistId)) throw Error('Unknown scheduled playlist');
    if(config.fallbackId && !this.playlists.has(config.fallbackId)) throw Error('Unknown fallback playlist');
    for(const c of config.campaigns) this.asset(c.assetId,'advert');
  }
  private asset(id: string, kind?: Asset['kind']): Asset {
    const a=this.assets.get(id); if(!a || (kind && a.kind!==kind)) throw Error(`Missing or incompatible asset: ${id}`); return a;
  }
  private eligibleJingles(p: RadioPlaylist): string[] { return [...new Set([...this.config.generalJingles,...p.jingles.specialIds])]; }
  private time(now: Date): void { if(!Number.isFinite(+now)||+now<this.lastTime) throw Error('Playback clock moved backwards or invalid'); this.lastTime=+now; }
  private emit(kind: PlannedItem['kind'], id: string, now: Date, campaignId?: string): PlannedItem {
    const durationSeconds=this.asset(id).durationSeconds;
    const item: PlannedItem={token:++this.token,kind,assetId:id,playlistId:this.current!.id,durationSeconds,startedAt:now.toISOString(),finalSong:kind==='music' && this.scheduler.willHandover(now,durationSeconds,this.key!),...(campaignId===undefined?{}:{campaignId})};
    this.outstanding=item; return {...item};
  }
  snapshot(): EngineCheckpoint {
    return structuredClone({version:1,playlistId:this.current?.id??null,key:this.key??null,rotation:this.rotation?.snapshot()??null,outstanding:this.outstanding??null,token:this.token,introPending:this.introPending,afterSong:this.afterSong,completedSongs:this.completedSongs,breakAds:[...this.breakAds],owedJingle:this.owedJingle??null,manualJingles:this.manualJingles,regularJingles:this.regularJingles,fault:this.fault??null,lastTime:Number.isFinite(this.lastTime)?this.lastTime:null,lastJingle:this.picker.snapshot()});
  }
  restore(checkpoint: EngineCheckpoint): void {
    const c=structuredClone(checkpoint);
    if(c.version!==1||!Number.isSafeInteger(c.token)||c.token<0||!Number.isSafeInteger(c.completedSongs)||c.completedSongs<0||((c.playlistId===null)!==(c.key===null))||((c.playlistId===null)!==(c.rotation===null))||(c.lastTime!==null&&!Number.isFinite(c.lastTime))) throw Error('Invalid engine checkpoint');
    const playlist=c.playlistId===null?undefined:this.playlists.get(c.playlistId);
    if(c.playlistId!==null&&!playlist) throw Error('Unknown checkpoint playlist');
    const rotation=playlist?new PlaylistRotation(playlist,this.random):undefined;
    if(rotation&&c.rotation) rotation.restore(c.rotation);
    for(const id of [...c.manualJingles,...c.regularJingles.flat(),...(c.owedJingle?[c.owedJingle]:[])]) this.asset(id,'jingle');
    if(c.outstanding) {
      const item=c.outstanding;
      if(item.token!==c.token||item.playlistId!==c.playlistId||this.asset(item.assetId,item.kind==='intro'?'jingle':item.kind).durationSeconds!==item.durationSeconds||!Number.isFinite(Date.parse(item.startedAt))) throw Error('Invalid outstanding item');
    }
    this.current=playlist; this.key=c.key??undefined; this.rotation=rotation; this.outstanding=c.outstanding??undefined; this.token=c.token; this.introPending=c.introPending; this.afterSong=c.afterSong; this.completedSongs=c.completedSongs; this.breakAds=new Set(c.breakAds); this.owedJingle=c.owedJingle??undefined; this.manualJingles=c.manualJingles; this.regularJingles=c.regularJingles; this.fault=c.fault??undefined; this.lastTime=c.lastTime??-Infinity; this.picker.restore(c.lastJingle);
  }
  get blockedReason(): string | undefined { return this.fault; }
  clearFault(): void { this.fault=undefined; }
  get playing(): PlannedItem | null { return this.outstanding ? {...this.outstanding} : null; }
  requestJingle(id: string): void { this.asset(id,'jingle'); this.manualJingles.push(id); }
  // The audio adapter must acknowledge each item before requesting the next one.
  next(now: Date): PlannedItem | null {
    this.time(now); if(this.outstanding) return {...this.outstanding};
    if(this.fault) throw Error(this.fault);
    // An already-started commercial must be followed by its jingle, even at handover.
    if(this.owedJingle) { const id=this.owedJingle; this.owedJingle=undefined; return this.emit('jingle',id,now); }
    const occurrence=this.scheduler.resolve(now);
    const nextKey=occurrence?.key ?? this.key ?? (this.config.fallbackId ? `fallback:${this.config.fallbackId}` : undefined);
    const id=occurrence?.playlistId ?? this.current?.id ?? this.config.fallbackId;
    if(!nextKey || !id) return null;
    if(nextKey!==this.key) {
      const samePlaylist=this.current?.id===id&&this.rotation!==undefined;
      this.current=this.playlists.get(id)!; this.key=nextKey;
      if(!samePlaylist)this.rotation=new PlaylistRotation(this.current,this.random);
      this.introPending=true;
      this.afterSong=false; this.completedSongs=0; this.breakAds.clear(); this.regularJingles=[];
    }
    if(this.introPending) { this.introPending=false; return this.emit('intro',this.current!.introJingleId,now); }
    if(this.afterSong && this.breakAds.size<this.config.maxAdsPerBreak) {
      const c=this.ads.due(now,id=>this.unavailable.has(id)?0:this.asset(id).durationSeconds,this.breakAds);
      const eligible=this.eligibleJingles(this.current!).filter(id=>!this.unavailable.has(id));
      if(c&&eligible.length) {
        const j=this.picker.pick(eligible)!;
        // Do not start a new ad if the ad plus jingle would delay a scheduled programme.
        if(!this.scheduler.willHandover(now,this.asset(c.assetId).durationSeconds+this.asset(j).durationSeconds,this.key!)) {
          this.breakAds.add(c.id); this.owedJingle=j; return this.emit('advert',c.assetId,now,c.id);
        }
      }
    }
    if(this.afterSong) {
      const hadAds=this.breakAds.size>0; this.afterSong=false; this.breakAds.clear();
      if(!hadAds) {
        const p=this.current!.jingles;
        if(p.specialEvery>0 && this.completedSongs%p.specialEvery===0) this.regularJingles.push([...p.specialIds]);
        if(p.generalEvery>0 && this.completedSongs%p.generalEvery===0) this.regularJingles.push([...this.config.generalJingles]);
      }
    }
    const regular=this.regularJingles.shift();
    if(regular) { const j=this.picker.pick(regular.filter(id=>!this.unavailable.has(id))); if(j) return this.emit('jingle',j,now); }
    while(this.manualJingles.length){const manual=this.manualJingles.shift()!;if(!this.unavailable.has(manual))return this.emit('jingle',manual,now);}
    if(this.current!.tracks.every(id=>this.unavailable.has(id)))return null;
    // A partially consumed rotation may wrap into a new shuffled cycle.
    for(let i=0;i<this.current!.tracks.length*2;i++){const id=this.rotation!.next();if(!this.unavailable.has(id))return this.emit('music',id,now);}
    return null;
  }
  finish(token: number, outcome: Outcome, now: Date, playableDurationSeconds?: number): void {
    const item=this.outstanding;
    if(!item || item.token!==token) throw Error('Unknown or stale playback token');
    if(!['completed','failed','skipped'].includes(outcome) || (outcome==='skipped' && item.kind!=='music')) throw Error('Invalid playback outcome');
    if(playableDurationSeconds!==undefined && (item.kind!=='music'||outcome!=='completed'||!Number.isFinite(playableDurationSeconds)||playableDurationSeconds<=0||playableDurationSeconds>item.durationSeconds+0.05)) throw Error('Invalid trimmed music duration');
    if(outcome==='completed' && +now < Date.parse(item.startedAt)+(playableDurationSeconds??item.durationSeconds)*1000-50) throw Error('Premature completion');
    this.time(now);
    if(item.kind==='advert' && outcome==='completed') this.ledger.record({campaignId:item.campaignId!,startedAt:item.startedAt,completedAt:now.toISOString()});
    this.outstanding=undefined;
    if(item.kind==='music' && outcome==='completed') { this.completedSongs++; this.afterSong=true; this.breakAds.clear(); }
    if(item.kind==='intro' && outcome==='failed') { this.introPending=true; this.fault='Programme introduction failed; repair media before retry'; }
    // A failed ad is not billed; the planned post-ad jingle is still mandatory.
    if(item.kind==='jingle' && outcome==='failed') { this.owedJingle=item.assetId; this.fault='Jingle failed; repair media before retry'; }
  }
  adReport(date:string) { return this.ads.report(date); }
}
