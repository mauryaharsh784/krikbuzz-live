// Small PostgreSQL client (wire protocol v3): trust/cleartext/md5/SCRAM auth, TLS,
// parameterised extended queries (values never enter the SQL text), pooling and transactions.
import net from 'node:net';
import tls from 'node:tls';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

export type Param = string | number | boolean | null | object;
export type Row = Record<string, any>;
export interface Queryable {
  query<T = Row>(sql: string, params?: Param[]): Promise<T[]>;
}

export class PgError extends Error {
  code: string; constraint: string | undefined;
  constructor(f: Record<string, string>) { super(f.M ?? 'database error'); this.code = f.C ?? ''; this.constraint = f.n; }
}

const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const int16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const cstr = (s: string) => Buffer.from(s + '\0');
const message = (tag: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(tag), int32(body.length + 4), body]);
};

function decode(oid: number, v: string): unknown {
  switch (oid) {
    case 16: return v === 't';
    case 20: case 21: case 23: case 700: case 701: case 1700: return Number(v);
    case 114: case 3802: return JSON.parse(v);
    case 1184: return new Date(v).toISOString();
    default: return v;
  }
}

function fields(body: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < body.length && body[i] !== 0) {
    const end = body.indexOf(0, i + 1);
    out[String.fromCharCode(body[i]!)] = body.toString('utf8', i + 1, end);
    i = end + 1;
  }
  return out;
}

interface Pending { resolve: (rows: Row[]) => void; reject: (e: Error) => void; rows: Row[]; cols: { name: string; oid: number }[]; error?: Error }

const CONNECT_TIMEOUT_MS = 10_000;

export class Connection implements Queryable {
  private socket!: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  dead = false;
  private queryTimeoutMs = 0;

