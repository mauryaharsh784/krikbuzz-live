import { argon2, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Queryable } from '../db/pg.ts';
import type { User } from '../../shared/types.ts';

const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const derive = (password: string, nonce: Buffer, p: typeof PARAMS) =>
  new Promise<Buffer>((res, rej) => argon2('argon2id', { message: password, nonce, ...p }, (e, key) => (e ? rej(e) : res(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, PARAMS);
  return ['argon2id', PARAMS.memory, PARAMS.passes, PARAMS.parallelism, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, memory, passes, parallelism, salt, hash] = stored.split('$');
  if (alg !== 'argon2id' || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt!, 'base64url'), { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism), tagLength: expected.length });
  return timingSafeEqual(actual, expected);
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function signToken(userId: string, secret: string, ttlSeconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId, iat: now, exp: now + ttlSeconds })}`;
  return `${data}.${sign(data, secret)}`;
}

/** Returns the subject, or null for anything invalid or expired. The algorithm is fixed, never read from the token. */
export function verifyToken(token: string, secret: string): string | null {
  const [head, body, signature, extra] = token.split('.');
  if (!head || !body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(`${head}.${body}`, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as { sub?: unknown; exp?: unknown };
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number' || payload.exp < Date.now() / 1000) return null;
    return payload.sub;
  } catch { return null; }
}

/** Creates or updates the configured administrator. Signup can never produce this role. */
export async function ensureAdmin(db: Queryable, email: string, password: string): Promise<void> {
  await db.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Match Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email.toLowerCase(), await hashPassword(password)]);
}

export async function userById(db: Queryable, id: string): Promise<User | null> {
  return (await db.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id]))[0] ?? null;
}
