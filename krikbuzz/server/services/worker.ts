// Persistent job queue for AI text. Runs after the delivery is already broadcast, so a slow
// or failing provider never delays the scoreboard.
import type { Pool } from '../db/pg.ts';
import { LlmError, parseJson, type Llm } from './llm.ts';
import type { Bus } from './bus.ts';
import { validCommentary, validHighlight } from './grounding.ts';
import type { Ball, Summary, Team } from '../../shared/types.ts';

interface Job { id: number; kind: 'commentary' | 'summary'; payload: any; attempts: number }
export const MAX_ATTEMPTS = 4;

const COMMENTARY = 'You write one short line of cricket commentary (under 140 characters) using only the facts given as JSON. The bowler bowls the ball; the batter scores the runs or is out. Say what "outcome" says in your own words. Do not mention shot type, direction, fielders, crowd, speed, statistics or anything else not in the facts. State the dismissal type only if given. Output the line only.';
const STRICTER = ' An earlier line was rejected for adding something. Use only the two names, the runs or extra, and the wicket.';
const SUMMARY = 'Rephrase each of these three verified cricket highlights. Keep every name and number exactly, with the numbers in the same order and figures such as 3/24 unchanged; add nothing, and keep the three in order. Reply with JSON: {"highlights":[string,string,string]}';

export async function runJobs(pool: Pool, llm: Llm, bus: Bus, limit = 2): Promise<{ claimed: number; pauseMs: number }> {
  let pauseMs = 0;
  // run_after doubles as a lease: a job stuck in 'running' is reclaimed after 30 s.
  const jobs = await pool.query<Job>(
    `UPDATE commentary_jobs SET status = 'running', attempts = attempts + 1, run_after = now() + interval '30 seconds'
      WHERE id IN (SELECT id FROM commentary_jobs WHERE status IN ('pending','running') AND run_after <= now()
                   ORDER BY id DESC LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING id, kind, payload, attempts`, [limit]);
  await Promise.all(jobs.map(async (job) => {
    try {
      if (job.kind === 'commentary') await commentary(pool, llm, bus, job.payload, job.attempts);
      else await summary(pool, llm, bus, job.payload, job.attempts);
      await pool.query(`UPDATE commentary_jobs SET status = 'done', last_error = NULL WHERE id = $1`, [job.id]);
    } catch (e) {
      if (e instanceof LlmError && e.rateLimited) {
        // Quota is not the job's fault: hand the attempt back and let the caller pause. pruneJobs expires it after an hour.
        const wait = Math.min(Math.max(e.retryAfterMs, 5000), 60_000);
        pauseMs = Math.max(pauseMs, wait);
        await pool.query(`UPDATE commentary_jobs SET status = 'pending', attempts = attempts - 1, last_error = $2, run_after = now() + make_interval(secs => $3) WHERE id = $1`, [job.id, e.message, wait / 1000]);
        return;
      }
      const final = job.attempts >= MAX_ATTEMPTS;
      await pool.query(`UPDATE commentary_jobs SET status = $2, last_error = $3, run_after = now() + make_interval(secs => $4) WHERE id = $1`,
        [job.id, final ? 'failed' : 'pending', (e as Error).message.slice(0, 200), 2 ** job.attempts]);
    }
  }));
  return { claimed: jobs.length, pauseMs };
}

async function commentary(pool: Pool, llm: Llm, bus: Bus, p: { matchId: string; seq: number }, attempt: number): Promise<void> {
  const [row] = await pool.query<{ data: Ball; commentary: string | null; teams: [Team, Team] }>(
    'SELECT b.data, b.commentary, m.teams FROM balls b JOIN matches m ON m.id = b.match_id WHERE b.match_id = $1 AND b.seq = $2', [p.matchId, p.seq]);
  if (!row || row.commentary) return;
  const b = row.data;
  const facts = { outcome: b.description.replace(/^.*?: /, ''), bowler: b.bowler.name, batter: b.striker.name, runsOffBat: b.runsBat, extras: b.extras, extraType: b.extraType, wicket: b.wicket ? { type: b.wicket.type, batter: b.wicket.player.name } : null };
  const text = (await llm.complete(attempt > 1 ? COMMENTARY + STRICTER : COMMENTARY, JSON.stringify(facts))).replace(/^["']|["']$/g, '').trim();
  if (!validCommentary(text, b, row.teams.flatMap((t) => t.players.map((x) => x.name)))) throw new Error('commentary failed grounding checks');
  const updated = await pool.query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2 AND commentary IS NULL RETURNING seq', [p.matchId, p.seq, text]);
  if (updated.length) bus.publish(p.matchId, { type: 'commentary', seq: p.seq, text });
}

async function summary(pool: Pool, llm: Llm, bus: Bus, p: { matchId: string; cycle: number; innings: 1 | 2 }, attempt: number): Promise<void> {
  const [row] = await pool.query<Summary & { teams: [Team, Team] }>('SELECT s.cycle, s.innings, s.highlights, s.source, m.teams FROM match_summaries s JOIN matches m ON m.id = s.match_id WHERE s.match_id=$1 AND s.cycle=$2 AND s.innings=$3', [p.matchId, p.cycle, p.innings]);
  if (!row || row.source === 'ai') return;
  const raw = await llm.complete(attempt > 1 ? `${SUMMARY} An earlier reply changed the facts, so change only a word or two in each.` : SUMMARY, JSON.stringify({ highlights: row.highlights }), { json: true });
  const out = (parseJson(raw) as { highlights?: unknown }).highlights;
  const names = row.teams.flatMap((t) => t.players.map((x) => x.name));
  const ok = Array.isArray(out) && out.length === 3 && out.every((h, i) => validHighlight(h, row.highlights[i]!, names));
  if (!ok) throw new Error('summary failed grounding checks');
  await pool.query(`UPDATE match_summaries SET highlights=$4, source='ai' WHERE match_id=$1 AND cycle=$2 AND innings=$3`, [p.matchId, p.cycle, p.innings, JSON.stringify(out)]);
  bus.publish(p.matchId, { type: 'summary', summary: { cycle: row.cycle, innings: row.innings, highlights: out as Summary['highlights'], source: 'ai' } });
}

export async function pruneJobs(pool: Pool): Promise<void> {
  await pool.query(`DELETE FROM commentary_jobs WHERE status = 'done' AND created_at < now() - interval '1 hour'`);
  await pool.query(`UPDATE commentary_jobs SET status = 'failed', last_error = 'expired before processing' WHERE status = 'pending' AND created_at < now() - interval '1 hour'`);
  await pool.query(`DELETE FROM commentary_jobs WHERE status = 'failed' AND created_at < now() - interval '1 day'`);
}
