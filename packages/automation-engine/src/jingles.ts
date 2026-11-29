export interface JinglePolicy {
  generalEvery: number;
  specialEvery: number;
  specialIds: readonly string[];
}
export class JinglePicker {
  private last: string | undefined;
  constructor(private readonly random: ()=>number = Math.random) {}
  snapshot(): string | null { return this.last??null; }
  restore(last: string | null): void { this.last=last??undefined; }
  pick(ids: readonly string[]): string | undefined {
    const unique=[...new Set(ids)];
    const candidates=unique.length>1 ? unique.filter(id=>id!==this.last) : unique;
    if(!candidates.length) return undefined;
    const r=this.random(); if(!(r>=0 && r<1)) throw Error('Invalid random source');
    this.last=candidates[Math.floor(r*candidates.length)]!;
    return this.last;
  }
}
