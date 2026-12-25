// Match state transitions. Every delivery is one transaction holding the match row lock:
// ball, score, settlement and jobs commit together, and only then is anything broadcast.
import type { Connection, Pool, Queryable } from '../db/pg.ts';
import { PgError, transaction } from '../db/pg.ts';
import type { Bus } from './bus.ts';
import { DEMO_TEAMS } from './teams.ts';
import { HttpError } from './errors.ts';
import { applyDelivery, describe, newInnings, resultText, simulateDelivery, validateDelivery, type Delivery, type EngineState } from '../domain/cricket.ts';
import { bucketFor, eligibleOver, pointsFor } from '../domain/predictions.ts';
import { computeHighlights } from '../domain/stats.ts';
import { BUCKETS, type Ball, type Bucket, type Leader, type MatchDetail, type OverRef, type ServerEvent, type Summary, type Team } from '../../shared/types.ts';

interface MatchRow { id: string; title: string; teams: [Team, Team]; overs_per_innings: number; current_cycle: number; last_seq: number; state: EngineState; last_result: string | null }

async function insertInnings(q: Queryable, matchId: string, teams: [Team, Team], s: EngineState): Promise<void> {
  await q.query('INSERT INTO innings (id, match_id, cycle, number, batting_team) VALUES ($1,$2,$3,$4,$5)',
    [`c${s.cycle}-i${s.innings}`, matchId, s.cycle, s.innings, teams[s.battingIdx].id]);
}

