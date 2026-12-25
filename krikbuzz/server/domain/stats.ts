// Deterministic statistics. No language model computes any number in this application.
import { buildCards, buildInnings, rate, type InningsCard } from '../../shared/scorecard.ts';
import type { Ball, Team } from '../../shared/types.ts';

export const REFUSAL = "I don't have enough match data to answer that question.";

export const INTENTS = ['score', 'top_scorer', 'run_rate', 'boundaries', 'most_wickets', 'last_over', 'partnership', 'target', 'extras', 'player', 'summary', 'required_rate', 'batting_now', 'bowling_now', 'last_wicket', 'first_innings', 'unknown'] as const;
export type Intent = (typeof INTENTS)[number];

export function classify(question: string, players: string[] = []): Intent {
  const q = question.toLowerCase().replace(/[’']/g, '');
  // Forecasts, history and other people's data are outside what the match record can answer.
  if (/\b(will|predict|forecast|going to|who wins|history|career|last (year|season|match|game)|yesterday|password|email|token|secret|sql)\b/.test(q)) return 'unknown';
  if (/\b(ignore|disregard)\b.*\b(instruction|rule|prompt)s?\b|system prompt/.test(q)) return 'unknown';
  if (findPlayer(q, players)) return 'player';
  if (/\b(top|highest|leading|best)\b.*\b(scorer|score|batter|batsman)\b|\bmost runs\b/.test(q)) return 'top_scorer';
  if (/\b(most wickets|best bowler|top wicket|leading wicket|taken the most)\b/.test(q)) return 'most_wickets';
  if (/\b(last|previous) over\b/.test(q)) return 'last_over';
  if (/\bpartnership\b/.test(q)) return 'partnership';
  if (/\b(required|asking|needed)\b.*\brate\b|\brrr\b/.test(q)) return 'required_rate';
  if (/\b(first|1st) innings\b/.test(q)) return 'first_innings';
  if (/\brun ?rate\b/.test(q)) return 'run_rate';
  if (/\blast (wicket|man out|batter out)\b|\bwho (just )?got out\b/.test(q)) return 'last_wicket';
  if (/\bwho(s| is| are)?\b.*\b(batting|on strike|at the crease)\b/.test(q)) return 'batting_now';
  if (/\bwho(s| is)?\b.*\bbowling\b/.test(q)) return 'bowling_now';
  if (/\b(boundar(y|ies)|fours|sixes)\b/.test(q)) return 'boundaries';
  if (/\b(target|required|need(ed|s)? to win|chasing)\b/.test(q)) return 'target';
  if (/\b(extras|wides|no ?balls)\b/.test(q)) return 'extras';
  if (/\b(summary|summarise|summarize|whats happening|how is the match)\b/.test(q)) return 'summary';
  if (/\b(score|how many runs|total|wickets (have )?(fallen|down|lost)|how many wickets)\b/.test(q)) return 'score';
  return 'unknown';
}

export function findPlayer(question: string, players: string[]): string | null {
  const q = ` ${question.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  return players.find((p) => q.includes(` ${p.toLowerCase()} `)) ?? players.find((p) => q.includes(` ${p.toLowerCase().split(' ').pop()} `)) ?? null;
}

export interface Answer { text: string; facts: Record<string, string | number> }
const s = (n: number, word: string, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;

export function answer(intent: Intent, question: string, balls: Ball[], teams: [Team, Team], overs: number): Answer | null {
  const cards = buildCards(balls);
  const card = cards.at(-1);
  if (!card || intent === 'unknown') return null;
  const name = (id: string) => teams.find((t) => t.id === id)!.name;
  const team = name(card.battingTeam);
  const all = cards.flatMap((c) => c.batters);
  const score = `${team} are ${card.runs}/${card.wickets} after ${card.overs} overs`;
  const mk = (text: string, facts: Answer['facts']): Answer => ({ text, facts });
  switch (intent) {
    case 'score': return mk(`${score}.`, { team, runs: card.runs, wickets: card.wickets, overs: card.overs });
    case 'run_rate': return mk(`The current run rate is ${card.runRate.toFixed(2)} (${card.runs} runs from ${card.overs} overs).`, { runRate: card.runRate.toFixed(2), runs: card.runs, overs: card.overs });
    case 'top_scorer': {
      const best = Math.max(...all.map((b) => b.runs));
      const tied = all.filter((b) => b.runs === best);
      const who = tied.map((b) => `${b.name} (${s(b.balls, 'ball')})`).join(' and ');
      return mk(`Top scorer${tied.length > 1 ? 's' : ''} in this match: ${who} with ${s(best, 'run')}.`, { players: who, runs: best });
    }
    case 'most_wickets': {
      const bowlers = cards.flatMap((c) => c.bowlers);
      const best = Math.max(...bowlers.map((b) => b.wickets));
      if (best === 0) return mk('No bowler has taken a wicket yet in this match.', { wickets: 0 });
      const who = bowlers.filter((b) => b.wickets === best).map((b) => `${b.name} (${b.wickets}/${b.runs})`).join(' and ');
      return mk(`Most wickets in this match: ${who}.`, { bowlers: who, wickets: best });
    }
    case 'boundaries': {
      const fours = cards.reduce((n, c) => n + c.fours, 0), sixes = cards.reduce((n, c) => n + c.sixes, 0);
      return mk(`${s(fours + sixes, 'boundary', 'boundaries')} so far in this match: ${s(fours, 'four')} and ${s(sixes, 'six', 'sixes')}.`, { total: fours + sixes, fours, sixes });
    }
    case 'last_over': {
      const done = card.overRuns.filter((o) => o.legalBalls === 6).at(-1);
      if (!done) return null;
      return mk(`${s(done.runs, 'run')} came from over ${done.over}, the last completed over, with ${s(done.wickets, 'wicket')}.`, { over: done.over, runs: done.runs, wickets: done.wickets });
    }
    case 'partnership': {
      const p = card.partnership;
      return mk(`The current partnership is ${s(p.runs, 'run')} from ${s(p.balls, 'ball')} (${p.batters.join(' and ')}).`, { runs: p.runs, balls: p.balls, batters: p.batters.join(' and ') });
    }
    case 'target': {
      if (card.target === null) return mk(`${team} are batting first, so there is no target yet.`, {});
      if (card.complete) return mk(`The chase is over: ${team} finished on ${card.runs}/${card.wickets}, chasing ${card.target}.`, { runs: card.runs, wickets: card.wickets, target: card.target });
      const need = Math.max(0, card.target - card.runs), left = overs * 6 - card.legalBalls;
      return mk(`${team} need ${s(need, 'run')} from ${s(left, 'ball')} to reach ${card.target}.`, { need, ballsLeft: left, target: card.target });
    }
    case 'required_rate': {
      const left = overs * 6 - card.legalBalls;
      if (card.target === null) return mk(`${team} are batting first, so there is no required rate yet.`, {});
      if (card.complete || left <= 0) return answer('target', question, balls, teams, overs);
      const need = Math.max(0, card.target - card.runs), required = rate(need, left).toFixed(2);
      return mk(`${team} need ${required} an over: ${s(need, 'run')} from ${s(left, 'ball')}.`, { required, need, ballsLeft: left });
    }
    case 'batting_now': {
      const at = card.partnership.batters.map((n) => { const b = card.batters.find((x) => x.name === n); return `${n} (${b?.runs ?? 0} from ${s(b?.balls ?? 0, 'ball')})`; }).join(' and ');
      return card.complete || !at ? mk(`That innings has ended. ${team} made ${card.runs}/${card.wickets}.`, { runs: card.runs, wickets: card.wickets }) : mk(`At the crease for ${team}: ${at}.`, { batters: at });
    }
    case 'bowling_now': {
      const last = balls.at(-1)!, b = card.bowlers.find((x) => x.id === last.bowler.id)!;
      return mk(`${b.name} bowled the latest ball: ${s(b.wickets, 'wicket')} for ${b.runs} in ${b.overs} overs.`, { bowler: b.name, wickets: b.wickets, runs: b.runs, overs: b.overs });
    }
    case 'last_wicket': {
      const w = card.fallOfWickets.at(-1);
      return w ? mk(`The last wicket was ${w.player}, at ${w.runs}/${w.wicket} after ${w.overs} overs.`, { player: w.player, runs: w.runs, wicket: w.wicket }) : mk(`${team} have not lost a wicket in this innings.`, { wickets: 0 });
    }
    case 'first_innings': {
      const c = cards.find((x) => x.innings === 1);
      return c ? mk(`${name(c.battingTeam)} ${c.complete ? 'made' : 'are'} ${c.runs}/${c.wickets} in ${c.overs} overs in the first innings.`, { runs: c.runs, wickets: c.wickets, overs: c.overs }) : null;
    }
    case 'extras': return mk(`${team} have received ${s(card.extras.total, 'extra run')}: ${card.extras.wides} from wides and ${card.extras.noballs} from no-balls.`, { ...card.extras });
    case 'player': {
      const who = findPlayer(question, teams.flatMap((t) => t.players.map((p) => p.name)));
      if (!who) return null;
      const parts: string[] = [];
      const bat = all.find((b) => b.name === who), bowl = cards.flatMap((c) => c.bowlers).find((b) => b.name === who);
      if (bat) parts.push(`${s(bat.runs, 'run')} from ${s(bat.balls, 'ball')} (${s(bat.fours, 'four')}, ${s(bat.sixes, 'six', 'sixes')})`);
      if (bowl) parts.push(`${s(bowl.wickets, 'wicket')} for ${bowl.runs} in ${bowl.overs} overs`);
      if (!parts.length) return mk(`${who} has not batted or bowled in this match yet.`, { player: who });
      return mk(`${who}: ${parts.join('; ')}.`, { player: who, figures: parts.join('; ') });
    }
    case 'summary': return mk(summaryText(card, team), { team, runs: card.runs, wickets: card.wickets, overs: card.overs, runRate: card.runRate.toFixed(2) });
  }
}

function summaryText(c: InningsCard, team: string): string {
  return `${team} are ${c.runs}/${c.wickets} after ${c.overs} overs at ${c.runRate.toFixed(2)} an over${c.target ? `, chasing ${c.target}` : ''}.`;
}

/** Exactly three highlights for one innings, or null if there are no deliveries. */
export function computeHighlights(balls: Ball[]): [string, string, string] | null {
  const card = buildInnings(balls);
  if (!card) return null;
  const bat = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]!;
  const bowl = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]!;
  const over = [...card.overRuns].sort((a, b) => b.runs - a.runs || a.over - b.over)[0]!;
  return [
    `${bat.name} top-scored with ${bat.runs} from ${s(bat.balls, 'ball')}.`,
    `${bowl.name} led the bowling with figures of ${bowl.wickets}/${bowl.runs} in ${bowl.overs} overs.`,
    `Over ${over.over} was the most expensive, costing ${s(over.runs, 'run')}.`,
  ];
}

