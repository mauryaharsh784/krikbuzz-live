// Minimal Redis (RESP2) client: commands, EVAL and pub/sub, with auto-reconnect.
import net from 'node:net';
import tls from 'node:tls';

export type Reply = string | number | null | Error | Reply[];

export function parseReply(buf: Buffer, at = 0): [Reply, number] | null {
  const end = buf.indexOf('\r\n', at);
  if (end < 0) return null;
  const type = String.fromCharCode(buf[at]!);
  const line = buf.toString('utf8', at + 1, end);
  let i = end + 2;
  if (type === '+') return [line, i];
  if (type === '-') return [new Error(line), i];
  if (type === ':') return [Number(line), i];
  const n = Number(line);
  if (type === '$') {
    if (n < 0) return [null, i];
    if (buf.length < i + n + 2) return null;
    return [buf.toString('utf8', i, i + n), i + n + 2];
  }
  if (n < 0) return [null, i];
  const items: Reply[] = [];
  for (let k = 0; k < n; k++) {
    const r = parseReply(buf, i);
    if (!r) return null;
    items.push(r[0]); i = r[1];
  }
  return [items, i];
}

const COMMAND_TIMEOUT_MS = 1000;

export class Redis {
  private socket: net.Socket | null = null;
  private buf: Buffer = Buffer.alloc(0);
  private waiting: { resolve: (r: Reply) => void; reject: (e: Error) => void }[] = [];
  private subs = new Map<string, (message: string) => void>();
  private closed = false;
  private url: URL;
  connected = false;
  constructor(url: string) { this.url = new URL(url); this.open(); }

  private open(): void {
    const opts = { host: this.url.hostname, port: Number(this.url.port || 6379) };
    const secure = this.url.protocol === 'rediss:';
    const s = secure ? tls.connect({ ...opts, servername: opts.host }) : net.connect(opts);
    this.socket = s;
    this.buf = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('data', (d: Buffer) => this.onData(d));
    s.on('close', () => {
      this.connected = false;
      this.waiting.splice(0).forEach((w) => w.reject(new Error('redis connection lost')));
      if (!this.closed) setTimeout(() => this.open(), 500).unref();
    });
    s.setKeepAlive(true, 10_000);
    const giveUp = setTimeout(() => s.destroy(), 5000);
    s.once('close', () => clearTimeout(giveUp));
    // Not "connected" until the handshake is done, so callers use their fallback instead of queueing.
    s.once(secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(giveUp);
      this.connected = true;
      if (this.url.password) {
        const auth = ['AUTH', ...(this.url.username ? [decodeURIComponent(this.url.username)] : []), decodeURIComponent(this.url.password)];
        // A subscriber connection does not track replies.
        if (this.subs.size) this.send(auth); else this.write(auth).catch((e: Error) => console.error('redis auth:', e.message));
      }
      for (const channel of this.subs.keys()) this.send(['SUBSCRIBE', channel]);
    });
  }

  private send(args: string[]): void {
    this.socket!.write(`*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join(''));
  }

  private write(args: string[]): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (!this.connected) return reject(new Error('redis not connected'));
      // Replies arrive in order, so a stalled server is dropped rather than skipped over.
      const timer = setTimeout(() => this.socket?.destroy(), COMMAND_TIMEOUT_MS);
      this.waiting.push({ resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.send(args);
    });
  }

  private onData(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk]);
    let parsed: [Reply, number] | null;
    while ((parsed = parseReply(this.buf))) {
      const [reply, next] = parsed;
      this.buf = this.buf.subarray(next);
      if (this.subs.size) {
        if (Array.isArray(reply) && reply[0] === 'message') {
          try { this.subs.get(reply[1] as string)?.(reply[2] as string); } catch (e) { console.error('redis message:', (e as Error).message); }
        }
        continue; // a subscriber connection only carries push messages and acks
      }
      const w = this.waiting.shift();
      if (reply instanceof Error) w?.reject(reply); else w?.resolve(reply);
    }
  }

  command(...args: (string | number)[]): Promise<Reply> { return this.write(args.map(String)); }

  subscribe(channel: string, handler: (message: string) => void): void {
    this.subs.set(channel, handler);
    if (this.connected) this.send(['SUBSCRIBE', channel]);
  }

  close(): void { this.closed = true; this.socket?.destroy(); }
}
