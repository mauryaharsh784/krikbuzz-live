// One instance owns a match's auto-play, enforced by a session advisory lock. Ticks run on
// the connection that holds the lock, so losing the lock also stops the writes.
import { Connection } from '../db/pg.ts';
import type { Bus } from './bus.ts';
import { tick } from './game.ts';

export class Simulator {
  private conn: Connection | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private running: Promise<void> = Promise.resolve();
  status = { owner: false, ticks: 0, errors: 0, lastTickAt: null as string | null };
  private url: string; private bus: Bus; private matchId: string; private intervalMs: number;
  constructor(url: string, bus: Bus, matchId: string, intervalMs: number) {
    this.url = url; this.bus = bus; this.matchId = matchId; this.intervalMs = intervalMs;
  }

  start(): void { this.stopped = false; this.schedule(0); }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => { this.running = this.step(); }, ms);
  }

  private async step(): Promise<void> {
    const started = Date.now();
    let wait = this.intervalMs;
    try {
      if (!this.conn || this.conn.dead) { this.conn = await Connection.open(this.url, 15_000); this.status.owner = false; }
      if (!this.status.owner) {
        const [r] = await this.conn.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`sim:${this.matchId}`]);
        this.status.owner = r!.ok;
      }
      if (this.status.owner) {
        await tick(this.conn, this.bus, this.matchId);
        this.status.ticks++;
        this.status.lastTickAt = new Date().toISOString();
        wait = Math.max(0, this.intervalMs - (Date.now() - started));
      } else wait = 1000; // standby: take over quickly if the owner dies
    } catch (e) {
      this.status.errors++;
      this.status.owner = false;
      this.conn?.close();
      this.conn = null;
      console.error('simulator:', (e as Error).message);
      wait = 1000;
    }
    this.schedule(wait);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
    this.conn?.close();
    this.conn = null;
    this.status.owner = false;
  }
}
