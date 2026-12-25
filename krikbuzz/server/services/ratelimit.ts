// Sliding-window log. Redis (atomic Lua) when available, per-process memory otherwise.
import { randomUUID } from 'node:crypto';
import type { Redis } from '../db/redis.ts';

const SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[3]) then
  redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 0
end
local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
return math.max(1, first[2] + ARGV[2] - ARGV[1])`;

export class RateLimiter {
  private hits = new Map<string, number[]>();
  private redis: Redis | null;
  private now: () => number;
  constructor(redis: Redis | null = null, now: () => number = Date.now) { this.redis = redis; this.now = now; }

  /** Returns 0 when allowed, otherwise milliseconds until a slot frees up. */
  async take(key: string, limit: number, windowMs: number): Promise<number> {
    const now = this.now();
    if (this.redis?.connected) {
      try { return Number(await this.redis.command('EVAL', SCRIPT, 1, `rl:${key}`, now, windowMs, limit, randomUUID())); } catch { /* fall back to memory */ }
    }
    if (this.hits.size > 20000) this.hits.clear();
    const log = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    this.hits.set(key, log);
    if (log.length >= limit) return log[0]! + windowMs - now;
    log.push(now);
    return 0;
  }
}
