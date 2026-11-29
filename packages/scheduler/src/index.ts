import type { Slot, Occurrence } from '../../shared/src/index.js';
const DAY = 1440;
export function minute(time: string): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error(`Invalid time: ${time}`);
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}
function dayNumber(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error(`Invalid date: ${date}`);
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date) throw Error(`Invalid date: ${date}`);
  return t / 86400000;
}
function dateString(day: number): string { return new Date(day * 86400000).toISOString().slice(0, 10); }
function weekday(day: number): number { return new Date(day * 86400000).getUTCDay(); }
function interval(slot: Slot, day: number): [number, number] {
  const start = minute(slot.start), end = minute(slot.end);
  return [day * DAY + start, day * DAY + start + ((end - start + DAY) % DAY || DAY)];
}
function matches(slot: Slot, day: number): boolean {
  return slot.kind === 'date' ? dayNumber(slot.date) === day : slot.days.some(d => d === weekday(day));
}
function overlaps(a: [number, number], b: [number, number]): boolean { return a[0] < b[1] && b[0] < a[1]; }
export function validateSchedule(slots: readonly Slot[]): void {
  const ids = new Set<string>();
  const weekly: [number, number][] = [], dated: [number, number][] = [];
  for (const slot of slots) {
    if (!slot.id || !slot.playlistId || ids.has(slot.id)) throw Error('Missing or duplicate slot ID');
    ids.add(slot.id); minute(slot.start); minute(slot.end);
    if (slot.kind === 'date') dated.push(interval(slot, dayNumber(slot.date)));
    else {
      if (!slot.days.length || new Set(slot.days).size !== slot.days.length || slot.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw Error('Invalid weekdays');
      // Two weeks detect recurring overlaps, including Saturday-to-Sunday wrap.
      for (let day = 3; day < 17; day++) if (matches(slot, day)) weekly.push(interval(slot, day));
    }
  }
  for (const group of [weekly, dated]) {
    group.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < group.length; i++) if (overlaps(group[i - 1]!, group[i]!)) throw Error('Overlapping slots of equal priority');
  }
}
export class Scheduler {
  private readonly slots: readonly Slot[];
  private readonly formatter: Intl.DateTimeFormat;
  constructor(slots: readonly Slot[], timezone = 'Africa/Johannesburg') {
    validateSchedule(slots);
    this.slots = structuredClone(slots);
    this.formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }
  resolve(now: Date): Occurrence | null {
    const p = Object.fromEntries(this.formatter.formatToParts(now).map(x => [x.type, x.value]));
    const day = dayNumber(`${p.year}-${p.month}-${p.day}`);
    const t = day * DAY + minute(`${p.hour}:${p.minute}`);
    let best: { slot: Slot; day: number } | undefined;
    for (const slot of this.slots) for (const d of [day, day - 1]) {
      if (!matches(slot, d)) continue;
      const [start, end] = interval(slot, d);
      if (start <= t && t < end && (!best || (slot.kind === 'date' && best.slot.kind !== 'date'))) best = { slot, day: d };
    }
    if (!best) return null;
    const date = dateString(best.day);
    return { slotId: best.slot.id, playlistId: best.slot.playlistId, date, key: `${best.slot.id}@${date}` };
  }
  // Predict a handover at any minute boundary through the natural end of a song.
  willHandover(start: Date, durationSeconds: number, currentKey: string): boolean {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 86400) throw Error('Invalid track duration');
    const end = start.getTime() + durationSeconds * 1000;
    for (let t = (Math.floor(start.getTime() / 60000) + 1) * 60000; t <= end; t += 60000) {
      const active = this.resolve(new Date(t));
      if (active && active.key !== currentKey) return true;
    }
    return false;
  }
}
