// Minimal declarations for the parts of express and ws this project uses.
// @types/express and @types/ws were not available in the build environment.
// To switch to the official types, add them to devDependencies and delete this file.
declare module 'express' {
  import type { IncomingMessage, ServerResponse } from 'node:http';
  export interface Request extends IncomingMessage {
    body: unknown; params: Record<string, string>; query: Record<string, unknown>;
    ip?: string; path: string; method: string;
    header(name: string): string | undefined;
  }
  export interface Response extends ServerResponse {
    status(code: number): Response; json(body: unknown): Response;
    set(name: string, value: string): Response; sendFile(path: string): void;
  }
  export type NextFunction = (err?: unknown) => void;
  export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
  export type ErrorHandler = (err: unknown, req: Request, res: Response, next: NextFunction) => unknown;
  export interface Application {
    (req: IncomingMessage, res: ServerResponse): void;
    use(path: string, ...h: Handler[]): void;
    use(...h: (Handler | ErrorHandler)[]): void;
    get(path: string | RegExp, ...h: Handler[]): void;
    post(path: string, ...h: Handler[]): void;
    delete(path: string, ...h: Handler[]): void;
    set(key: string, value: unknown): void;
    disable(key: string): void;
  }
  interface Factory {
    (): Application;
    json(opts?: { limit?: string }): Handler;
    static(root: string, opts?: { index?: boolean; maxAge?: string; setHeaders?: (res: Response, path: string) => void }): Handler;
  }
  const express: Factory;
  export default express;
}
declare module 'ws' {
  import type { IncomingMessage, Server } from 'node:http';
  import type { EventEmitter } from 'node:events';
  export class WebSocket extends EventEmitter {
    static readonly OPEN: number;
    constructor(url: string, opts?: unknown);
    readyState: number; bufferedAmount: number;
    send(data: string, cb?: (err?: Error) => void): void;
    ping(): void; close(code?: number, reason?: string): void; terminate(): void;
  }
  export class WebSocketServer extends EventEmitter {
    constructor(opts: { server: Server; path?: string; maxPayload?: number; perMessageDeflate?: boolean });
    clients: Set<WebSocket>;
    on(event: 'connection', cb: (ws: WebSocket, req: IncomingMessage) => void): this;
    close(cb?: () => void): void;
  }
}