export async function ensureMatch(pool: Pool, id: string, overs: number): Promise<void> {
  await pool.tx(async (q) => {
    const state = newInnings(DEMO_TEAMS, 1, 1, null);
    const created = await q.query(
      `INSERT INTO matches (id, title, teams, overs_per_innings, state) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, 'Simulated T20: Harbour Kings v Highland Falcons', DEMO_TEAMS, overs, state]);
    if (!created.length) return;
    await q.query('INSERT INTO game_cycles (match_id, cycle) VALUES ($1, 1)', [id]);
    await insertInnings(q, id, DEMO_TEAMS, state);
  });
}

export async function getMatch(q: Queryable, id: string, lock = false): Promise<MatchRow> {
  const row = (await q.query<MatchRow>(`SELECT * FROM matches WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0];
  if (!row) throw new HttpError(404, 'match_not_found', 'Match not found');
  return row;
}

export async function ballsSince(q: Queryable, matchId: string, since: number, limit: number): Promise<Ball[]> {
  const rows = await q.query<{ data: Ball; commentary: string | null }>(
    'SELECT data, commentary FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [matchId, since, limit]);
  return rows.map(toBall);
}
const toBall = (r: { data: Ball; commentary: string | null }): Ball =>
  r.commentary ? { ...r.data, commentary: r.commentary, commentarySource: 'ai' } : r.data;

export async function cycleBalls(q: Queryable, matchId: string, cycle: number): Promise<Ball[]> {
  return (await q.query<{ data: Ball; commentary: string | null }>(
    'SELECT data, commentary FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq', [matchId, cycle])).map(toBall);
}

export async function matchDetail(pool: Pool, id: string): Promise<MatchDetail> {
  // One snapshot, so lastSeq and balls can never disagree.
  return pool.tx(async (q) => {
    await q.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const m = await getMatch(q, id);
    const balls = await cycleBalls(q, id, m.current_cycle);
    const summaries = await q.query<Summary>(
      'SELECT cycle, innings, highlights, source FROM match_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings DESC LIMIT 2', [id]);
    return {
      id: m.id, title: m.title, simulated: true as const, teams: m.teams,
      cycle: m.current_cycle, innings: m.state.innings, oversPerInnings: m.overs_per_innings,
      lastSeq: m.last_seq, lastResult: m.last_result,
      eligible: eligibleOver(m.state, m.overs_per_innings), balls, summaries,
    };
  });
}

export async function leaderboard(q: Queryable, matchId: string): Promise<Leader[]> {
  const rows = await q.query<Omit<Leader, 'rank'>>(
    `SELECT u.id AS "userId", u.name,
            coalesce(sum(r.points),0)::int AS points,
            count(*) FILTER (WHERE r.points = 10)::int AS correct,
            count(*) FILTER (WHERE p.status <> 'void')::int AS total
       FROM predictions p JOIN users u ON u.id = p.user_id
       LEFT JOIN prediction_results r ON r.prediction_id = p.id
      WHERE p.match_id = $1
      GROUP BY u.id
     HAVING count(*) FILTER (WHERE p.status <> 'void') > 0
      ORDER BY points DESC, correct DESC, total ASC, u.created_at, u.id
      LIMIT 50`, [matchId]);
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}

export async function submitPrediction(pool: Pool, matchId: string, userId: string, input: { innings: number; over: number; bucket: Bucket; cycle?: number | undefined }): Promise<OverRef & { bucket: Bucket }> {
  try {
    return await pool.tx(async (q) => {
      // Same row lock as the delivery transaction: a submission is strictly before or after a ball.
      const m = await getMatch(q, matchId, true);
      const open = eligibleOver(m.state, m.overs_per_innings);
      if (!open || open.innings !== input.innings || open.over !== input.over || (input.cycle !== undefined && input.cycle !== open.cycle)) {
        throw new HttpError(409, 'prediction_locked', open
          ? `That over is not open. Predictions are open for innings ${open.innings}, over ${open.over}.`
          : 'Predictions are closed until the next match starts.');
      }
      await q.query('INSERT INTO predictions (user_id, match_id, cycle, innings, over_no, bucket) VALUES ($1,$2,$3,$4,$5,$6)',
        [userId, matchId, open.cycle, open.innings, open.over, input.bucket]);
      return { ...open, bucket: input.bucket };
    });
  } catch (e) {
    if (e instanceof PgError && e.code === '23505') throw new HttpError(409, 'duplicate_prediction', 'You already predicted this over.');
    throw e;
  }
}

/** Scores each pending prediction once: the result table is keyed by prediction id. */
export async function settleOver(q: Queryable, matchId: string, cycle: number, innings: number, over: number): Promise<void> {
  const [sum] = await q.query<{ runs: number }>(
    `SELECT coalesce(sum((data->>'runsBat')::int + (data->>'extras')::int),0)::int AS runs
       FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4`, [matchId, cycle, innings, over]);
  const actual = bucketFor(sum!.runs);
  const points = BUCKETS.map((b) => pointsFor(b, actual));
  await q.query(
    `INSERT INTO prediction_results (prediction_id, actual_runs, actual_bucket, points)
     SELECT id, $5::int, $6::text, CASE bucket WHEN '0-5' THEN $7::int WHEN '6-10' THEN $8::int ELSE $9::int END
       FROM predictions WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 AND status = 'pending'
     ON CONFLICT (prediction_id) DO NOTHING`,
    [matchId, cycle, innings, over, sum!.runs, actual, points[0]!, points[1]!, points[2]!]);
  await q.query(`UPDATE predictions SET status = 'resolved' WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 AND status = 'pending'`,
    [matchId, cycle, innings, over]);
}

export interface TickResult { ball: Ball; events: ServerEvent[] }

async function deliver(q: Queryable, matchId: string, forced: Delivery | undefined, random: () => number): Promise<TickResult> {
  const m = await getMatch(q, matchId, true);
  const delivery = forced ?? simulateDelivery(random);
  const before = m.state;
  const a = applyDelivery(before, delivery, m.teams, m.overs_per_innings);
  const seq = m.last_seq + 1;
  let next = a.state;
  const result = a.inningsComplete && next.innings === 2 ? resultText(m.teams, next) : null;
  const ball: Ball = {
    type: 'ball', seq, matchId, cycle: before.cycle, innings: before.innings, inningsId: `c${before.cycle}-i${before.innings}`,
    over: a.over, ball: a.ball, battingTeam: m.teams[before.battingIdx].id,
    striker: a.striker, nonStriker: a.nonStriker, bowler: a.bowler,
    runsBat: delivery.runsBat, extras: delivery.extras, extraType: delivery.extraType,
    wicket: delivery.wicket ? { type: delivery.wicket, player: a.out! } : null,
    legal: a.legal, timestamp: new Date().toISOString(), score: a.score,
    crease: [next.strikerId, next.nonStrikerId].map((pid) => m.teams[before.battingIdx].players.find((p) => p.id === pid)!)
      .filter((p) => p.id !== (delivery.wicket ? a.out!.id : '')),
    inningsComplete: a.inningsComplete, cycleResult: result,
    description: describe(a, delivery), commentary: null, commentarySource: 'fallback',
  };
  await q.query('INSERT INTO balls (match_id, seq, cycle, innings, over_no, data) VALUES ($1,$2,$3,$4,$5,$6)',
    [matchId, seq, ball.cycle, ball.innings, ball.over, ball]);
  await q.query('UPDATE innings SET runs=$4, wickets=$5, legal_balls=$6, completed=$7 WHERE match_id=$1 AND cycle=$2 AND number=$3',
    [matchId, ball.cycle, ball.innings, a.score.runs, a.score.wickets, a.score.legalBalls, a.inningsComplete]);
  await q.query(`INSERT INTO commentary_jobs (kind, key, payload) VALUES ('commentary', $1, $2) ON CONFLICT (kind, key) DO NOTHING`,
    [`${matchId}:${seq}`, { matchId, seq }]);

  let scored = false;
  if (a.overComplete) { await settleOver(q, matchId, ball.cycle, ball.innings, ball.over); scored = true; }
  let summary: Summary | null = null;
  if (a.inningsComplete) {
    // Incomplete-over policy: the over in progress, and any never bowled, are void (no points, not counted).
    await q.query(`UPDATE predictions SET status = 'void' WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND status = 'pending'`,
      [matchId, ball.cycle, ball.innings]);
    scored = true;
    const highlights = computeHighlights((await cycleBalls(q, matchId, ball.cycle)).filter((b) => b.innings === ball.innings));
    if (highlights) {
      summary = { cycle: ball.cycle, innings: ball.innings, highlights, source: 'computed' };
      await q.query('INSERT INTO match_summaries (match_id, cycle, innings, highlights) VALUES ($1,$2,$3,$4)', [matchId, ball.cycle, ball.innings, JSON.stringify(highlights)]);
      await q.query(`INSERT INTO commentary_jobs (kind, key, payload) VALUES ('summary', $1, $2) ON CONFLICT (kind, key) DO NOTHING`,
        [`${matchId}:${ball.cycle}:${ball.innings}`, { matchId, cycle: ball.cycle, innings: ball.innings }]);
    }
    if (before.innings === 1) {
      next = newInnings(m.teams, before.cycle, 2, a.score.runs);
    } else {
      await q.query('UPDATE game_cycles SET result = $3, ended_at = now() WHERE match_id = $1 AND cycle = $2', [matchId, before.cycle, result]);
      next = newInnings(m.teams, before.cycle + 1, 1, null);
      await q.query('INSERT INTO game_cycles (match_id, cycle) VALUES ($1,$2)', [matchId, next.cycle]);
    }
    await insertInnings(q, matchId, m.teams, next);
  }
  await q.query('UPDATE matches SET state=$2, last_seq=$3, current_cycle=$4, last_result=coalesce($5, last_result), updated_at=now() WHERE id=$1',
    [matchId, next, seq, next.cycle, result]);

  const events: ServerEvent[] = [ball];
  if (a.ball === 1) events.push({ type: 'lock', locked: { cycle: ball.cycle, innings: ball.innings, over: ball.over }, eligible: eligibleOver(next, m.overs_per_innings) });
  if (scored) events.push({ type: 'leaderboard', leaderboard: await leaderboard(q, matchId) });
  if (summary) events.push({ type: 'summary', summary });
  return { ball, events };
}

export async function tick(db: Pool | Connection, bus: Bus, matchId: string, forced?: Delivery, random: () => number = Math.random): Promise<Ball> {
  if (forced) {
    try { validateDelivery(forced); } catch (e) { throw new HttpError(400, 'invalid_delivery', (e as Error).message); }
  }
  const run = (q: Queryable) => deliver(q, matchId, forced, random);
  const { ball, events } = 'tx' in db ? await db.tx(run) : await transaction(db, run);
  for (const e of events) bus.publish(matchId, e);
  return ball;
}
