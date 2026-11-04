// HTTP + WebSocket server for the web UI.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { UiPush } from '../shared/protocol.js';
import type { Engine } from './engine.js';
import { formatDhaka, normaliseJourneyDate } from './clock.js';
import { readPicks } from './commands.js';
import { logger } from './log.js';

const log = logger('ui');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.pdf': 'application/pdf', '.png': 'image/png', '.svg': 'image/svg+xml' };

export class UiServer {
  private readonly server: http.Server;
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<WebSocket>();

  constructor(private readonly engine: Engine, private readonly uiDir: string, private readonly host: string, private readonly port: number, private readonly password: string) {
    this.server = http.createServer((req, res) => { void this.handle(req, res); });
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== '/ws' || !this.authorised(url.searchParams.get('token'))) { socket.destroy(); return; }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.clients.add(ws);
        ws.on('close', () => this.clients.delete(ws));
        this.push(ws, { type: 'state', state: this.engine.uiState() });
      });
    });
    engine.on('chat', (message) => this.broadcast({ type: 'chat', message }));
    engine.on('state', () => this.broadcast({ type: 'state', state: this.engine.uiState() }));
  }

  listen(): void {
    this.server.listen(this.port, this.host, () => log.info(`UI on http://${this.host}:${this.port}${this.password ? ' (password protected)' : ''}`));
  }

  close(): void { this.server.close(); }

  private authorised(token: string | null | undefined): boolean {
    return !this.password || token === this.password;
  }

  private push(ws: WebSocket, msg: UiPush): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* ignore */ }
  }

  private broadcast(msg: UiPush): void {
    for (const ws of this.clients) this.push(ws, msg);
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }

  private async readBody(req: http.IncomingMessage): Promise<unknown> {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 1e6) throw new Error('body too large'); }
    return s ? JSON.parse(s) : {};
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    try {
      if (p.startsWith('/api/') || p.startsWith('/tickets/')) {
        const auth = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('token');
        if (!this.authorised(auth)) return this.json(res, 401, { error: 'unauthorised' });
      }
      if (p === '/api/state' && req.method === 'GET') return this.json(res, 200, this.engine.uiState());
      if (p === '/api/chat' && req.method === 'GET') {
        const id = url.searchParams.get('account') ?? '';
        return this.json(res, 200, this.engine.store.chatHistory(id));
      }
      if (p === '/api/chat' && req.method === 'POST') {
        const b = (await this.readBody(req)) as { accountId?: string; text?: string };
        if (!b.accountId || !b.text) return this.json(res, 400, { error: 'accountId and text required' });
        void this.engine.handleChat(b.accountId, b.text);
        return this.json(res, 200, { ok: true });
      }
      if (p === '/api/accounts' && req.method === 'POST') {
        const acc = this.engine.addAccount(await this.readBody(req));
        return this.json(res, 200, { ok: true, id: acc.id });
      }
      if (p.startsWith('/api/accounts/') && req.method === 'DELETE') {
        this.engine.removeAccount(decodeURIComponent(p.slice('/api/accounts/'.length)));
        return this.json(res, 200, { ok: true });
      }
      if (p === '/api/stations' && req.method === 'GET') {
        return this.json(res, 200, await this.engine.stations(url.searchParams.get('account') ?? ''));
      }
      if (p === '/api/search' && req.method === 'POST') {
        const b = (await this.readBody(req)) as { accountId: string; from: string; to: string; date: string; cls?: string };
        const date = normaliseJourneyDate(b.date ?? '');
        if (!b.accountId || !b.from || !b.to || !date) return this.json(res, 400, { error: 'accountId, from, to, date required' });
        return this.json(res, 200, await this.engine.searchTrains(b.accountId, b.from, b.to, date, b.cls ?? 'S_CHAIR'));
      }
      if (p === '/api/book' && req.method === 'POST') {
        const b = (await this.readBody(req)) as { accountId: string } & Record<string, unknown>;
        const acc = this.engine.account(b.accountId);
        if (!acc) return this.json(res, 404, { error: 'no such account' });
        const date = normaliseJourneyDate(String(b['date'] ?? ''));
        const classes = Array.isArray(b['classes']) ? (b['classes'] as unknown[]).map(String).map((c) => c.toUpperCase()).filter(Boolean) : [];
        if (!date || !b['from'] || !b['to'] || classes.length === 0) return this.json(res, 400, { error: 'from, to, date and at least one class are required' });
        const passengers = Array.isArray(b['passengers'])
          ? (b['passengers'] as { name?: unknown; type?: unknown }[]).filter((x) => typeof x.name === 'string' && (x.name as string).trim()).map((x) => ({ name: String(x.name).trim().slice(0, 25), type: x.type === 'child' ? 'child' as const : 'adult' as const }))
          : null;
        const job = this.engine.createJob(acc, {
          kind: 'book', from: String(b['from']), to: String(b['to']), date, classes,
          seats: Math.min(4, Math.max(1, Number(b['seats']) || 1)), train: b['train'] ? String(b['train']) : null,
          passengers: passengers && passengers.length ? passengers : null, autoGo: b['autoGo'] === true, now: b['now'] === true, watch: b['watch'] === true,
          ...readPicks(b['coachPick'], b['seatPick'], b['myCoaches']),
        });
        this.engine.announceJob(job.view);
        return this.json(res, 200, { ok: true, job: job.view });
      }
      if (p === '/api/dev/call' && req.method === 'POST') {
        if (!this.engine.cfg.devTools) return this.json(res, 403, { error: 'devTools disabled in config' });
        const b = (await this.readBody(req)) as { accountId: string; target: 'page' | 'bridge' | 'bg'; action: string; args?: unknown; timeoutMs?: number };
        const started = Date.now();
        const result = await this.engine.hub.call(b.accountId, { target: b.target, action: b.action, args: b.args, timeoutMs: b.timeoutMs ?? 30000 });
        return this.json(res, 200, { ok: true, ms: Date.now() - started, result });
      }
      if (p === '/api/auth' && req.method === 'GET') return this.json(res, 200, { needsPassword: !!this.password });
      if (p.startsWith('/tickets/')) return this.file(res, this.engine.store.ticketPath(decodeURIComponent(p.slice('/tickets/'.length))));
      const rel = p === '/' ? 'index.html' : p.slice(1);
      const file = path.join(this.uiDir, path.normalize(rel));
      if (!file.startsWith(this.uiDir)) return this.json(res, 403, { error: 'forbidden' });
      return this.file(res, file);
    } catch (e) {
      log.warn(`request failed ${p}`, String(e));
      return this.json(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  }

  private file(res: http.ServerResponse, file: string): void {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { this.json(res, 404, { error: 'not found' }); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  }
}
