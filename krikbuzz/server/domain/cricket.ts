// Pure cricket rules: no I/O. State in, delivery in, new state and facts out.
import type { ExtraType, Player, ScoreSnapshot, Team, WicketType } from '../../shared/types.ts';
import { formatOvers, rate } from '../../shared/scorecard.ts';

export interface EngineState {
  cycle: number; innings: 1 | 2; battingIdx: 0 | 1;
  runs: number; wickets: number; legalBalls: number; deliveriesInOver: number;
  strikerId: string; nonStrikerId: string; nextBatter: number;
  bowlerId: string; prevBowlerId: string | null; bowlerOvers: Record<string, number>;
  firstInnings: number | null; complete: boolean;
}

export interface Delivery {
  runsBat: number;
  /** Total extra runs including the one-run penalty. */
  extras: number;
  extraType: ExtraType;
  wicket: WicketType | null;
}

export interface Applied {
  state: EngineState;
  over: number; ball: number; legal: boolean;
  striker: Player; nonStriker: Player; bowler: Player; out: Player | null;
  score: ScoreSnapshot;
  overComplete: boolean; inningsComplete: boolean;
}

const BOWLER_SLOTS = [6, 7, 8, 9, 10];

export function newInnings(teams: [Team, Team], cycle: number, innings: 1 | 2, firstInnings: number | null): EngineState {
  const battingIdx = ((cycle + innings) % 2) as 0 | 1;
  const bat = teams[battingIdx].players;
  const field = teams[1 - battingIdx]!.players;
  return {
    cycle, innings, battingIdx, runs: 0, wickets: 0, legalBalls: 0, deliveriesInOver: 0,
    strikerId: bat[0]!.id, nonStrikerId: bat[1]!.id, nextBatter: 2,
    bowlerId: field[BOWLER_SLOTS[0]!]!.id, prevBowlerId: null, bowlerOvers: {},
    firstInnings, complete: false,
  };
}

export function validateDelivery(d: Delivery): void {
  const int = (n: number) => Number.isInteger(n) && n >= 0 && n <= 7;
  if (!int(d.runsBat) || !int(d.extras)) throw new Error('runs out of range');
  if (d.extraType === null && d.extras !== 0) throw new Error('extras need an extra type');
  if (d.extraType !== null && d.extras < 1) throw new Error('wide and no-ball carry a penalty run');
  if (d.extraType === 'wide' && d.runsBat !== 0) throw new Error('no runs off the bat on a wide');
  if (d.extraType === 'wide' && d.wicket && d.wicket !== 'run_out' && d.wicket !== 'stumped') throw new Error('invalid dismissal on a wide');
  if (d.extraType === 'noball' && d.wicket && d.wicket !== 'run_out') throw new Error('only run out on a no-ball');
  if (d.wicket && d.wicket !== 'run_out' && d.runsBat !== 0) throw new Error('no runs off the bat on this dismissal');
}

