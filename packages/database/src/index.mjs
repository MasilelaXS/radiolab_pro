import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';

const kinds = ['music', 'jingle', 'advert'];
const iso = value => new Date(value).toISOString();
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const digestPattern = /^[a-f0-9]{64}$/;
function dateOnly(value) {
  if (typeof value !== 'string' || !datePattern.test(value) || iso(value + 'T00:00:00Z').slice(0, 10) !== value) throw Error('Invalid local date');
  return value;
}
function dayFormatter(timezone) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return value => { const p = Object.fromEntries(f.formatToParts(new Date(value)).map(x => [x.type, x.value])); return dateOnly(`${p.year}-${p.month}-${p.day}`); };
}
function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw Error(`Missing ${name}`);
  return value;
}
function references(config) {
  return [...(config?.generalJingles??[]),...(config?.playlists??[]).flatMap(p=>[p.introJingleId,...p.tracks,...p.jingles.specialIds]),...(config?.campaigns??[]).map(c=>c.assetId)];
}
function plain(row) { return row ? { ...row } : null; }

export class RadioDatabase {
  #db;
  #localDay;
  #timezone;
  #inTransaction=false;
  constructor(path, timezone = 'Africa/Johannesburg') {
    this.#localDay = dayFormatter(timezone); this.#timezone = timezone;
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      this.#transaction(() => {
        const version = this.#db.prepare('PRAGMA user_version').get().user_version;
        if (version > 6) throw Error('Database was created by a newer application');
        if (version === 0) this.#db.exec(`
          CREATE TABLE station_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
          CREATE TABLE assets (
            id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('music','jingle','advert')),
            sha256 TEXT NOT NULL, filename TEXT NOT NULL UNIQUE, title TEXT NOT NULL, artist TEXT NOT NULL,
            durationSeconds REAL NOT NULL CHECK(durationSeconds>0 AND durationSeconds<=86400),
            bytes INTEGER NOT NULL CHECK(bytes>0), importedAt TEXT NOT NULL, UNIQUE(kind,sha256)
          ) STRICT;
          CREATE TABLE station_config (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body))) STRICT;
          CREATE TABLE ad_plays (campaignId TEXT NOT NULL, startedAt TEXT NOT NULL, completedAt TEXT NOT NULL, localDate TEXT NOT NULL, PRIMARY KEY(campaignId,startedAt)) STRICT;
          CREATE INDEX ad_plays_day ON ad_plays(campaignId,localDate);
          CREATE TABLE playback (
            id TEXT PRIMARY KEY, assetId TEXT NOT NULL REFERENCES assets(id), playlistId TEXT NOT NULL,
            kind TEXT NOT NULL CHECK(kind IN ('music','intro','jingle','advert')), campaignId TEXT,
            startedAt TEXT NOT NULL, completedAt TEXT, outcome TEXT CHECK(outcome IN ('completed','failed','skipped','interrupted')),
            postAdJingleId TEXT REFERENCES assets(id), afterAdId TEXT REFERENCES playback(id), settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN (0,1))
          ) STRICT;
          CREATE UNIQUE INDEX one_open_play ON playback((1)) WHERE outcome IS NULL;
          CREATE INDEX playback_time ON playback(startedAt);
          PRAGMA user_version=1;
        `);
        if (version < 2) this.#db.exec('ALTER TABLE assets ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)); PRAGMA user_version=2;');
        if (version < 3) this.#db.exec('CREATE TABLE automation_state (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)), playbackId TEXT REFERENCES playback(id)) STRICT; PRAGMA user_version=3;');
        if (version < 4) this.#db.exec('CREATE TABLE pending_config (id INTEGER PRIMARY KEY CHECK(id=1), baseRevision INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body))) STRICT; PRAGMA user_version=4;');
        if (version < 5) this.#db.exec('DROP INDEX one_open_play; ALTER TABLE playback ADD COLUMN tail INTEGER NOT NULL DEFAULT 0 CHECK(tail IN (0,1)); CREATE UNIQUE INDEX one_open_play ON playback(tail) WHERE outcome IS NULL; PRAGMA user_version=5;');
        if (version < 6) this.#db.exec('CREATE TABLE media_quarantine (assetId TEXT PRIMARY KEY REFERENCES assets(id), reason TEXT NOT NULL, failedAt TEXT NOT NULL) STRICT; PRAGMA user_version=6;');
        this.#db.prepare('INSERT OR IGNORE INTO station_meta VALUES (?,?)').run('timezone', timezone);
        if (this.#db.prepare('SELECT value FROM station_meta WHERE key=?').get('timezone').value !== timezone) throw Error('Station timezone differs from stored ledger timezone');
      });
    } catch (error) { this.#db.close(); throw error; }
  }
  #transaction(fn) {
    if(this.#inTransaction) return fn();
    this.#db.exec('BEGIN IMMEDIATE'); this.#inTransaction=true;
    try { const result = fn(); this.#db.exec('COMMIT'); return result; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
    finally { this.#inTransaction=false; }
  }
  atomic(fn) { return this.#transaction(fn); }
  loadAutomation() {
    const row=this.#db.prepare('SELECT owner,revision,body,playbackId FROM automation_state WHERE id=1').get();
    return row?{owner:row.owner,revision:row.revision,checkpoint:JSON.parse(row.body),playbackId:row.playbackId}:null;
  }
  saveAutomation(owner, revision, checkpoint, playbackId) {
    this.#db.prepare('INSERT INTO automation_state VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,revision=excluded.revision,body=excluded.body,playbackId=excluded.playbackId').run(owner,revision,JSON.stringify(checkpoint),playbackId);
  }
  resetAutomation(owner) {
    return this.#transaction(()=>{
      const state=this.loadAutomation();
      if(!state||state.owner!==owner||state.playbackId||this.pendingJingle()||state.checkpoint.owedJingle||this.loadPending()) throw Error('Cannot reset active or obligated automation');
      this.#db.exec('DELETE FROM automation_state WHERE id=1');
    });
  }
  quarantineAsset(id, reason, now=new Date()) {
    required(reason,'quarantine reason');
    this.#db.prepare('INSERT INTO media_quarantine VALUES(?,?,?) ON CONFLICT(assetId) DO UPDATE SET reason=excluded.reason,failedAt=excluded.failedAt').run(id,reason.slice(0,2048),iso(now));
  }
  quarantinedAssets() { return this.#db.prepare('SELECT * FROM media_quarantine ORDER BY assetId').all().map(plain); }
  clearQuarantine(id) {
    return this.#transaction(()=>{
      if(!this.#db.prepare('DELETE FROM media_quarantine WHERE assetId=?').run(id).changes) throw Error('Asset is not quarantined');
      const state=this.loadAutomation(),station=this.loadStation();
      const cp=state?.checkpoint;
      const intro=station?.config.playlists.find(p=>p.id===cp?.playlistId)?.introJingleId;
      if(cp?.fault&&!state.playbackId&&(cp.owedJingle===id||cp.introPending&&intro===id)) this.saveAutomation(state.owner,state.revision,{...cp,fault:null},null);
    });
  }
  close() { this.#db.close(); }
  addAsset(asset) {
    const { kind, sha256, filename, title, artist, durationSeconds, bytes } = asset;
    if (!kinds.includes(kind) || !digestPattern.test(sha256) || !new RegExp(`^${kind}-${sha256}\\.[a-z0-9]+$`).test(filename) || !Number.isFinite(durationSeconds) || durationSeconds<=0 || durationSeconds>86400 || !Number.isSafeInteger(bytes) || bytes<=0 || typeof artist!=='string') throw Error('Invalid asset metadata');
    required(title, 'title');
    return this.#transaction(() => {
      const existing = this.findAsset(kind, sha256); if (existing) return existing;
      const id = randomUUID();
      this.#db.prepare('INSERT INTO assets(id,kind,sha256,filename,title,artist,durationSeconds,bytes,importedAt) VALUES (?,?,?,?,?,?,?,?,?)').run(id,kind,sha256,filename,title,artist,durationSeconds,bytes,new Date().toISOString());
      return this.getAsset(id);
    });
  }
  findAsset(kind, sha256) { return plain(this.#db.prepare('SELECT * FROM assets WHERE kind=? AND sha256=?').get(kind,sha256)); }
  getAsset(id) { return plain(this.#db.prepare('SELECT * FROM assets WHERE id=?').get(id)); }
  getAssetsByIds(ids) {
    if(!Array.isArray(ids)||ids.length>10000||ids.some(id=>typeof id!=='string'))throw Error('Invalid asset IDs');
    return this.#db.prepare('SELECT * FROM assets WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)).map(plain);
  }
  listAssets({ kind = null, search = '', limit = 100, offset = 0, includeArchived = false } = {}) {
    if (typeof includeArchived !== 'boolean' || kind !== null && !kinds.includes(kind) || typeof search !== 'string' || !Number.isSafeInteger(limit) || limit<1 || limit>500 || !Number.isSafeInteger(offset) || offset<0) throw Error('Invalid library query');
    return this.#db.prepare('SELECT * FROM assets WHERE (?=1 OR archived=0) AND (? IS NULL OR kind=?) AND (instr(lower(title),lower(?))>0 OR instr(lower(artist),lower(?))>0 OR ?=\'\') ORDER BY title COLLATE NOCASE,id LIMIT ? OFFSET ?').all(Number(includeArchived),kind,kind,search,search,search,limit,offset).map(plain);
  }
  editAsset(id, { title, artist }) {
    required(title, 'title');
    if (typeof artist !== 'string' || title.length > 512 || artist.length > 512) throw Error('Invalid metadata');
    if (!this.#db.prepare('UPDATE assets SET title=?,artist=? WHERE id=?').run(title.trim(),artist.trim(),id).changes) throw Error('Unknown asset');
    return this.getAsset(id);
  }
  archiveAsset(id) {
    return this.#transaction(() => {
      const asset=this.getAsset(id); if(!asset) throw Error('Unknown asset');
      const config=this.loadStation()?.config;
      const refs=[...references(config),...references(this.loadPending()?.config)];
      const state=this.loadAutomation()?.checkpoint;
      if(state && (state.manualJingles.includes(id)||state.owedJingle===id||state.regularJingles.flat().includes(id))) throw Error('Asset is queued by automation');
      if(refs.includes(id)) throw Error('Asset is referenced by station configuration');
      if(this.#db.prepare("SELECT 1 FROM playback WHERE (outcome IS NULL AND assetId=?) OR (kind='advert' AND settled=0 AND postAdJingleId=?) LIMIT 1").get(id,id)) throw Error('Asset has an active playback or jingle obligation');
      this.#db.prepare('UPDATE assets SET archived=1 WHERE id=?').run(id);
      return this.getAsset(id);
    });
  }
  restoreAsset(id) {
    if(!this.#db.prepare('UPDATE assets SET archived=0 WHERE id=?').run(id).changes) throw Error('Unknown asset');
    return this.getAsset(id);
  }
  backupTo(path) {
    this.#db.prepare('VACUUM INTO ?').run(path);
  }
  #engineAssets() { return this.#db.prepare('SELECT id,kind,durationSeconds FROM assets WHERE archived=0').all().map(plain); }
  loadStation() {
    const row = this.#db.prepare('SELECT revision,body FROM station_config WHERE id=1').get();
    return row ? { revision: row.revision, config: { ...JSON.parse(row.body), assets: this.#engineAssets() } } : null;
  }
  saveStation(config, expectedRevision, validate) {
    if (typeof validate !== 'function' || config.timezone !== this.#timezone) throw Error('Station validator and matching timezone required');
    return this.#transaction(() => {
      if(this.loadAutomation()) throw Error('Reset automation before changing station configuration');
      if(this.loadPending()) throw Error('Cancel pending configuration first');
      const revision = this.loadStation()?.revision ?? 0;
      if (revision !== expectedRevision) throw Error('Station configuration changed; reload before saving');
      const { assets: _ignored, ...body } = config;
      const clean = JSON.parse(JSON.stringify(body));
      validate({ ...clean, assets: this.#engineAssets() });
      this.#db.prepare('INSERT INTO station_config VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body').run(revision+1,JSON.stringify(clean));
      return this.loadStation();
    });
  }
  // A deferred read transaction gives a consistent snapshot without acquiring a writer lock.
  configurationView() {
    if(this.#inTransaction){const active=this.loadStation(),pending=this.loadPending();return {revision:active?.revision??0,activeConfig:active?.config,config:pending?.config??active?.config,pending:!!pending,editToken:pending?.editToken??null,checkpoint:this.loadAutomation()?.checkpoint??null};}
    this.#db.exec('BEGIN');this.#inTransaction=true;
    try{const view=this.configurationView();this.#db.exec('COMMIT');return view;}
    catch(error){this.#db.exec('ROLLBACK');throw error;}finally{this.#inTransaction=false;}
  }
  configurationStamp() {
    const saved=this.#db.prepare('SELECT revision FROM station_config WHERE id=1').get();
    const pending=this.#db.prepare('SELECT body FROM pending_config WHERE id=1').get();
    return String(saved?.revision??0)+':'+(pending?createHash('sha256').update(pending.body).digest('hex'):'');
  }
  loadPending() {
    const row=this.#db.prepare('SELECT baseRevision,body FROM pending_config WHERE id=1').get();
    return row?{baseRevision:row.baseRevision,editToken:createHash('sha256').update(row.body).digest('hex'),config:{...JSON.parse(row.body),assets:this.#engineAssets()}}:null;
  }
  // Commit configuration and reconcile the runtime checkpoint in one transaction.
  // Only the in-flight audio item is retained; playlist membership never waits for playout.
  commitStation(config, expectedRevision, validate, editToken, migrate) {
    if(typeof validate!=='function'||typeof migrate!=='function'||config.timezone!==this.#timezone) throw Error('Station validator and matching timezone required');
    return this.#transaction(()=>{
      const station=this.loadStation(), state=this.loadAutomation(), pending=this.loadPending();
      const revision=station?.revision??0;
      if(revision!==expectedRevision) throw Error('Station configuration changed; reload before saving');
      if(pending?pending.baseRevision!==revision||pending.editToken!==editToken:editToken!=null) throw Error('Pending configuration changed; reload before saving');
      const {assets:_ignored,...body}=config;
      const clean=JSON.parse(JSON.stringify(body)), next={...clean,assets:this.#engineAssets()};
      validate(next);
      let checkpoint=null;
      if(state){
        if(!station||state.revision!==revision) throw Error('Checkpoint configuration revision mismatch');
        const cp=state.checkpoint, active=cp.playlistId;
        if(active&&!clean.playlists.some(p=>p.id===active)){
          if(!clean.fallbackId) throw Error('Removing active playlist requires a fallback');
          if(state.playbackId||cp.outstanding||cp.owedJingle||cp.fault||this.pendingJingle()||this.openPlayback()||this.openTail()) throw Error('Cannot remove the active programme while audio or a protected obligation is outstanding');
        }
        checkpoint=migrate(station.config,next,cp);
      }
      this.#db.prepare('INSERT INTO station_config VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body').run(revision+1,JSON.stringify(clean));
      if(state)this.saveAutomation(state.owner,revision+1,checkpoint,state.playbackId);
      if(pending)this.#db.exec('DELETE FROM pending_config');
      return {pending:false,...this.loadStation()};
    });
  }
  // Upgrade old staged edits without dropping them. A legacy removal of the
  // current programme must still wait for its protected audio to finish.
  promoteLegacyPending(validate,migrate) {
    return this.#transaction(()=>{
      const pending=this.loadPending();if(!pending)return false;
      const state=this.loadAutomation(),cp=state?.checkpoint;
      if(cp?.playlistId&&!pending.config.playlists.some(p=>p.id===cp.playlistId)&&
        (state.playbackId||cp.outstanding||cp.owedJingle||cp.fault||this.pendingJingle()||this.openPlayback()||this.openTail()))return false;
      this.commitStation(pending.config,pending.baseRevision,validate,pending.editToken,migrate);
      return true;
    });
  }
  stageStation(config, expectedRevision, validate, editToken=null) {
    if(typeof validate!=='function'||config.timezone!==this.#timezone) throw Error('Station validator and matching timezone required');
    return this.#transaction(()=>{
      const station=this.loadStation(), state=this.loadAutomation();
      if(!state) return {pending:false,...this.saveStation(config,expectedRevision,validate)};
      if(!station||station.revision!==expectedRevision) throw Error('Station configuration changed; reload before saving');
      const pending=this.loadPending();
      if(pending?pending.editToken!==editToken:editToken!==null)throw Error('Pending configuration changed; reload before saving');
      const {assets:_ignored,...body}=config;
      const clean=JSON.parse(JSON.stringify(body));
      validate({...clean,assets:this.#engineAssets()});
      const active=state.checkpoint.playlistId;
      if(active&&!clean.playlists.some(p=>p.id===active)&&!clean.fallbackId) throw Error('Removing active playlist requires a fallback');
      this.#db.prepare('INSERT INTO pending_config VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET baseRevision=excluded.baseRevision,body=excluded.body').run(expectedRevision,JSON.stringify(clean));
      return {pending:true,baseRevision:expectedRevision};
    });
  }
  cancelPending(expectedRevision) {
    return this.#transaction(()=>{
      const pending=this.loadPending();
      if(!pending||pending.baseRevision!==expectedRevision) throw Error('No matching pending configuration');
      this.#db.exec('DELETE FROM pending_config');
    });
  }
  applyPending(owner, migrate) {
    return this.#transaction(()=>{
      const pending=this.loadPending(); if(!pending) return false;
      const state=this.loadAutomation(), station=this.loadStation();
      if(!state||!station||state.owner!==owner||state.revision!==station.revision||pending.baseRevision!==station.revision) throw Error('Stale configuration or owner');
      if(state.playbackId||state.checkpoint.outstanding||state.checkpoint.owedJingle||state.checkpoint.fault||this.pendingJingle()||this.openPlayback()) return false;
      const checkpoint=migrate(station.config,pending.config,state.checkpoint);
      const {assets:_ignored,...body}=pending.config;
      const revision=station.revision+1;
      this.#db.prepare('UPDATE station_config SET revision=?,body=? WHERE id=1').run(revision,JSON.stringify(body));
      this.saveAutomation(owner,revision,checkpoint,null);
      this.#db.exec('DELETE FROM pending_config');
      return true;
    });
  }
  count(campaignId, date) { return this.#db.prepare('SELECT count(*) AS n FROM ad_plays WHERE campaignId=? AND localDate=?').get(campaignId,dateOnly(date)).n; }
  record({ campaignId, startedAt, completedAt }) {
    required(campaignId, 'campaign ID'); const start=iso(startedAt), end=iso(completedAt);
    if (end <= start) throw Error('Invalid ad playback interval');
    const result=this.#db.prepare('INSERT OR IGNORE INTO ad_plays VALUES (?,?,?,?)').run(campaignId,start,end,this.#localDay(start));
    if (!result.changes && this.#db.prepare('SELECT completedAt FROM ad_plays WHERE campaignId=? AND startedAt=?').get(campaignId,start).completedAt!==end) throw Error('Conflicting ad completion');
  }
  openPlayback() { return plain(this.#db.prepare("SELECT id FROM playback WHERE outcome IS NULL AND tail=0").get()); }
  openTail() { return plain(this.#db.prepare("SELECT * FROM playback WHERE outcome IS NULL AND tail=1").get()); }
  beginOverlap(outgoingId, item) {
    return this.#transaction(()=>{
      const old=this.#db.prepare("SELECT * FROM playback WHERE id=? AND outcome IS NULL AND tail=0").get(outgoingId);
      if(!old||old.kind!=='music'||item.kind!=='music'||old.playlistId!==item.playlistId||old.assetId===item.assetId||this.openTail()||this.pendingJingle()) throw Error('Invalid music overlap');
      this.#db.prepare('UPDATE playback SET tail=1 WHERE id=?').run(outgoingId);
      return this.beginPlayback(item,{overlap:true});
    });
  }
  pendingJingle() { return plain(this.#db.prepare("SELECT id,postAdJingleId FROM playback WHERE kind='advert' AND outcome IS NOT NULL AND settled=0 ORDER BY startedAt LIMIT 1").get()); }
  beginPlayback(item, { postAdJingleId = null, afterAdId = null, overlap = false } = {}) {
    return this.#transaction(() => {
      const asset=this.getAsset(item.assetId), kind=item.kind;
      if(this.openTail()&&(!overlap||kind!=='music')) throw Error('An outgoing song is still active');
      if (!asset || asset.archived || asset.kind!==(kind==='intro'?'jingle':kind)) throw Error('Unknown or incompatible playback asset');
      required(item.playlistId,'playlist ID');
      if (kind==='advert') { required(item.campaignId,'campaign ID'); if(this.getAsset(postAdJingleId)?.kind!=='jingle' || this.getAsset(postAdJingleId)?.archived) throw Error('Advert requires a post-ad jingle'); }
      else if (postAdJingleId!==null || item.campaignId!=null) throw Error('Unexpected ad fields');
      const owed=this.pendingJingle();
      if (owed ? kind!=='jingle' || afterAdId!==owed.id || item.assetId!==owed.postAdJingleId : afterAdId!==null) throw Error('Outstanding post-ad jingle must play next');
      const id=randomUUID();
      this.#db.prepare('INSERT INTO playback(id,assetId,playlistId,kind,campaignId,startedAt,postAdJingleId,afterAdId) VALUES(?,?,?,?,?,?,?,?)').run(id,item.assetId,item.playlistId,kind,item.campaignId??null,iso(item.startedAt),postAdJingleId,afterAdId);
      return id;
    });
  }
  finishPlayback(id, outcome, endedAt, playableDurationSeconds) {
    if (!['completed','failed','skipped','interrupted'].includes(outcome)) throw Error('Invalid playback outcome');
    return this.#transaction(() => {
      const p=this.#db.prepare('SELECT * FROM playback WHERE id=?').get(id); if(!p) throw Error('Unknown playback ID');
      const end=iso(endedAt);
      if (p.outcome!==null) { if(p.outcome===outcome && p.completedAt===end) return; throw Error('Playback already finalised'); }
      if(end<p.startedAt || (outcome==='skipped' && p.kind!=='music')) throw Error('Invalid playback completion');
      const duration=this.getAsset(p.assetId).durationSeconds;
      if(playableDurationSeconds!==undefined&&(p.kind!=='music'||outcome!=='completed'||!Number.isFinite(playableDurationSeconds)||playableDurationSeconds<=0||playableDurationSeconds>duration+0.05))throw Error('Invalid trimmed music duration');
      if(outcome==='completed' && Date.parse(end)<Date.parse(p.startedAt)+(playableDurationSeconds??duration)*1000-50) throw Error('Premature completion');
      this.#db.prepare('UPDATE playback SET outcome=?,completedAt=? WHERE id=?').run(outcome,end,id);
      if(p.kind==='advert' && outcome==='completed') this.record({campaignId:p.campaignId,startedAt:p.startedAt,completedAt:end});
      if(p.afterAdId && outcome==='completed') this.#db.prepare('UPDATE playback SET settled=1 WHERE id=?').run(p.afterAdId);
    });
  }
  recoverInterrupted(now = new Date()) {
    for(const open of this.#db.prepare('SELECT id,startedAt FROM playback WHERE outcome IS NULL').all()) this.finishPlayback(open.id,'interrupted',new Date(Math.max(+new Date(now),Date.parse(open.startedAt))));
    return this.pendingJingle();
  }
  history(limit=100, offset=0) {
    if(!Number.isSafeInteger(limit)||limit<1||limit>500||!Number.isSafeInteger(offset)||offset<0) throw Error('Invalid history query');
    return this.#db.prepare('SELECT * FROM playback ORDER BY startedAt DESC,id LIMIT ? OFFSET ?').all(limit,offset).map(plain);
  }
}
