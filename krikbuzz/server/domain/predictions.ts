import { BUCKETS, type Bucket, type OverRef } from '../../shared/types.ts';

export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

export function pointsFor(picked: Bucket, actual: Bucket): 0 | 3 | 10 {
  const gap = Math.abs(BUCKETS.indexOf(picked) - BUCKETS.indexOf(actual));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}

/** The next over that has not yet had a delivery. */
export function eligibleOver(s: { cycle: number; innings: 1 | 2; legalBalls: number; deliveriesInOver: number; complete: boolean }, maxOvers: number): OverRef | null {
  // deliveriesInOver is reset when an over completes, so it is > 0 only while an over is open.
  const current = Math.floor(s.legalBalls / 6) + 1;
  const next = s.deliveriesInOver > 0 ? current + 1 : current;
  if (!s.complete && next <= maxOvers) return { cycle: s.cycle, innings: s.innings, over: next };
  return s.innings === 1 ? { cycle: s.cycle, innings: 2, over: 1 } : null;
}
