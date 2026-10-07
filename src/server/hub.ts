// WebSocket hub: one connection per account's extension. Sends commands,
// resolves results, redacts and optionally logs API traffic.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ApiRecord, CommandTarget, ExtToHub, HubCommand } from '../shared/protocol.js';
import { logger } from './log.js';

const log = logger('hub');

export interface CallOptions {
  target: CommandTarget;
  action: string;
  args?: unknown;
  match?: string;
  frame?: string;
  timeoutMs?: number;
}

export class HubError extends Error {
  constructor(message: string, readonly code: 'disconnected' | 'timeout' | 'remote') { super(message); }
}

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

export interface HubEvents {
  connected: [accountId: string];
  disconnected: [accountId: string];
  api: [accountId: string, record: ApiRecord];
  event: [accountId: string, name: string, data: unknown];
}

export class Hub extends EventEmitter<HubEvents> {
  private readonly wss: WebSocketServer;
  private readonly sockets = new Map<string, WebSocket>();
  private readonly pending = new Map<string, Pending>();
  private seq = 0;

  constructor(host: string, port: number, private readonly logDir: string | null) {
    super();
    this.wss = new WebSocketServer({ host, port });
    this.wss.on('listening', () => log.info(`listening on ws://${host}:${port}`));
    this.wss.on('connection', (ws) => this.onConnection(ws));
    setInterval(() => { for (const ws of this.sockets.values()) this.send(ws, { type: 'ping' }); }, 20000).unref();
  }

  isConnected(accountId: string): boolean {
    return this.sockets.get(accountId)?.readyState === 1;
  }

  private send(ws: WebSocket, obj: unknown): void {
    try { ws.send(JSON.stringify(obj)); } catch (e) { log.warn('send failed', String(e)); }
  }

  private onConnection(ws: WebSocket): void {
    let accountId: string | null = null;
    ws.on('message', (raw) => {
      let msg: ExtToHub;
      try { msg = JSON.parse(raw.toString()) as ExtToHub; } catch { return; }
      if (msg.type === 'hello') {
        accountId = msg.accountId;
        const old = this.sockets.get(accountId);
        if (old && old !== ws) old.close();
        this.sockets.set(accountId, ws);
        log.info(`extension connected: ${accountId} v${msg.version}`);
        this.emit('connected', accountId);
        return;
      }
      if (!accountId) return;
      if (msg.type === 'pong') return;
      if (msg.type === 'result') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new HubError(msg.error ?? 'remote error', 'remote'));
        return;
      }
      if (msg.type === 'api') {
        const { type: _t, ...rec } = msg;
        this.emit('api', accountId, rec);
        if (this.logDir) this.logApi(accountId, rec);
        return;
      }
      if (msg.type === 'event') this.emit('event', accountId, msg.name, msg.data);
    });
    ws.on('close', () => {
      if (accountId && this.sockets.get(accountId) === ws) {
        this.sockets.delete(accountId);
        log.warn(`extension disconnected: ${accountId}`);
        this.emit('disconnected', accountId);
      }
    });
    ws.on('error', (e) => log.warn('socket error', String(e)));
  }

  private logApi(accountId: string, rec: ApiRecord): void {
    const redacted: ApiRecord = {
      ...rec,
      url: rec.url.replace(/cft_response=[^&]+/, 'cft_response=***'),
      reqBody: redact(rec.reqBody),
      resBody: redact(rec.resBody)?.slice(0, 4000) ?? null,
      resHeaders: Object.fromEntries(Object.entries(rec.resHeaders).filter(([k]) => !/token|cookie/i.test(k))),
    };
    fs.appendFileSync(path.join(this.logDir ?? '.', `api-${accountId}.jsonl`), JSON.stringify(redacted) + '\n');
  }

  call<T>(accountId: string, opts: CallOptions): Promise<T> {
    const ws = this.sockets.get(accountId);
    if (!ws || ws.readyState !== 1) return Promise.reject(new HubError(`extension for ${accountId} not connected`, 'disconnected'));
    const id = String(++this.seq);
    const cmd: HubCommand = { type: 'cmd', id, target: opts.target, action: opts.action };
    if (opts.args !== undefined) cmd.args = opts.args;
    if (opts.match) cmd.match = opts.match;
    if (opts.frame) cmd.frame = opts.frame;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HubError(`${opts.action} timed out`, 'timeout'));
      }, opts.timeoutMs ?? 30000);
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.send(ws, cmd);
    });
  }

  /** Resolves when the account's extension connects, or rejects after timeout. */
  waitConnected(accountId: string, timeoutMs: number): Promise<void> {
    if (this.isConnected(accountId)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const onConn = (id: string) => { if (id === accountId) { cleanup(); resolve(); } };
      const timer = setTimeout(() => { cleanup(); reject(new HubError('extension did not connect', 'disconnected')); }, timeoutMs);
      const cleanup = () => { clearTimeout(timer); this.off('connected', onConn); };
      this.on('connected', onConn);
    });
  }
}

function redact(body: string | null): string | null {
  if (!body) return body;
  return body
    .replace(/"password":"[^"]*"/g, '"password":"***"')
    .replace(/"token":"[^"]*"/g, '"token":"***"')
    .replace(/"(cft_response|action_token|access_token|device_key)":"[^"]*"/g, '"$1":"***"');
}
