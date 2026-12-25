// Client-side ordering guard: applies each sequence number exactly once, in order.
export type Offer = 'applied' | 'duplicate' | 'gap';
export class SequenceGate {
  last: number;
  constructor(last: number) { this.last = last; }
  offer(seq: number): Offer {
    if (seq <= this.last) return 'duplicate';
    if (seq !== this.last + 1) return 'gap';
    this.last = seq;
    return 'applied';
  }
}
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const cap = Math.min(15000, 500 * 2 ** attempt);
  return Math.round(cap / 2 + random() * (cap / 2));
}
