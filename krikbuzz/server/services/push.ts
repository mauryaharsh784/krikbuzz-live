// Web Push: VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291) with node:crypto.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';
import type { Pool } from '../db/pg.ts';
import type { Config } from '../config.ts';

export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }

/** Only real browser push services, so a subscription cannot make the server call arbitrary hosts. */
export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname);
  } catch { return false; }
}

export function encrypt(payload: Buffer, sub: Subscription): Buffer {
  const ua = Buffer.from(sub.keys.p256dh, 'base64url');
  const auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = createECDH('prime256v1');
  const server = ecdh.generateKeys();
  const shared = ecdh.computeSecret(ua);
  const salt = randomBytes(16);
  const hkdf = (ikm: Buffer, s: Buffer, info: Buffer, len: number) => Buffer.from(hkdfSync('sha256', ikm, s, info, len));
  const ikm = hkdf(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, server]), 32);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096);
  header[4] = server.length;
  return Buffer.concat([salt, header, server, body]);
}

export function vapidHeader(endpoint: string, c: Config): string {
  const pub = Buffer.from(c.VAPID_PUBLIC_KEY!, 'base64url');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: c.VAPID_PRIVATE_KEY!, x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: c.VAPID_SUBJECT })}`;
  const sig = sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${data}.${sig}, k=${c.VAPID_PUBLIC_KEY}`;
}

export async function sendWicketPush(pool: Pool, c: Config, text: string): Promise<void> {
  if (!c.VAPID_PUBLIC_KEY || !c.VAPID_PRIVATE_KEY) return;
  const subs = await pool.query<{ endpoint: string; p256dh: string; auth: string }>('SELECT endpoint, p256dh, auth FROM push_subscriptions LIMIT 1000');
  await Promise.allSettled(subs.map(async (s) => {
    const res = await fetch(s.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { authorization: vapidHeader(s.endpoint, c), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '60', urgency: 'high' },
      body: new Uint8Array(encrypt(Buffer.from(JSON.stringify({ title: 'Wicket!', body: text })), { endpoint: s.endpoint, keys: s })),
    });
    if (res.status === 404 || res.status === 410) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [s.endpoint]);
  }));
}
