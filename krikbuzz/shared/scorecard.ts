// Pure derivations from an ordered list of deliveries. Used by the server (Ask, summaries)
// and by the browser, so initial load and reconnect produce the same scoreboard.
import type { Ball, Player } from './types.ts';

export interface BatterLine { id: string; name: string; runs: number; balls: number; fours: number; sixes: number; out: string | null; strikeRate: number }
export interface BowlerLine { id: string; name: string; legalBalls: number; overs: string; runs: number; wickets: number; wides: number; noballs: number; maidens: number; economy: number }
export interface InningsCard {
  innings: 1 | 2; battingTeam: string; runs: number; wickets: number; legalBalls: number; overs: string; runRate: number; target: number | null;
  batters: BatterLine[]; bowlers: BowlerLine[];
  extras: { wides: number; noballs: number; total: number };
  fours: number; sixes: number;
  fallOfWickets: { wicket: number; runs: number; overs: string; player: string }[];
  partnership: { runs: number; balls: number; batters: string[] };
  overRuns: { over: number; runs: number; wickets: number; legalBalls: number }[];
  complete: boolean;
}

export const formatOvers = (legal: number): string => `${Math.floor(legal / 6)}.${legal % 6}`;
export const rate = (runs: number, legal: number): number => (legal ? Math.round((runs * 600) / legal) / 100 : 0);
export const ballRuns = (b: Ball): number => b.runsBat + b.extras;

export function buildInnings(balls: Ball[]): InningsCard | null {
  const first = balls[0];
  if (!first) return null;
  const bat = new Map<string, BatterLine>();
  const bowl = new Map<string, BowlerLine>();
  const overs = new Map<number, { over: number; runs: number; wickets: number; legalBalls: number; bowlerRuns: number; bowlerId: string }>();
  const batter = (p: Player): BatterLine => {
    let l = bat.get(p.id);
    if (!l) bat.set(p.id, (l = { id: p.id, name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, strikeRate: 0 }));
    return l;
  };
  let wides = 0, noballs = 0, fours = 0, sixes = 0;
  let pRuns = 0, pBalls = 0;
  const fow: InningsCard['fallOfWickets'] = [];
  for (const b of balls) {
    const s = batter(b.striker);
    batter(b.nonStriker);
    let w = bowl.get(b.bowler.id);
    if (!w) bowl.set(b.bowler.id, (w = { id: b.bowler.id, name: b.bowler.name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, wides: 0, noballs: 0, maidens: 0, economy: 0 }));
    s.runs += b.runsBat;
    if (b.extraType !== 'wide') s.balls++;
    if (b.runsBat === 4) { s.fours++; fours++; }
    if (b.runsBat === 6) { s.sixes++; sixes++; }
    w.runs += ballRuns(b);
    if (b.legal) w.legalBalls++;
    if (b.extraType === 'wide') { wides += b.extras; w.wides += b.extras; }
    if (b.extraType === 'noball') { noballs += b.extras; w.noballs += b.extras; }
    let o = overs.get(b.over);
    if (!o) overs.set(b.over, (o = { over: b.over, runs: 0, wickets: 0, legalBalls: 0, bowlerRuns: 0, bowlerId: b.bowler.id }));
    o.runs += ballRuns(b);
    o.bowlerRuns += ballRuns(b);
    if (b.legal) o.legalBalls++;
    pRuns += ballRuns(b);
    if (b.extraType !== 'wide') pBalls++;
    if (b.wicket) {
      o.wickets++;
      batter(b.wicket.player).out = b.wicket.type === 'run_out' ? 'run out' : `${b.wicket.type} b ${b.bowler.name}`;
      if (b.wicket.type !== 'run_out') w.wickets++;
      fow.push({ wicket: b.score.wickets, runs: b.score.runs, overs: b.score.overs, player: b.wicket.player.name });
      pRuns = 0; pBalls = 0;
    }
  }
  for (const o of overs.values()) {
    const w = bowl.get(o.bowlerId);
    if (w && o.legalBalls === 6 && o.bowlerRuns === 0) w.maidens++;
  }
  const last = balls[balls.length - 1]!;
  const out = new Set(balls.filter((b) => b.wicket).map((b) => b.wicket!.player.id));
  // crease already names the incoming batter after a wicket.
  const atCrease = (last.crease.length ? last.crease : [last.striker, last.nonStriker]).filter((p) => !out.has(p.id)).map((p) => p.name);
  return {
    innings: first.innings, battingTeam: first.battingTeam,
    runs: last.score.runs, wickets: last.score.wickets, legalBalls: last.score.legalBalls,
    overs: last.score.overs, runRate: last.score.runRate, target: last.score.target,
    batters: [...bat.values()].map((l) => ({ ...l, strikeRate: l.balls ? Math.round((l.runs * 10000) / l.balls) / 100 : 0 })),
    bowlers: [...bowl.values()].map((l) => ({ ...l, overs: formatOvers(l.legalBalls), economy: rate(l.runs, l.legalBalls) })),
    extras: { wides, noballs, total: wides + noballs },
    fours, sixes, fallOfWickets: fow,
    partnership: { runs: pRuns, balls: pBalls, batters: atCrease },
    overRuns: [...overs.values()].map(({ over, runs, wickets, legalBalls }) => ({ over, runs, wickets, legalBalls })),
    complete: last.inningsComplete,
  };
}

export function buildCards(balls: Ball[]): InningsCard[] {
  return ([1, 2] as const).map((n) => buildInnings(balls.filter((b) => b.innings === n))).filter((c): c is InningsCard => c !== null);
}

/** Which over is open for predictions after this delivery; null during the last over of a match. Mirrors the server's rule, which stays authoritative. */
export function eligibleAfter(b: Ball, maxOvers: number): { cycle: number; innings: 1 | 2; over: number } | null {
  if (b.inningsComplete) return b.innings === 1 ? { cycle: b.cycle, innings: 2, over: 1 } : { cycle: b.cycle + 1, innings: 1, over: 1 };
  const overDone = b.legal && b.score.legalBalls % 6 === 0;
  const next = overDone ? b.score.legalBalls / 6 + 1 : b.over + 1;
  if (next <= maxOvers) return { cycle: b.cycle, innings: b.innings, over: next };
  return b.innings === 1 ? { cycle: b.cycle, innings: 2, over: 1 } : null;
}
