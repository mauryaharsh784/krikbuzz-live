import express, { type ErrorHandler, type Handler, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { llmConfigured } from '../config.ts';
import { PgError, type Pool } from '../db/pg.ts';
import type { Bus } from '../services/bus.ts';
import type { Llm } from '../services/llm.ts';
import type { RateLimiter } from '../services/ratelimit.ts';
import { HttpError } from '../services/errors.ts';
import { hashPassword, signToken, userById, verifyPassword, verifyToken } from '../services/auth.ts';
import { ballsSince, getMatch, leaderboard, matchDetail, submitPrediction, tick } from '../services/game.ts';
import { moderate } from '../services/moderation.ts';
import { askMatch } from '../services/ask.ts';
import { allowedEndpoint } from '../services/push.ts';
import { eligibleOver } from '../domain/predictions.ts';
import type { ChatMessage, User } from '../../shared/types.ts';

export interface Deps {
  config: Config; pool: Pool; bus: Bus; llm: Llm | null; limiter: RateLimiter;
  status: () => Record<string, unknown>;
  webDir: string;
}

const signupBody = z.object({ email: z.string().trim().toLowerCase().email().max(200), password: z.string().min(8).max(128), name: z.string().trim().min(2).max(40).regex(/^[^<>\u0000-\u001f]+$/, 'contains unsupported characters') });
const loginBody = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(128) });
const predictionBody = z.object({ innings: z.number().int().min(1).max(2), over: z.number().int().min(1).max(50), bucket: z.enum(['0-5', '6-10', '11+']), cycle: z.number().int().positive().optional() });
const chatBody = z.object({ text: z.string().trim().min(1).max(280) });
const askBody = z.object({ question: z.string().trim().min(1).max(300) });
const simulateBody = z.object({
  count: z.number().int().min(1).max(30).default(1),
  delivery: z.object({ runsBat: z.number().int(), extras: z.number().int(), extraType: z.enum(['wide', 'noball']).nullable(), wicket: z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped']).nullable() }).optional(),
}).strict();
const subscribeBody = z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw new HttpError(400, 'invalid_request', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

export function createApp(d: Deps) {
  const { config, pool } = d;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  const origins = config.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);

  const headers: Handler = (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (config.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
    const origin = req.header('origin');
    if (origin && origins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'authorization, content-type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE');
    }
    if (req.method === 'OPTIONS') return void res.status(204).end();
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  };
  app.use(headers);
  app.use(express.json({ limit: '10kb' }));

  const optionalUser = async (req: Request): Promise<User | null> => {
    const token = req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const id = token ? verifyToken(token, config.JWT_SECRET) : null;
    return id ? userById(pool, id) : null;
  };
  const requireUser = async (req: Request): Promise<User> => {
    const user = await optionalUser(req);
    if (!user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
    return user;
  };
  const requireAdmin = async (req: Request): Promise<User> => {
    const user = await requireUser(req);
    if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Admin access required.');
    return user;
  };
  const limit = async (res: Response, key: string, max: number, windowMs: number) => {
    const wait = await d.limiter.take(key, max, windowMs);
    if (wait > 0) {
      res.set('Retry-After', String(Math.ceil(wait / 1000)));
      throw new HttpError(429, 'rate_limited', `Too many requests. Try again in ${Math.ceil(wait / 1000)}s.`);
    }
  };
  const session = (user: User) => ({ token: signToken(user.id, config.JWT_SECRET, config.JWT_TTL_SECONDS), user });

  app.get('/api/health', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/api/ready', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  app.get('/api/chat/status', (_req, res) => {
    res.json({ mode: d.llm ? 'ai' : config.MODERATION_FAIL_MODE === 'rules' ? 'basic' : 'paused' });
  });

  app.post('/api/auth/signup', async (req, res) => {
    await limit(res, `signup:${req.ip}`, config.AUTH_RATE_LIMIT, 60_000);
    const body = parse(signupBody, req.body);
    const hash = await hashPassword(body.password);
    try {
      // The role is never read from the request.
      const [user] = await pool.query<User>('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name, role', [body.email, body.name, hash]);
      res.status(201).json(session(user!));
    } catch (e) {
      if (e instanceof PgError && e.code === '23505') throw new HttpError(409, 'email_taken', 'An account with this email already exists.');
      throw e;
    }
  });

  let dummy: Promise<string> | null = null;
  app.post('/api/auth/login', async (req, res) => {
    const body = parse(loginBody, req.body);
    await limit(res, `login-ip:${req.ip}`, config.AUTH_RATE_LIMIT * 5, 60_000);
    await limit(res, `login:${req.ip}:${body.email}`, config.AUTH_RATE_LIMIT, 60_000);
    const [row] = await pool.query<User & { password_hash: string }>('SELECT id, email, name, role, password_hash FROM users WHERE email = $1', [body.email]);
    // Verify against a dummy hash for unknown emails so timing does not reveal accounts.
    const ok = await verifyPassword(body.password, row?.password_hash ?? (await (dummy ??= hashPassword('not-a-real-password'))));
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
    const { password_hash: _, ...user } = row;
    res.json(session(user));
  });
  app.get('/api/auth/me', async (req, res) => void res.json({ user: await requireUser(req) }));

  app.get('/api/matches', async (_req, res) => {
    const rows = await pool.query<any>('SELECT id, title, teams, current_cycle, last_seq, state, last_result FROM matches ORDER BY id');
    res.json({
      matches: rows.map((m) => ({
        id: m.id, title: m.title, status: 'live', simulated: true,
        teams: m.teams.map((t: any) => ({ id: t.id, name: t.name, short: t.short })),
        cycle: m.current_cycle, innings: m.state.innings, lastSeq: m.last_seq, lastResult: m.last_result,
        score: { runs: m.state.runs, wickets: m.state.wickets, legalBalls: m.state.legalBalls },
      })),
    });
  });
  app.get('/api/matches/:id', async (req, res) => void res.json({ match: await matchDetail(pool, req.params.id!) }));

  app.get('/api/matches/:id/balls', async (req, res) => {
    const since = parse(z.object({ since: z.coerce.number().int().min(0).max(2_000_000_000).default(0) }), req.query).since;
    const id = req.params.id!;
    const end = (await getMatch(pool, id)).last_seq;
    // Streamed in pages so a large history never sits in memory at once.
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.write('{"balls":[');
    let cursor = since, first = true;
    while (cursor < end) {
      const page = await ballsSince(pool, id, cursor, 500);
      if (!page.length) break;
      const ok = res.write((first ? '' : ',') + page.map((b) => JSON.stringify(b)).join(','));
      first = false;
      cursor = page[page.length - 1]!.seq;
      if (!ok) await new Promise<void>((r) => { res.once('drain', () => r()); res.once('close', () => r()); });
      if (res.destroyed) return;
    }
    res.end(']}');
  });

  app.post('/api/matches/:id/predictions', async (req, res) => {
    const user = await requireUser(req);
    await limit(res, `predict:${user.id}`, 20, 10_000);
    const prediction = await submitPrediction(pool, req.params.id!, user.id, parse(predictionBody, req.body));
    res.status(201).json({ prediction });
  });
  app.get('/api/matches/:id/predictions/me', async (req, res) => {
    const user = await requireUser(req);
    const predictions = await pool.query(
      `SELECT p.cycle, p.innings, p.over_no AS over, p.bucket, p.status, r.points, r.actual_runs AS "actualRuns"
         FROM predictions p LEFT JOIN prediction_results r ON r.prediction_id = p.id
        WHERE p.user_id = $1 AND p.match_id = $2 ORDER BY p.id DESC LIMIT 10`, [user.id, req.params.id!]);
    const m = await getMatch(pool, req.params.id!);
    res.json({ predictions, eligible: eligibleOver(m.state, m.overs_per_innings) });
  });
  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    await getMatch(pool, req.params.id!);
    res.json({ leaderboard: await leaderboard(pool, req.params.id!) });
  });

  app.get('/api/matches/:id/chat', async (req, res) => {
    await getMatch(pool, req.params.id!);
    const messages = await pool.query<ChatMessage>(
      `SELECT * FROM (SELECT c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS "createdAt", c.moderation
         FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50) x ORDER BY id`, [req.params.id!]);
    res.json({ messages });
  });
  app.post('/api/matches/:id/chat', async (req, res) => {
    const user = await requireUser(req);
    const matchId = req.params.id!;
    await getMatch(pool, matchId);
    const { text } = parse(chatBody, req.body);
    await limit(res, `chat:${user.id}`, 5, 10_000);
    const verdict = await moderate(text, d.llm, config.MODERATION_FAIL_MODE);
    if (verdict.outcome === 'unavailable') throw new HttpError(503, 'moderation_unavailable', 'Chat moderation is unavailable, so your message was not sent. Please try again shortly.');
    if (verdict.outcome === 'reject') {
      await pool.query('INSERT INTO moderation_events (user_id, category, layer) VALUES ($1,$2,$3)', [user.id, verdict.category, verdict.layer]);
      throw new HttpError(422, 'message_rejected', 'Message not sent: it breaks the chat rules.');
    }
    const [row] = await pool.query<{ id: number; createdAt: string }>(
      'INSERT INTO chat_messages (match_id, user_id, text, moderation) VALUES ($1,$2,$3,$4) RETURNING id, created_at AS "createdAt"', [matchId, user.id, text, verdict.layer]);
    const message: ChatMessage = { id: row!.id, userId: user.id, name: user.name, text, createdAt: row!.createdAt, moderation: verdict.layer };
    d.bus.publish(matchId, { type: 'chat', message });
    res.status(201).json({ message });
  });

  app.post('/api/matches/:id/ask', async (req, res) => {
    const user = await optionalUser(req);
    await limit(res, `ask:${user?.id ?? req.ip}`, 20, 60_000);
    const { question } = parse(askBody, req.body);
    res.json({ answer: await askMatch(pool, d.llm, req.params.id!, question) });
  });

  app.post('/api/matches/:id/simulate', async (req, res) => {
    await requireAdmin(req);
    const body = parse(simulateBody, req.body);
    const balls = [];
    for (let i = 0; i < body.count; i++) balls.push(await tick(pool, d.bus, req.params.id!, body.delivery));
    res.json({ balls });
  });

  app.get('/api/admin/status', async (req, res) => {
    await requireAdmin(req);
    const [matches, jobs, failures, moderation] = await Promise.all([
      pool.query('SELECT id, current_cycle AS cycle, last_seq AS "lastSeq", updated_at AS "updatedAt" FROM matches ORDER BY id'),
      pool.query('SELECT status, count(*)::int AS count FROM commentary_jobs GROUP BY status ORDER BY status'),
      pool.query(`SELECT kind, attempts, last_error AS error FROM commentary_jobs WHERE status = 'failed' ORDER BY id DESC LIMIT 5`),
      pool.query('SELECT category, layer, created_at AS at FROM moderation_events ORDER BY id DESC LIMIT 20'),
    ]);
    res.json({ matches, jobs, jobFailures: failures, moderation, llmConfigured: llmConfigured(config), moderationFailMode: config.MODERATION_FAIL_MODE, uptimeSeconds: Math.round(process.uptime()), ...d.status() });
  });

  app.get('/api/push/key', (_req, res) => void res.json({ publicKey: config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY ? config.VAPID_PUBLIC_KEY : null }));
  app.post('/api/push/subscribe', async (req, res) => {
    const user = await requireUser(req);
    const sub = parse(subscribeBody, req.body);
    if (!allowedEndpoint(sub.endpoint)) throw new HttpError(400, 'invalid_endpoint', 'Unsupported push service.');
    await pool.query(`INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1,$2,$3,$4)
      ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [sub.endpoint, user.id, sub.keys.p256dh, sub.keys.auth]);
    res.status(201).json({ ok: true });
  });
  app.post('/api/push/unsubscribe', async (req, res) => {
    const user = await requireUser(req);
    const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, user.id]);
    res.json({ ok: true });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found', 'No such endpoint.')));

  if (existsSync(d.webDir)) {
    app.use(express.static(d.webDir, {
      index: false,
      setHeaders: (res, path) => void res.set('Cache-Control', /app-[0-9a-f]{10}\.(js|css)$/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }));
    app.get(/^\/(admin)?$/, (_req, res) => res.sendFile(join(d.webDir, 'index.html')));
  }

  const onError: ErrorHandler = (err, _req, res, _next) => {
    if (res.headersSent) return void res.destroy();
    if (err instanceof HttpError) return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
    const status = (err as { status?: number }).status;
    if (status && status < 500) return void res.status(status).json({ error: { code: 'bad_request', message: 'The request could not be read.' } });
    console.error('unhandled:', (err as Error).message);
    res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong.' } });
  };
  app.use(onError);
  return app;
}
