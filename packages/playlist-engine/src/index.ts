import type { Playlist, Occurrence } from '../../shared/src/index.js';
export type PlaybackItem = { kind: 'intro' | 'music'; assetId: string; playlistId: string };
export interface RotationState { bag: string[]; last: string | null; cycle: number; order?: string[] }
export class PlaylistRotation {
  private bag: string[] = [];
  private order: string[] = [];
  private last: string | undefined;
  private cycle = 0;
  private readonly playlist: Playlist;
  constructor(playlist: Playlist, private readonly random: () => number = Math.random) {
    if (!playlist.id || !playlist.introJingleId || !playlist.tracks.length || playlist.tracks.some(t => !t) || new Set(playlist.tracks).size !== playlist.tracks.length) throw Error('Playlist requires unique tracks and an intro');
    this.playlist = structuredClone(playlist);
  }
  snapshot(): RotationState { return {bag:[...this.bag],last:this.last??null,cycle:this.cycle,order:[...this.order]}; }
  restore(state: RotationState): void {
    if(!Number.isSafeInteger(state.cycle)||state.cycle<0||new Set(state.bag).size!==state.bag.length||state.bag.some(id=>!this.playlist.tracks.includes(id))||(state.last!==null&&!this.playlist.tracks.includes(state.last))) throw Error('Invalid rotation checkpoint');
    this.bag=[...state.bag]; this.last=state.last??undefined; this.cycle=state.cycle;
    // Legacy checkpoints did not retain their consumed prefix. Recover membership without inventing a historical shuffle order.
    const remaining=new Set(this.bag);
    const order=state.order??(state.cycle?[...this.playlist.tracks.filter(id=>!remaining.has(id)&&id!==state.last),...(state.last?[state.last]:[]),...this.bag]:[]);
    if(new Set(order).size!==order.length||order.some(id=>!this.playlist.tracks.includes(id))||(state.cycle>0&&order.length!==this.playlist.tracks.length))throw Error('Invalid rotation order');
    this.order=[...order];
  }
  get effectiveShuffle(): boolean { return this.playlist.shuffle || this.cycle > 1; }
  next(): string {
    if (!this.bag.length) {
      this.cycle++;
      this.bag = [...this.playlist.tracks];
      if (this.effectiveShuffle) {
        for (let i = this.bag.length - 1; i > 0; i--) {
          const r = this.random();
          if (!(r >= 0 && r < 1)) throw Error('Random source outside [0,1)');
          const j = Math.floor(r * (i + 1));
          [this.bag[i], this.bag[j]] = [this.bag[j]!, this.bag[i]!];
        }
        if (this.bag.length > 1 && this.bag[0] === this.last) [this.bag[0], this.bag[1]] = [this.bag[1]!, this.bag[0]!];
      }
      this.order=[...this.bag];
    }
    this.last = this.bag.shift()!;
    return this.last;
  }
}
export class ProgrammePlanner {
  private currentKey: string | undefined;
  private rotation: PlaylistRotation | undefined;
  private active: Playlist | undefined;
  private readonly playlists: Map<string, Playlist>;
  constructor(playlists: readonly Playlist[], private readonly random: () => number = Math.random) {
    this.playlists = new Map();
    for (const p of playlists) {
      if (this.playlists.has(p.id)) throw Error('Duplicate playlist ID');
      new PlaylistRotation(p, random); // validate configuration
      this.playlists.set(p.id, structuredClone(p));
    }
  }
  // Call only at a safe item boundary, never in the middle of a song.
  next(occurrence: Occurrence | null, fallbackId?: string): PlaybackItem | null {
    const key = occurrence?.key ?? (this.currentKey ?? (fallbackId ? `fallback:${fallbackId}` : undefined));
    const id = occurrence?.playlistId ?? this.active?.id ?? fallbackId;
    if (!key || !id) return null;
    if (key !== this.currentKey) {
      const p = this.playlists.get(id);
      if (!p) throw Error(`Unknown playlist: ${id}`);
      const rotation = new PlaylistRotation(p, this.random);
      this.active = p; this.rotation = rotation; this.currentKey = key;
      return { kind: 'intro', assetId: p.introJingleId, playlistId: p.id };
    }
    return { kind: 'music', assetId: this.rotation!.next(), playlistId: this.active!.id };
  }
}
