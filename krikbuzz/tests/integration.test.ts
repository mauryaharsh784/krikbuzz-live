// Real HTTP, WebSocket, PostgreSQL and Redis. Only the LLM provider is a local stub.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import net from 'node:net';
import { boot, http, resetDb, sleep, socket, stubLlm } from './helpers.ts';
import { tick } from '../server/services/game.ts';

const WICKET = { runsBat: 0, extras: 0, extraType: null, wicket: 'bowled' };
const ball = (runsBat: number) => ({ runsBat, extras: 0, extraType: null, wicket: null });
const WIDE = { runsBat: 0, extras: 1, extraType: 'wide', wicket: null };
const NOBALL = { runsBat: 0, extras: 1, extraType: 'noball', wicket: null };

describe('API, realtime, predictions, chat and AI', () => {
  let app: Awaited<ReturnType<typeof boot>>, llm: Awaited<ReturnType<typeof stubLlm>>, call: ReturnType<typeof http>;
  let admin = '', fan = '', fan2 = '';
  const bowl = (delivery: object, count = 1) => call('/api/matches/demo/simulate', { delivery, count }, admin);
  const signup = async (n: string) => (await call('/api/auth/signup', { email: `${n}@example.com`, password: 'SecurePassword123!', name: `Fan ${n}` })).body.token as string;

  before(async () => {
    await resetDb();
    llm = await stubLlm();
    const vapid = createECDH('prime256v1');
    app = await boot({ ...llm.env, CORS_ORIGINS: 'https://allowed.test', VAPID_PUBLIC_KEY: vapid.generateKeys('base64url'), VAPID_PRIVATE_KEY: vapid.getPrivateKey('base64url').padStart(43, 'A') });
    call = http(app.port);
    admin = (await call('/api/auth/login', { email: 'admin@test.local', password: 'Admin-test-pass-1' })).body.token;
  });
  after(async () => { await app.stop(); llm.close(); });

  test('health contract', async () => {
    const r = await call('/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { status: 'ok' });
    assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  });

  test('signup, login, duplicates, bad input and role escalation', async () => {
    const s = await call('/api/auth/signup', { email: 'Fan@Example.com', password: 'SecurePassword123!', name: 'Cricket Fan', role: 'admin' });
    assert.equal(s.status, 201);
    assert.equal(s.body.user.role, 'fan');
    assert.equal(s.body.user.password_hash, undefined);
    fan = s.body.token;
    assert.equal((await call('/api/auth/signup', { email: 'fan@example.com', password: 'SecurePassword123!', name: 'Again' })).status, 409);
    const l = await call('/api/auth/login', { email: 'fan@example.com', password: 'SecurePassword123!' });
    assert.equal(l.status, 200);
    assert.ok(l.body.token && l.body.user.email === 'fan@example.com');
    assert.equal((await call('/api/auth/login', { email: 'fan@example.com', password: 'nope' })).status, 401);
    assert.equal((await call('/api/auth/login', { email: 'ghost@example.com', password: 'nope' })).status, 401);
    assert.equal((await call('/api/auth/signup', { email: 'x', password: '1', name: '<b>' })).status, 400);
    assert.equal((await call('/api/auth/signup', '{bad json')).status, 400);
    fan2 = await signup('two');
  });

  test('authorization: 401 without a token, 403 for fans', async () => {
    for (const path of ['/api/matches/demo/predictions', '/api/matches/demo/chat', '/api/matches/demo/simulate']) assert.equal((await call(path, {})).status, 401, path);
    assert.equal((await call('/api/matches/demo/simulate', {}, fan)).status, 403);
    assert.equal((await call('/api/admin/status', undefined, fan)).status, 403);
    assert.equal((await call('/api/matches/demo/simulate', {}, 'forged.token.value')).status, 401);
    assert.equal((await call('/api/matches/demo/simulate', { delivery: { ...WIDE, runsBat: 4 } }, admin)).status, 400);
    assert.equal((await call('/api/matches/nope/balls?since=0')).status, 404);
  });

  test('predictions: submit, duplicate, lock on a wide, scoring and idempotent settlement', async () => {
    const predict = (token: string, over: number, bucket: string) => call('/api/matches/demo/predictions', { innings: 1, over, bucket }, token);
    assert.equal((await predict(fan, 1, '6-10')).status, 201);
    assert.equal((await predict(fan2, 1, '0-5')).status, 201);
    const dup = await predict(fan, 1, '11+');
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'duplicate_prediction');
    assert.equal((await predict(fan, 3, '0-5')).status, 409, 'only the next over');
    assert.equal((await predict(fan, 1, 'huge')).status, 400);

    await bowl(WIDE);
    const late = await predict(await signup('late'), 1, '0-5');
    assert.equal(late.body.error.code, 'prediction_locked');
    assert.equal((await predict(fan, 2, '0-5')).status, 201, 'next over is open while over 1 is in play');

    await bowl(ball(1), 6); // over 1 = 7 runs: fan exact, fan2 adjacent
    let board = (await call('/api/matches/demo/leaderboard')).body.leaderboard;
    assert.deepEqual(board.map((r: any) => [r.name, r.points, r.correct, r.total]), [['Cricket Fan', 10, 1, 2], ['Fan two', 3, 0, 1]]);

    const { settleOver } = await import('../server/services/game.ts');
    await app.pool.tx((q) => settleOver(q, 'demo', 1, 1, 1));
    board = (await call('/api/matches/demo/leaderboard')).body.leaderboard;
    assert.equal(board[0].points, 10, 'settling twice does not add points');
  });

  test('predictions: a no-ball locks, and an unfinished over is void', async () => {
    await bowl(ball(0)); // over 2 starts, so over 3 opens
    assert.equal((await call('/api/matches/demo/predictions', { innings: 1, over: 3, bucket: '0-5' }, fan2)).status, 201);
    await bowl(ball(0), 5); // completes over 2
    await bowl(NOBALL);
    assert.equal((await call('/api/matches/demo/predictions', { innings: 1, over: 3, bucket: '11+' }, fan)).status, 409);
    await bowl(WICKET, 10); // all out part-way through over 4
    const mine = (await call('/api/matches/demo/predictions/me', undefined, fan2)).body.predictions;
    assert.equal(mine.find((p: any) => p.over === 3).status, 'resolved');
    assert.equal((await call('/api/matches/demo/predictions', { innings: 2, over: 1, bucket: '0-5' }, fan)).status, 201);
    await bowl(WICKET, 10); // second innings all out inside over 2
    const next = (await call('/api/matches/demo/predictions/me', undefined, fan)).body;
    assert.equal(next.eligible.cycle, 2);
    assert.equal(next.eligible.over, 1);
  });

  test('predictions: concurrent submissions and balls stay consistent', async () => {
    const attempts = await Promise.all([
      ...Array.from({ length: 8 }, () => call('/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, fan)),
      bowl(ball(0)),
      ...Array.from({ length: 4 }, () => call('/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, fan2)),
    ]);
    assert.ok(attempts.filter((r) => r.status === 201 && r.body.prediction).length <= 2);
    const rows = await app.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM predictions WHERE cycle = 2 AND over_no = 1 GROUP BY user_id`);
    assert.ok(rows.every((r) => r.n === 1));
    const late = await app.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM predictions p WHERE p.cycle = 2 AND p.created_at > (SELECT min(created_at) FROM balls b WHERE b.cycle = 2 AND b.over_no = p.over_no AND b.innings = p.innings)`);
    assert.equal(late[0]!.n, 0, 'nothing stored after the over started');
  });

  test('balls?since returns every later ball in ascending order across cycles', async () => {
    const all = (await call('/api/matches/demo/balls?since=0')).body.balls;
    assert.deepEqual(all.map((b: any) => b.seq), all.map((_: any, i: number) => i + 1));
    assert.ok(all.every((b: any) => b.type === 'ball'));
    assert.ok(new Set(all.map((b: any) => b.cycle)).size >= 2, 'sequence continues into the next cycle');
    const some = (await call('/api/matches/demo/balls?since=5')).body.balls;
    assert.equal(some[0].seq, 6);
    assert.equal((await call('/api/matches/demo/balls?since=-1')).status, 400);
    assert.deepEqual((await call(`/api/matches/demo/balls?since=${all.length}`)).body, { balls: [] });
  });

  test('websocket: subscribers get ordered balls; reconnect replays exactly the missed ones', async () => {
    const start = (await call('/api/matches')).body.matches[0].lastSeq;
    const [a, b] = [await socket(app.port, start), await socket(app.port, start)];
    await bowl(ball(1), 5);
    await sleep(200);
    b.ws.close();
    await bowl(ball(2), 7);
    const again = await socket(app.port, start + 5);
    await sleep(300);
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    assert.deepEqual(a.seqs(), range(start + 1, start + 12));
    assert.deepEqual(b.seqs(), range(start + 1, start + 5));
    assert.deepEqual(again.seqs(), range(start + 6, start + 12));
    a.ws.close(); again.ws.close();
  });

  test('websocket: replay races live deliveries without gaps or duplicates', async () => {
    for (let i = 0; i < 12; i++) await bowl(ball(0), 30);
    let running = true;
    const writer = (async () => { while (running) await tick(app.pool, app.bus, 'demo'); })();
    const clients = [];
    for (let i = 0; i < 10; i++) { clients.push(await socket(app.port, 0)); await sleep(20); }
    await sleep(500);
    running = false;
    await writer;
    await sleep(1500);
    const last = (await call('/api/matches')).body.matches[0].lastSeq;
    for (const c of clients) {
      assert.equal(c.seqs().length, last);
      assert.ok(c.seqs().every((seq, i) => seq === i + 1));
      c.ws.close();
    }
  });

  test('websocket: bad requests are closed; a lost publish is repaired from the database', async () => {
    for (const [since, id, code] of [[0, 'nope', 1008], [-1, 'demo', 1008]] as const) {
      const s = await socket(app.port, since, id);
      await sleep(100);
      assert.equal(s.code(), code);
    }
    const s = await socket(app.port, null);
    await sleep(100);
    const deaf = { publish() {}, subscribe() {}, close() {} };
    const lost = await tick(app.pool, deaf, 'demo');
    await sleep(1400);
    assert.deepEqual(s.seqs(), [lost.seq]);
    s.ws.close();
  });

  test('websocket: a cursor from before a history reset is told the real position', async () => {
    const last = (await call('/api/matches')).body.matches[0].lastSeq;
    const s = await socket(app.port, last + 500);
    await sleep(200);
    assert.equal(s.events.find((e) => e.type === 'ready').seq, last);
    await bowl(ball(0));
    await sleep(100);
    assert.deepEqual(s.seqs(), [last + 1]);
    s.ws.close();
  });

  test('chat: broadcast, 422 rules and AI rejection, XSS stays text, 429', async () => {
    const watcher = await socket(app.port, null);
    const say = (text: string, token = fan) => call('/api/matches/demo/chat', { text }, token);
    const ok = await say('Great shot!');
    assert.equal(ok.status, 201);
    assert.equal(ok.body.message.moderation, 'ai');
    assert.equal((await say('I will kill you')).status, 422);
    assert.equal((await say('what a clown you are')).status, 422);
    assert.equal((await say('<img src=x onerror=alert(1)>')).status, 201);
    assert.equal((await say('x'.repeat(281))).status, 400);
    assert.equal((await say('five')).status, 201);
    const sixth = await say('six');
    assert.equal(sixth.status, 429);
    assert.ok(Number(sixth.headers.get('retry-after')) >= 1);
    assert.equal((await say('different user', fan2)).status, 201);
    await sleep(200);
    const texts = watcher.events.filter((e) => e.type === 'chat').map((e) => e.message.text);
    assert.deepEqual(texts, ['Great shot!', '<img src=x onerror=alert(1)>', 'five', 'different user']);
    const history = (await call('/api/matches/demo/chat')).body.messages;
    assert.equal(history.length, 4);
    watcher.ws.close();
  });

  test('chat: fails closed when the moderation provider is down', async () => {
    llm.state.fail = true;
    const r = await call('/api/matches/demo/chat', { text: 'is anyone there' }, fan2);
    llm.state.fail = false;
    assert.equal(r.status, 503);
    assert.equal((await call('/api/matches/demo/chat')).body.messages.length, 4);
  });

  test('ask: grounded answers, refusals, and ungrounded model text is discarded', async () => {
    await bowl(ball(4), 2);
    const ask = async (question: string) => (await call('/api/matches/demo/ask', { question })).body;
    assert.match((await ask('Who is the top scorer?')).answer, /Top scorer/);
    assert.match((await ask('How quickly are they scoring per over?')).answer, /run rate is \d+\.\d{2}/, 'model classifies paraphrases');
    assert.equal((await ask('Who will win the match?')).answer, "I don't have enough match data to answer that question.");
    const beforeSummary = llm.state.calls.filter(c=>c.system.startsWith('Rewrite')).length;
    const summary = (await ask('Give me a match summary')).answer;
    assert.doesNotMatch(summary, /999/);
    assert.match(summary, /are [0-9]+\/[0-9]+ after/);
    assert.equal(llm.state.calls.filter(c=>c.system.startsWith('Rewrite')).length,beforeSummary);
    assert.ok(llm.state.calls.every((c) => c.auth === 'Bearer stub-key'));
    assert.equal((await call('/api/matches/demo/ask', { question: '' })).status, 400);
  });

  test('commentary: never delays delivery, retries after failure, then persists', async () => {
    llm.state.delayMs = 3000;
    const s = await socket(app.port, null);
    await sleep(100);
    const t0 = Date.now();
    const made = (await bowl(ball(1))).body.balls[0];
    await sleep(150);
    const got = s.events.find((e) => e.type === 'ball' && e.seq === made.seq);
    assert.ok(got && got.receivedAt - t0 < 1000, 'ball arrived while the model was still busy');
    assert.equal(got.commentary, null);

    llm.state.delayMs = 0;
    llm.state.fail = true;
    const second = (await bowl(ball(2))).body.balls[0];
    let job = { status: 'pending', attempts: 0 };
    for (let i = 0; i < 40 && job.attempts === 0; i++) {
      await sleep(250);
      [job] = await app.pool.query<any>(`SELECT status, attempts FROM commentary_jobs WHERE key = $1`, [`demo:${second.seq}`]) as [typeof job];
    }
    assert.ok(job.attempts >= 1 && job.status !== 'done', JSON.stringify(job));
    assert.equal((await call(`/api/matches/demo/balls?since=${second.seq - 1}`)).body.balls[0].commentarySource, 'fallback');
    llm.state.fail = false;
    for (let i = 0; i < 80 && job.status !== 'done'; i++) {
      await sleep(500);
      [job] = await app.pool.query<any>(`SELECT status, attempts FROM commentary_jobs WHERE key = $1`, [`demo:${second.seq}`]);
    }
    assert.equal(job.status, 'done', JSON.stringify(job));
    const stored = (await call(`/api/matches/demo/balls?since=${second.seq - 1}`)).body.balls[0];
    assert.equal(stored.commentarySource, 'ai');
    assert.ok(s.events.some((e) => e.type === 'commentary' && e.seq === second.seq));
    s.ws.close();
  });

  test('commentary: running out of provider quota pauses jobs without using up their attempts', async () => {
    Object.assign(llm.state, { fail: true, status: 429 });
    const made = (await bowl(ball(1))).body.balls[0];
    const job = async () => (await app.pool.query<{ status: string; attempts: number; last_error: string | null }>('SELECT status, attempts, last_error FROM commentary_jobs WHERE key = $1', [`demo:${made.seq}`]))[0]!;
    for (let i = 0; i < 30 && !(await job()).last_error; i++) await sleep(100);
    const calls = llm.state.calls.length;
    await sleep(1800);
    assert.ok(llm.state.calls.length <= calls + 2, 'the worker waits instead of hammering the provider');
    assert.equal((await job()).attempts, 0);
    Object.assign(llm.state, { fail: false, status: 503 });
    for (let i = 0; i < 60 && (await job()).status !== 'done'; i++) await sleep(200);
    assert.equal((await job()).status, 'done');
  });

  test('lock and leaderboard updates are broadcast, and the cycle result is stored', async () => {
    const s = await socket(app.port, null);
    await sleep(100);
    await bowl(WICKET, 10);
    await bowl(WICKET, 10); // finishes the cycle whichever innings was in play
    await bowl(WICKET, 10);
    await sleep(300);
    const lock = s.events.find((e) => e.type === 'lock');
    assert.ok(lock && lock.locked.over >= 1, 'lock event');
    assert.ok(s.events.some((e) => e.type === 'leaderboard'), 'leaderboard event');
    const done = await app.pool.query<{ result: string }>('SELECT result FROM game_cycles WHERE ended_at IS NOT NULL');
    assert.ok(done.length >= 1 && done.every((r) => /won by|tied/.test(r.result)));
    s.ws.close();
  });

  test('push: subscribe, a wicket sends an encrypted request, unsubscribe removes it', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/test-device';
    const ua = createECDH('prime256v1');
    const sub = { endpoint, keys: { p256dh: ua.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
    assert.equal((await call('/api/push/subscribe', sub, fan)).status, 201);
    assert.equal((await call('/api/push/subscribe', { ...sub, endpoint: 'https://internal.example/x' }, fan)).status, 400);
    const real = globalThis.fetch;
    const sent: { headers: Record<string, string>; bytes: number }[] = [];
    // Only the outbound call to the push service is intercepted.
    globalThis.fetch = (async (input: any, init: any) => {
      if (String(input) !== endpoint) return real(input, init);
      sent.push({ headers: init.headers, bytes: init.body.length });
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    try {
      await bowl(WICKET);
      await sleep(300);
    } finally { globalThis.fetch = real; }
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.headers.authorization!, /^vapid t=.+, k=.+/);
    assert.equal(sent[0]!.headers['content-encoding'], 'aes128gcm');
    assert.ok(sent[0]!.bytes > 100);
    assert.equal((await call('/api/push/unsubscribe', { endpoint }, fan)).status, 200);
    assert.equal((await app.pool.query('SELECT 1 FROM push_subscriptions')).length, 0);
  });

  test('security: login limit, CORS allow-list, SQL text stays data, body size limit', async () => {
    // A second instance with a small limit: reaching 1000 hashed logins inside the 60 s window depends on CPU speed.
    const strict = await boot({ AUTH_RATE_LIMIT: '3' });
    try {
      const login = async (email: string) => (await http(strict.port)('/api/auth/login', { email, password: 'x' })).status;
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) codes.push(await login('brute@example.com'));
      assert.deepEqual(codes, [401, 401, 401, 429]);
      const spread: number[] = [];
      for (let i = 0; i < 12; i++) spread.push(await login(`brute${i}@example.com`));
      assert.equal(spread[0], 401);
      assert.equal(spread.at(-1), 429, 'changing the email does not avoid the limit');
    } finally { await strict.stop(); }
    const cors = async (origin: string) => (await fetch(`http://localhost:${app.port}/api/health`, { headers: { origin } })).headers.get('access-control-allow-origin');
    assert.equal(await cors('https://allowed.test'), 'https://allowed.test');
    assert.equal(await cors('https://evil.test'), null);
    assert.equal((await call('/api/auth/login', { email: "' OR 1=1 --", password: 'x' })).status, 401);
    assert.equal((await call('/api/matches/demo%27%3B%20DROP%20TABLE%20users%3B--/balls')).status, 404);
    assert.equal((await call('/api/auth/login', { email: 'a'.repeat(20_000), password: 'x' })).status, 413);
  });

  test('innings summary has exactly three highlights', async () => {
    const { match } = (await call('/api/matches/demo')).body;
    assert.ok(match.summaries.length >= 1);
    for (const s of match.summaries) assert.equal(s.highlights.length, 3);
  });

  test('admin status exposes no secrets', async () => {
    const r = await call('/api/admin/status', undefined, admin);
    assert.equal(r.status, 200);
    const text = JSON.stringify(r.body);
    for (const secret of ['stub-key', 'test-secret', 'krik_local', 'argon2id', 'Admin-test-pass']) assert.ok(!text.includes(secret), secret);
    assert.equal(typeof r.body.websockets, 'number');
  });
});

describe('two instances with Redis Pub/Sub', () => {
  test('both receive every ball, replay is correct, one simulator owns the match', async () => {
    await resetDb();
    const env = { REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379', REDIS_CHANNEL_PREFIX: `t${process.pid}`, SIMULATOR_ENABLED: 'true', SIMULATOR_INTERVAL_MS: '150' };
    const a = await boot(env);
    await sleep(400);
    const b = await boot(env);
    try {
      const sa = await socket(a.port, 0), sb = await socket(b.port, 0);
      await sleep(1500);
      assert.equal([a, b].filter((x) => x.simulator.status.owner).length, 1);
      assert.equal(b.simulator.status.ticks, 0);
      await a.simulator.stop(); // the standby must take over
      await sleep(2000);
      assert.equal(b.simulator.status.owner, true);
      assert.ok(b.simulator.status.ticks > 3);
      await b.simulator.stop();
      await sleep(1500);
      const last = (await http(b.port)('/api/matches')).body.matches[0].lastSeq;
      for (const s of [sa, sb]) {
        assert.equal(s.seqs().length, last);
        assert.ok(s.seqs().every((seq, i) => seq === i + 1));
      }
      const late = await socket(a.port, last - 5);
      await sleep(300);
      assert.equal(late.seqs().length, 5);
      [sa, sb, late].forEach((s) => s.ws.close());
    } finally { await a.stop(); await b.stop(); }
  });

  test('redis outage: local clients keep every event, the other instance catches up, and pub/sub resumes', async () => {
    await resetDb();
    const target = new URL(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379');
    const links = new Set<net.Socket>();
    let up = true;
    const proxy = net.createServer((c) => {
      if (!up) return void c.destroy();
      const r = net.connect(Number(target.port || 6379), target.hostname);
      for (const x of [c, r]) { links.add(x); x.on('error', () => {}); x.on('close', () => { c.destroy(); r.destroy(); links.delete(x); }); }
      c.pipe(r); r.pipe(c);
    });
    await new Promise<void>((r) => proxy.listen(0, r));
    const env = { REDIS_URL: `redis://localhost:${(proxy.address() as net.AddressInfo).port}`, REDIS_CHANNEL_PREFIX: `f${process.pid}`, MODERATION_FAIL_MODE: 'rules' };
    const a = await boot(env), b = await boot(env);
    try {
      const call = http(a.port);
      const fan = (await call('/api/auth/signup', { email: 'r@example.com', password: 'SecurePassword123!', name: 'Redis Fan' })).body.token;
      const say = (text: string) => call('/api/matches/demo/chat', { text }, fan);
      const sa = await socket(a.port, 0), sb = await socket(b.port, 0);
      const chats = (s: typeof sa) => s.events.filter((e) => e.type === 'chat').map((e) => e.message.text);
      await sleep(1500); // both subscriptions in place
      assert.equal((await say('one')).status, 201);
      for (let i = 0; i < 30 && !chats(sb).length; i++) await sleep(100);
      up = false; links.forEach((l) => l.destroy());
      await sleep(100);
      assert.equal((await say('two')).status, 201, 'rate limiting falls back to memory');
      for (let i = 0; i < 3; i++) await tick(a.pool, a.bus, 'demo');
      await sleep(1500);
      up = true;
      await sleep(2000);
      assert.equal((await say('three')).status, 201);
      await tick(a.pool, a.bus, 'demo');
      for (let i = 0; i < 30 && sb.seqs().length < 4; i++) await sleep(100);
      assert.deepEqual(chats(sa), ['one', 'two', 'three'], 'no loss and no echo on the publishing instance');
      assert.deepEqual(chats(sb), ['one', 'three']);
      for (const s of [sa, sb]) { assert.deepEqual(s.seqs(), [1, 2, 3, 4]); s.ws.close(); }
    } finally { await a.stop(); await b.stop(); proxy.close(); links.forEach((l) => l.destroy()); }
  });
});