export function applyDelivery(prev: EngineState, d: Delivery, teams: [Team, Team], maxOvers: number): Applied {
  if (prev.complete) throw new Error('innings is complete');
  validateDelivery(d);
  const s: EngineState = { ...prev, bowlerOvers: { ...prev.bowlerOvers } };
  const bat = teams[s.battingIdx].players;
  const field = teams[1 - s.battingIdx]!.players;
  const find = (list: Player[], id: string) => list.find((p) => p.id === id)!;
  const striker = find(bat, s.strikerId);
  const nonStriker = find(bat, s.nonStrikerId);
  const bowler = find(field, s.bowlerId);
  const legal = d.extraType === null;
  const over = Math.floor(s.legalBalls / 6) + 1;
  s.deliveriesInOver++;
  const ball = s.deliveriesInOver;
  s.runs += d.runsBat + d.extras;
  if (legal) s.legalBalls++;

  // Runs physically run decide the strike; the penalty run is not run.
  const ran = d.extraType === null ? d.runsBat : d.runsBat + d.extras - 1;
  if (ran % 2 === 1) [s.strikerId, s.nonStrikerId] = [s.nonStrikerId, s.strikerId];

  let out: Player | null = null;
  if (d.wicket) {
    out = striker;
    s.wickets++;
    if (s.wickets < 10) {
      // Documented simplification: the incoming batter takes the dismissed batter's end.
      const incoming = bat[s.nextBatter++]!;
      if (s.strikerId === out.id) s.strikerId = incoming.id;
      else s.nonStrikerId = incoming.id;
    }
  }

  const overComplete = legal && s.legalBalls % 6 === 0;
  const chased = s.innings === 2 && s.firstInnings !== null && s.runs > s.firstInnings;
  s.complete = s.wickets >= 10 || s.legalBalls >= maxOvers * 6 || chased;

  if (overComplete && !s.complete) {
    [s.strikerId, s.nonStrikerId] = [s.nonStrikerId, s.strikerId];
    s.deliveriesInOver = 0;
    s.bowlerOvers[s.bowlerId] = (s.bowlerOvers[s.bowlerId] ?? 0) + 1;
    s.prevBowlerId = s.bowlerId;
    const quota = Math.ceil(maxOvers / BOWLER_SLOTS.length);
    const next = BOWLER_SLOTS.map((i) => field[i]!.id)
      .filter((id) => id !== s.prevBowlerId && (s.bowlerOvers[id] ?? 0) < quota)
      .sort((a, b) => (s.bowlerOvers[a] ?? 0) - (s.bowlerOvers[b] ?? 0))[0];
    s.bowlerId = next ?? field[BOWLER_SLOTS[0]!]!.id;
  }

  return {
    state: s, over, ball, legal, striker, nonStriker, bowler, out,
    overComplete, inningsComplete: s.complete,
    score: {
      runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls, overs: formatOvers(s.legalBalls),
      runRate: rate(s.runs, s.legalBalls), target: s.firstInnings === null ? null : s.firstInnings + 1,
    },
  };
}

export function resultText(teams: [Team, Team], s: EngineState): string {
  const chasing = teams[s.battingIdx].name;
  const defending = teams[1 - s.battingIdx]!.name;
  const first = s.firstInnings ?? 0;
  if (s.runs > first) return `${chasing} won by ${10 - s.wickets} wicket${10 - s.wickets === 1 ? '' : 's'}`;
  if (s.runs === first) return 'Match tied';
  return `${defending} won by ${first - s.runs} run${first - s.runs === 1 ? '' : 's'}`;
}

export function simulateDelivery(random: () => number = Math.random): Delivery {
  const r = random() * 100;
  const d = (runsBat: number, extras = 0, extraType: ExtraType = null, wicket: WicketType | null = null): Delivery => ({ runsBat, extras, extraType, wicket });
  if (r < 31) return d(0);
  if (r < 61) return d(1);
  if (r < 69) return d(2);
  if (r < 70) return d(3);
  if (r < 82) return d(4);
  if (r < 89) return d(6);
  if (r < 92.5) return d(0, random() < 0.9 ? 1 : 2, 'wide');
  if (r < 94) return d(Math.floor(random() * 3), 1, 'noball');
  const w = random();
  return d(0, 0, null, w < 0.35 ? 'bowled' : w < 0.8 ? 'caught' : w < 0.93 ? 'lbw' : 'run_out');
}

export function describe(a: Pick<Applied, 'striker' | 'bowler' | 'out'>, d: Delivery): string {
  const head = `${a.bowler.name} to ${a.striker.name}: `;
  const n = (x: number) => `${x} run${x === 1 ? '' : 's'}`;
  if (d.wicket) return `${head}WICKET, ${a.out!.name} is out ${d.wicket.replace('_', ' ')}.`;
  if (d.extraType === 'wide') return `${head}wide, ${n(d.extras)}.`;
  if (d.extraType === 'noball') return `${head}no-ball, ${n(d.extras + d.runsBat)}.`;
  if (d.runsBat === 0) return `${head}no run.`;
  if (d.runsBat === 4) return `${head}FOUR.`;
  if (d.runsBat === 6) return `${head}SIX.`;
  return `${head}${n(d.runsBat)}.`;
}
