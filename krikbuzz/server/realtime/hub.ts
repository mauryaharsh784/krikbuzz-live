// WebSocket fan-out. Each client has a cursor (last ball sequence sent). Live balls are sent
// only when they are exactly cursor+1; anything else raises a target and the client is
// caught up from the database. Replay and live delivery therefore cannot interleave.
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { Ball, ServerEvent } from '../../shared/types.ts';

export interface BallStore {
  lastSeq(matchId: string): Promise<number | null>;
  balls(matchId: string, since: number, limit: number): Promise<Ball[]>;
}
export interface Socket { readyState: number; bufferedAmount: number; send(d: string): void; close(code?: number, reason?: string): void; terminate(): void }

const PAGE = 200;
const SOFT_LIMIT = 256 * 1024;
const HARD_LIMIT = 1024 * 1024;

export class Client {
  pumping = false;
  ready = false;
  target = 0;
  alive = true;
  socket: Socket; matchId: string; cursor: number; private store: BallStore;
  constructor(socket: Socket, matchId: string, cursor: number, store: BallStore) {
    this.socket = socket; this.matchId = matchId; this.cursor = cursor; this.store = store;
  }

  send(event: ServerEvent): void {
    if (this.socket.readyState !== 1) return;
    // A client this far behind would only grow server memory; it reconnects and replays.
    if (this.socket.bufferedAmount > HARD_LIMIT) return this.socket.terminate();
    this.socket.send(JSON.stringify(event));
  }

  onBall(ball: Ball): void {
    if (!this.pumping && ball.seq === this.cursor + 1) { this.cursor = ball.seq; this.send(ball); }
    else if (ball.seq > this.cursor) { this.target = Math.max(this.target, ball.seq); void this.pump(); }
  }

  async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      let page = PAGE;
      let waited = 0;
      while (this.socket.readyState === 1 && (page === PAGE || this.cursor < this.target)) {
        if (this.socket.bufferedAmount > SOFT_LIMIT) {
          if ((waited += 50) > 10_000) return this.socket.terminate();
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        const balls = await this.store.balls(this.matchId, this.cursor, PAGE);
        for (const b of balls) { this.cursor = b.seq; this.send(b); }
        page = balls.length;
        if (page === 0) break;
      }
      if (!this.ready) { this.ready = true; this.send({ type: 'ready', seq: this.cursor }); }
    } catch {
      this.socket.close(1011, 'replay failed');
    } finally {
      this.pumping = false;
    }
  }
}

export class Hub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<Client>>();
  private timers: NodeJS.Timeout[];
  private store: BallStore;
  stats = { total: 0, terminated: 0 };

  constructor(server: Server, store: BallStore, maxClients = 10_000) {
    this.store = store;
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024, perMessageDeflate: false });
    this.wss.on('connection', (ws, req) => void this.accept(ws, req, maxClients));
    this.timers = [
      setInterval(() => void this.reconcile(), 1000),
      setInterval(() => this.ping(), 15_000),
    ];
  }

  private async accept(ws: WebSocket, req: IncomingMessage, maxClients: number): Promise<void> {
    ws.on('error', () => {});
    if (this.wss.clients.size > maxClients) return ws.close(1013, 'server busy');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const matchId = url.searchParams.get('matchId') ?? '';
    const raw = url.searchParams.get('since');
    if (raw !== null && !/^\d{1,9}$/.test(raw)) return ws.close(1008, 'invalid since');
    let last: number | null;
    try { last = await this.store.lastSeq(matchId); } catch { return ws.close(1011, 'unavailable'); }
    if (last === null) return ws.close(1008, 'unknown match');
    if (ws.readyState !== WebSocket.OPEN) return;
    // A cursor ahead of the match means its history was reset; `ready` then reports the lower number.
    const client = new Client(ws, matchId, raw === null ? last : Math.min(Number(raw), last), this.store);
    let room = this.rooms.get(matchId);
    if (!room) this.rooms.set(matchId, (room = new Set()));
    room.add(client); // join before replaying, so no publish can fall between the two
    this.stats.total++;
    ws.on('pong', () => { client.alive = true; });
    ws.on('close', () => { room.delete(client); if (!room.size) this.rooms.delete(matchId); });
    void client.pump();
  }

  broadcast(matchId: string, event: ServerEvent): void {
    for (const c of this.rooms.get(matchId) ?? []) {
      if (event.type === 'ball') c.onBall(event); else c.send(event);
    }
  }

  /** Repairs lost pub/sub messages and doubles as the application heartbeat source. */
  private async reconcile(): Promise<void> {
    for (const [matchId, room] of this.rooms) {
      const last = await this.store.lastSeq(matchId).catch(() => null);
      if (last === null) continue;
      const at = new Date().toISOString();
      for (const c of room) {
        if (c.cursor < last) { c.target = Math.max(c.target, last); void c.pump(); }
        c.send({ type: 'hb', seq: last, at });
      }
    }
  }

  private ping(): void {
    for (const room of this.rooms.values()) {
      for (const c of room) {
        const ws = c.socket as WebSocket;
        if (!c.alive) { this.stats.terminated++; ws.terminate(); continue; }
        c.alive = false;
        ws.ping();
      }
    }
  }

  get connections(): number { return this.wss.clients.size; }

  close(): void {
    this.timers.forEach(clearInterval);
    for (const ws of this.wss.clients) ws.close(1001, 'server shutting down');
    this.wss.close();
  }
}
