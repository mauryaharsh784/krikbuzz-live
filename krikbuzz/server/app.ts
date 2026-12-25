// Composition root, also used by tests to start real instances.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Config } from './config.ts';
import { Pool } from './db/pg.ts';
import { migrate } from './db/migrate.ts';
import { Redis } from './db/redis.ts';
import { localBus, redisBus } from './services/bus.ts';
import { createLlm } from './services/llm.ts';
import { RateLimiter } from './services/ratelimit.ts';
import { ensureAdmin } from './services/auth.ts';
import { ballsSince, ensureMatch } from './services/game.ts';
import { Simulator } from './services/simulator.ts';
import { pruneJobs, runJobs } from './services/worker.ts';
import { sendWicketPush } from './services/push.ts';
import { Hub, type BallStore } from './realtime/hub.ts';
import { createApp } from './http/app.ts';

export async function start(config: Config) {
  await migrate(config.DATABASE_URL);
  const pool = new Pool(config.DATABASE_URL, 12);
  await ensureMatch(pool, 'demo', config.OVERS_PER_INNINGS);
  if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) await ensureAdmin(pool, config.ADMIN_EMAIL, config.ADMIN_PASSWORD);

  const redis = config.REDIS_URL ? new Redis(config.REDIS_URL) : null;
  const bus = config.REDIS_URL ? redisBus(config.REDIS_URL, config.REDIS_CHANNEL_PREFIX) : localBus();
  const llm = createLlm(config);
  const simulator = new Simulator(config.DATABASE_URL, bus, 'demo', config.SIMULATOR_INTERVAL_MS);

  const store: BallStore = {
    lastSeq: async (id) => (await pool.query<{ last_seq: number }>('SELECT last_seq FROM matches WHERE id = $1', [id]))[0]?.last_seq ?? null,
    balls: (id, since, limit) => ballsSince(pool, id, since, limit),
  };
  let hub: Hub | null = null;
  const app = createApp({
    config, pool, bus, llm, limiter: new RateLimiter(redis),
    webDir: fileURLToPath(new URL('../web/dist/', import.meta.url)),
    status: () => ({ websockets: hub!.connections, simulator: simulator.status, redis: redis ? (redis.connected ? 'connected' : 'disconnected') : 'not configured' }),
  });
  const server = createServer(app);
  hub = new Hub(server, store);
  bus.subscribe((matchId, event) => hub!.broadcast(matchId, event));

  // Push is sent by the instance that owns the simulator only, so fans get one alert per wicket.
  let pushed = 0;
  bus.subscribe((_m, e) => {
    if (e.type === 'ball' && e.wicket && e.seq > pushed && (simulator.status.owner || !config.SIMULATOR_ENABLED)) {
      pushed = e.seq;
      void sendWicketPush(pool, config, `${e.wicket.player.name} is out. ${e.score.runs}/${e.score.wickets} (${e.score.overs})`).catch(() => {});
    }
  });

  let working: Promise<void> | null = null, resumeAt = 0;
  const timers = [
    setInterval(() => {
      if (!llm || working || Date.now() < resumeAt) return;
      working = runJobs(pool, llm, bus).then((r) => { if (r.pauseMs) resumeAt = Date.now() + r.pauseMs; }, (e: Error) => console.error('worker:', e.message)).finally(() => { working = null; });
    }, 750),
    setInterval(() => void pruneJobs(pool).catch(() => {}), 60_000),
  ];

  await new Promise<void>((r) => server.listen(config.PORT, r));
  if (config.SIMULATOR_ENABLED) simulator.start();
  const port = (server.address() as AddressInfo).port;

  const stop = async () => {
    timers.forEach(clearInterval);
    await simulator.stop();
    await working; // bounded by LLM_TIMEOUT_MS
    hub!.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    bus.close();
    redis?.close();
    pool.close();
  };
  return { port, pool, bus, hub, simulator, stop };
}
