import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { loadConfig } from '../server/config.ts';
import { Connection } from '../server/db/pg.ts';
import { start } from '../server/app.ts';

export const DB = process.env.TEST_DATABASE_URL ?? 'postgres://krik:krik_local@localhost:5432/krikbuzz_test';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function resetDb(): Promise<void> {
  const c = await Connection.open(DB);
  await c.script('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  c.close();
}

export const boot = (env: Record<string, string> = {}) => start(loadConfig({
  NODE_ENV: 'test', PORT: '0', DATABASE_URL: DB, JWT_SECRET: 'test-secret-test-secret-test-secret-1', ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'Admin-test-pass-1',
  SIMULATOR_ENABLED: 'false', AUTH_RATE_LIMIT: '1000', OVERS_PER_INNINGS: '20', ...env,
}));

export function http(port: number) {
  return async (path: string, body?: unknown, token?: string) => {
    const res = await fetch(`http://localhost:${port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as any };
  };
}

export async function socket(port: number, since: number | null, matchId = 'demo') {
  const events: any[] = [];
  const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${matchId}${since === null ? '' : `&since=${since}`}`);
  let closed: number | null = null;
  ws.on('message', (d: Buffer) => events.push({ ...JSON.parse(d.toString()), receivedAt: Date.now() }));
  ws.on('close', (code: number) => { closed = code; });
  ws.on('error', () => {});
  await new Promise<void>((r) => { ws.on('open', () => r()); ws.on('close', () => r()); });
  return { ws, events, seqs: () => events.filter((e) => e.type === 'ball').map((e) => e.seq as number), code: () => closed };
}

/** A local stand-in for a provider's HTTP API, used to test the adapter and failure paths. */
export async function stubLlm() {
  const state = { delayMs: 0, fail: false, status: 503, calls: [] as { system: string; user: string; auth: string }[] };
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const [system, user] = (JSON.parse(raw).messages as { content: string }[]).map((m) => m.content);
    state.calls.push({ system: system!, user: user!, auth: req.headers.authorization ?? '' });
    await sleep(state.delayMs);
    if (state.fail) return void res.writeHead(state.status, state.status === 429 ? { 'retry-after': '1' } : {}).end();
    let content: string;
    if (system!.startsWith('You moderate')) content = JSON.stringify(/clown/i.test(user!) ? { allowed: false, category: 'harassment' } : { allowed: true, category: 'none' });
    else if (system!.startsWith('You write one short line')) { const f = JSON.parse(user!); content = `${f.bowler} bowls to ${f.batter}.${f.wicket ? ' Wicket.' : ''}`; }
    else if (system!.startsWith('Classify')) content = '{"intent":"run_rate"}';
    else if (system!.startsWith('Rephrase each')) content = user!;
    else content = 'They have 999 runs.';
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { state, env: { LLM_PROVIDER: 'groq', LLM_API_KEY: 'stub-key', LLM_MODEL: 'stub', LLM_BASE_URL: url }, close: () => { server.close(); server.closeAllConnections(); } };
}
