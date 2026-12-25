// Event fan-out. Local by default; Redis Pub/Sub when REDIS_URL is set so every
// instance's WebSocket hub receives events published by any instance.
import { randomUUID } from 'node:crypto';
import { Redis } from '../db/redis.ts';
import type { ServerEvent } from '../../shared/types.ts';

export type Handler = (matchId: string, event: ServerEvent) => void;
export interface Bus {
  publish(matchId: string, event: ServerEvent): void;
  subscribe(handler: Handler): void;
  close(): void;
}

export function localBus(): Bus {
  const handlers: Handler[] = [];
  return {
    publish: (m, e) => handlers.forEach((h) => h(m, e)),
    subscribe: (h) => void handlers.push(h),
    close: () => void (handlers.length = 0),
  };
}

export function redisBus(url: string, prefix: string): Bus {
  const pub = new Redis(url);
  const sub = new Redis(url);
  const handlers: Handler[] = [];
  const channel = `${prefix}:events`;
  const origin = randomUUID();
  sub.subscribe(channel, (raw) => {
    const m = JSON.parse(raw) as { origin?: string; matchId: string; event: ServerEvent };
    if (m.origin !== origin) handlers.forEach((h) => h(m.matchId, m.event));
  });
  return {
    // This instance's own clients never depend on Redis. For the others, a lost ball is
    // repaired by each hub's database reconciliation.
    publish: (matchId, event) => {
      handlers.forEach((h) => h(matchId, event));
      pub.command('PUBLISH', channel, JSON.stringify({ origin, matchId, event })).catch(() => {});
    },
    subscribe: (h) => void handlers.push(h),
    close: () => { pub.close(); sub.close(); },
  };
}
