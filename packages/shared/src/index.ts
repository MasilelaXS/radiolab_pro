export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // Sunday = 0
export type Slot = {
  id: string; playlistId: string; start: string; end: string;
} & ({ kind: 'weekly'; days: readonly Weekday[] } | { kind: 'date'; date: string });
export interface Playlist {
  id: string;
  tracks: readonly string[];
  shuffle: boolean;
  introJingleId: string;
}
export interface Occurrence { slotId: string; playlistId: string; date: string; key: string }