  /** A query that outlives queryTimeoutMs drops the connection: a half-open socket would otherwise hang forever. */
  static async open(url: string, queryTimeoutMs = 0): Promise<Connection> {
    const c = new Connection();
    c.queryTimeoutMs = queryTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('database connection timed out')), CONNECT_TIMEOUT_MS); });
    try { await Promise.race([c.connect(new URL(url)), late]); } catch (e) { c.dead = true; c.socket?.destroy(); throw e; } finally { clearTimeout(timer); }
    return c;
  }

  private async connect(u: URL): Promise<void> {
    const host = u.hostname || 'localhost';
    const port = Number(u.port || 5432);
    const user = decodeURIComponent(u.username);
    const password = decodeURIComponent(u.password);
    const sslmode = u.searchParams.get('sslmode');
    let socket: net.Socket = net.connect({ host, port });
    this.socket = socket;
    await new Promise<void>((res, rej) => { socket.once('connect', res); socket.once('error', rej); });
    if (sslmode && sslmode !== 'disable') {
      socket.write(Buffer.concat([int32(8), int32(80877103)]));
      const answer = await new Promise<Buffer>((res, rej) => { socket.once('data', res); socket.once('error', rej); });
      if (answer[0] !== 0x53) throw new Error('server refused TLS');
      const secure = tls.connect({ socket, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: sslmode !== 'no-verify' });
      await new Promise<void>((res, rej) => { secure.once('secureConnect', res); secure.once('error', rej); });
      socket = secure;
    }
    this.socket = socket;
    socket.setKeepAlive(true);

    const params = Buffer.concat([cstr('user'), cstr(user), cstr('database'), cstr(u.pathname.slice(1) || user), cstr('TimeZone'), cstr('UTC'), Buffer.from([0])]);
    await new Promise<void>((ready, fail) => {
      let nonce = '', firstBare = '', serverSig = '';
      const onData = (chunk: Buffer) => {
        try {
          for (const [tag, body] of this.frames(chunk)) {
            if (tag === 'E') throw new PgError(fields(body));
            if (tag === 'Z') { socket.off('data', onData); socket.on('data', (d: Buffer) => this.onData(d)); ready(); return; }
            if (tag !== 'R') continue;
            const kind = body.readInt32BE(0);
            if (kind === 3) socket.write(message('p', cstr(password)));
            else if (kind === 5) {
              const md5 = (x: string | Buffer) => createHash('md5').update(x).digest('hex');
              socket.write(message('p', cstr('md5' + md5(Buffer.concat([Buffer.from(md5(password + user)), body.subarray(4, 8)])))));
            } else if (kind === 10) {
              nonce = randomBytes(18).toString('base64');
              firstBare = `n=,r=${nonce}`;
              const first = Buffer.from('n,,' + firstBare);
              socket.write(message('p', cstr('SCRAM-SHA-256'), int32(first.length), first));
            } else if (kind === 11) {
              const server = body.toString('utf8', 4);
              const a = Object.fromEntries(server.split(',').map((p) => [p[0]!, p.slice(2)]));
              if (!a.r?.startsWith(nonce)) throw new Error('SCRAM nonce mismatch');
              const hmac = (k: Buffer, d: string) => createHmac('sha256', k).update(d).digest();
              const salted = pbkdf2Sync(password, Buffer.from(a.s!, 'base64'), Number(a.i), 32, 'sha256');
              const clientKey = hmac(salted, 'Client Key');
              const withoutProof = `c=biws,r=${a.r}`;
              const auth = `${firstBare},${server},${withoutProof}`;
              const sig = hmac(createHash('sha256').update(clientKey).digest(), auth);
              const proof = Buffer.from(clientKey.map((x, i) => x ^ sig[i]!)).toString('base64');
              serverSig = hmac(hmac(salted, 'Server Key'), auth).toString('base64');
              socket.write(message('p', Buffer.from(`${withoutProof},p=${proof}`)));
            } else if (kind === 12) {
              if (body.toString('utf8', 4) !== `v=${serverSig}`) throw new Error('SCRAM server signature mismatch');
            } else if (kind !== 0) throw new Error(`unsupported auth method ${kind}`);
          }
        } catch (e) { socket.destroy(); fail(e as Error); }
      };
      socket.on('data', onData);
      socket.once('error', fail);
      socket.once('close', () => fail(new Error('database closed the connection')));
      socket.write(Buffer.concat([int32(params.length + 8), int32(196608), params]));
    });
    const lost = () => { this.dead = true; this.pending?.reject(new Error('database connection lost')); this.pending = null; };
    socket.on('error', lost);
    socket.on('close', lost);
  }

  private *frames(chunk: Buffer): Generator<[string, Buffer]> {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 5) {
      const len = this.buffer.readInt32BE(1);
      if (this.buffer.length < len + 1) return;
      const tag = String.fromCharCode(this.buffer[0]!);
      const body = this.buffer.subarray(5, len + 1);
      this.buffer = this.buffer.subarray(len + 1);
      yield [tag, body];
    }
  }

  private onData(chunk: Buffer): void {
    for (const [tag, body] of this.frames(chunk)) {
      const p = this.pending;
      if (!p) continue;
      if (tag === 'T') {
        p.cols = [];
        let i = 2;
        for (let n = body.readInt16BE(0); n > 0; n--) {
          const end = body.indexOf(0, i);
          p.cols.push({ name: body.toString('utf8', i, end), oid: body.readInt32BE(end + 7) });
          i = end + 19;
        }
      } else if (tag === 'D') {
        const row: Row = {};
        let i = 2;
        for (let c = 0; c < body.readInt16BE(0); c++) {
          const len = body.readInt32BE(i); i += 4;
          row[p.cols[c]!.name] = len < 0 ? null : decode(p.cols[c]!.oid, body.toString('utf8', i, i + len));
          if (len > 0) i += len;
        }
        p.rows.push(row);
      } else if (tag === 'E') p.error = new PgError(fields(body));
      else if (tag === 'Z') {
        this.pending = null;
        if (p.error) p.reject(p.error); else p.resolve(p.rows);
      }
    }
  }

  private send(packet: Buffer): Promise<Row[]> {
    const run = () => new Promise<Row[]>((resolve, reject) => {
      if (this.dead) return reject(new Error('database connection lost'));
      const timer = this.queryTimeoutMs ? setTimeout(() => this.socket.destroy(), this.queryTimeoutMs) : undefined;
      this.pending = {
        resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); }, rows: [], cols: [],
      };
      this.socket.write(packet);
    });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  query<T = Row>(sql: string, params: Param[] = []): Promise<T[]> {
    const values = params.map((v) => {
      if (v === null) return int32(-1);
      const b = Buffer.from(typeof v === 'object' ? JSON.stringify(v) : String(v));
      return Buffer.concat([int32(b.length), b]);
    });
    return this.send(Buffer.concat([
      message('P', cstr(''), cstr(sql), int16(0)),
      message('B', cstr(''), cstr(''), int16(0), int16(values.length), ...values, int16(0)),
      message('D', Buffer.from('P'), cstr('')),
      message('E', cstr(''), int32(0)),
      message('S'),
    ])) as Promise<T[]>;
  }

  /** Multi-statement text with no parameters. Only for migrations. */
  async script(sql: string): Promise<void> { await this.send(message('Q', cstr(sql))); }

  close(): void {
    if (this.dead) return;
    this.dead = true;
    this.socket.end(message('X'));
  }
}

export class Pool implements Queryable {
  private idle: Connection[] = [];
  private waiters: (() => void)[] = [];
  private total = 0;
  private closed = false;
  private url: string;
  private max: number;
  constructor(url: string, max = 10) { this.url = url; this.max = max; }

  private async acquire(): Promise<Connection> {
    for (;;) {
      if (this.closed) throw new Error('database pool is closed');
      const c = this.idle.pop();
      if (c) { if (!c.dead) return c; this.total--; continue; }
      if (this.total < this.max) {
        this.total++;
        try { return await Connection.open(this.url, 30_000); } catch (e) { this.total--; this.waiters.shift()?.(); throw e; }
      }
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }

  private release(c: Connection): void {
    if (this.closed) c.close();
    if (c.dead) this.total--; else this.idle.push(c);
    this.waiters.shift()?.();
  }

  async query<T = Row>(sql: string, params: Param[] = []): Promise<T[]> {
    const c = await this.acquire();
    try { return await c.query<T>(sql, params); } finally { this.release(c); }
  }

  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const c = await this.acquire();
    try { return await transaction(c, fn); } finally { this.release(c); }
  }

  /** Idle connections close now; busy ones close as soon as their query returns. */
  close(): void {
    this.closed = true;
    this.idle.forEach((c) => c.close());
    this.idle = [];
    this.waiters.splice(0).forEach((wake) => wake());
  }
}

export async function transaction<T>(c: Connection, fn: (q: Queryable) => Promise<T>): Promise<T> {
  await c.query('BEGIN');
  try {
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => c.close());
    throw e;
  }
}
