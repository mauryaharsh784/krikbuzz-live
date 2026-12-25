// Usage: node scripts/loadtest.ts [url] [clients] [seconds]
// Latency = client receive time minus the ball's server timestamp (taken just before commit),
// so run it on the server's machine or with synchronised clocks.
import { WebSocket } from 'ws';

const url = process.argv[2] ?? 'http://localhost:3000';
const count = Number(process.argv[3] ?? 50);
const seconds = Number(process.argv[4] ?? 60);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lastSeq = async () => ((await (await fetch(`${url}/api/matches`)).json()) as { matches: { lastSeq: number }[] }).matches[0]!.lastSeq;

interface Peer { got: number[]; latencies: number[]; ws: WebSocket; last: number; replayed: number }
const connect = (p: Peer) => new Promise<void>((resolve, reject) => {
  let replaying = true;
  p.ws = new WebSocket(`${url.replace(/^http/, 'ws')}/ws?matchId=demo&since=${p.last}`);
  p.ws.on('open', () => resolve());
  p.ws.on('error', reject);
  p.ws.on('message', (raw: Buffer) => {
    const e = JSON.parse(raw.toString()) as { type: string; seq: number; timestamp: string };
    if (e.type === 'ready') replaying = false;
    if (e.type !== 'ball') return;
    p.got.push(e.seq);
    p.last = e.seq;
    if (replaying) p.replayed++; else p.latencies.push(Date.now() - Date.parse(e.timestamp));
  });
});

const start = await lastSeq();
const peers: Peer[] = Array.from({ length: count }, () => ({ got: [], latencies: [], ws: null as never, last: start, replayed: 0 }));
await Promise.all(peers.map(connect));
const connected = peers.filter((p) => p.ws.readyState === WebSocket.OPEN).length;

// Midway, a fifth of the clients drop for 10 s and resume from their last sequence.
const dropped = peers.slice(0, Math.floor(count / 5));
await sleep(seconds * 400);
dropped.forEach((p) => p.ws.terminate());
await sleep(10_000);
await Promise.all(dropped.map(connect));
await sleep(Math.max(0, seconds * 600 - 10_000));

const end = await lastSeq();
await sleep(1500);
const expected = end - start;
let received = 0, missing = 0, duplicates = 0, disordered = 0;
for (const p of peers) {
  const inRange = p.got.filter((s) => s <= end);
  const unique = new Set(inRange);
  received += unique.size;
  missing += expected - unique.size;
  duplicates += inRange.length - unique.size;
  disordered += inRange.filter((s, i) => i > 0 && s <= inRange[i - 1]!).length;
  p.ws.close();
}
const lat = peers.flatMap((p) => p.latencies).sort((a, b) => a - b);
const pct = (q: number) => lat[Math.min(lat.length - 1, Math.floor(q * lat.length))];
const report = {
  date: new Date().toISOString(), url, durationSeconds: seconds, clientsRequested: count, clientsConnected: connected,
  clientsReconnected: dropped.length, deliveriesGenerated: expected, deliveriesExpected: expected * count, deliveriesReceived: received,
  missing, duplicates, outOfOrder: disordered, replayedAfterReconnect: peers.reduce((n, p) => n + p.replayed, 0),
  liveLatencyMs: { samples: lat.length, p50: pct(0.5), p95: pct(0.95), max: lat.at(-1) },
};
console.log(JSON.stringify(report, null, 2));
process.exit(missing || duplicates || disordered || (lat.at(-1) ?? 0) > 1000 ? 1 : 0);
