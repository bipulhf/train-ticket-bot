// Engine: owns accounts, browsers, rail clients, jobs and chat handling.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { AccountView, ChatKind, ChatMessage, JobSpec, JobView, UiState } from '../shared/protocol.js';
import { BrowserManager } from './browser.js';
import { formatDhaka, getServerOffsetMs, now, saleOpenAt, sleep } from './clock.js';
import { HELP, parseCommand, type BookCommand, type Command } from './commands.js';
import { dedupeTopics, normaliseAccount, saveConfig, type AccountConfig, type AppConfig } from './config.js';
import { Hub } from './hub.js';
import { BookingJob } from './job.js';
import { logger } from './log.js';
import { Notifier, pushFor } from './notify.js';
import { RailClient, SITE } from './rail.js';
import type { Store } from './store.js';

const log = logger('engine');

/** Tone of a bot message for the activity timeline. */
export function classify(text: string): ChatKind {
  if (/failed|error|rejected|could not|locked|expired|not seen|unsuccessful|cancelled/i.test(text)) return 'error';
  if (/reply with|reply "go"|type the|otp sent|pay within|click|needs you|wants a human/i.test(text)) return 'warn';
  if (/held \d|logged in\.|paid\.|ticket issued|accepted|confirmed\.|seats open|job created|scheduled/i.test(text)) return 'success';
  return 'info';
}

interface SessionInfo { loggedIn: boolean; tokenExp: number | null; displayName: string | null }

export class Engine extends EventEmitter<{ chat: [ChatMessage]; state: [] }> {
  readonly hub: Hub;
  readonly browsers: BrowserManager;
  readonly notifier: Notifier;
  private readonly rails = new Map<string, RailClient>();
  private readonly sessions = new Map<string, SessionInfo>();
  private readonly jobs = new Map<string, BookingJob>();
  private readonly paymentWaiters = new Map<string, (url: string) => void>();
  private stateTimer: NodeJS.Timeout | null = null;

  constructor(public cfg: AppConfig, readonly store: Store) {
    super();
    this.hub = new Hub(cfg.hubHost, cfg.hubPort, cfg.logApi ? store.logsDir : null);
    this.browsers = new BrowserManager(cfg, `${store.rootDir}/profiles`);
    this.notifier = new Notifier(cfg);
    this.hub.on('connected', (id) => { this.browsers.markUp(id); void this.refreshSession(id); });
    this.hub.on('disconnected', () => this.pushState());
    this.hub.on('event', (id, name, data) => {
      if (name === 'paymentUrl') {
        const url = (data as { url?: string } | undefined)?.url;
        const w = this.paymentWaiters.get(id);
        if (url && w) { this.paymentWaiters.delete(id); w(url); }
      }
      if (name === 'pageReady') void this.refreshSession(id);
    });
    for (const j of store.listJobs()) this.restoreJob(j);
  }

  // ----- lifecycle -----

  start(): void {
    for (const acc of this.cfg.accounts) this.startBrowser(acc);
    this.stateTimer = setInterval(() => { this.tick(); }, 5000);
    setInterval(() => { for (const acc of this.cfg.accounts) void this.refreshSession(acc.id); }, 60_000).unref();
  }

  stop(): void {
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.browsers.stopAll();
  }

  private startBrowser(acc: AccountConfig): void {
    try { this.browsers.launch(acc, `${SITE}/`); } catch (e) { log.error(`browser for ${acc.id}: ${String(e)}`); this.say(acc.id, `Browser failed to start: ${String(e)}`); }
  }

  private restoreJob(v: JobView): void {
    const job = new BookingJob(v, this.jobContext(v.accountId), v);
    // A watch job that was only searching can pick up where it left off.
    if (v.watchEveryMs && v.state === 'watching') { v.state = 'scheduled'; v.note = 'resuming after restart'; this.store.saveJob(v); }
    if (job.isActive && v.state !== 'scheduled') {
      v.state = 'failed'; v.note = 'server restarted mid-job'; this.store.saveJob(v);
      return;
    }
    if (job.isActive) this.jobs.set(v.accountId, job);
  }

  private tick(): void {
    for (const job of this.jobs.values()) {
      const v = job.view;
      if (v.state === 'scheduled' && now() >= v.openAt - this.cfg.prepareBeforeMs) job.start();
    }
    this.pushState();
  }

  // ----- accounts -----

  account(id: string): AccountConfig | undefined { return this.cfg.accounts.find((a) => a.id === id); }

  rail(id: string): RailClient {
    let r = this.rails.get(id);
    if (!r) { r = new RailClient(this.hub, id); this.rails.set(id, r); }
    return r;
  }

  addAccount(raw: unknown): AccountConfig {
    const acc = normaliseAccount(raw, this.cfg.accounts.length);
    if (!acc) throw new Error('mobile is required');
    if (this.cfg.accounts.some((a) => a.id === acc.id || a.mobile === acc.mobile)) throw new Error('account already exists');
    this.cfg.accounts.push(acc);
    dedupeTopics(this.cfg.accounts);
    saveConfig(this.cfg);
    this.startBrowser(acc);
    this.pushState();
    if (acc.ntfyTopic) this.say(acc.id, `Phone alerts for ${acc.label}: install the ntfy app and subscribe to topic "${acc.ntfyTopic}" (server ${this.cfg.ntfyServer}).`);
    return acc;
  }

  removeAccount(id: string): void {
    const i = this.cfg.accounts.findIndex((a) => a.id === id);
    if (i < 0) throw new Error('no such account');
    this.jobs.get(id)?.cancel();
    this.browsers.stop(id);
    this.cfg.accounts.splice(i, 1);
    saveConfig(this.cfg);
    this.pushState();
  }

  private async refreshSession(id: string): Promise<void> {
    if (!this.hub.isConnected(id)) return;
    try {
      const st = await this.rail(id).state();
      this.sessions.set(id, { loggedIn: st.loggedIn, tokenExp: st.tokenExp, displayName: st.displayName });
    } catch { /* tab may be mid-navigation */ }
    this.pushState();
  }

  /** Log in if needed so the token stays valid until `minValidUntil`. */
  async ensureLoggedIn(id: string, minValidUntil: number, force = false): Promise<boolean> {
    const acc = this.account(id);
    if (!acc) return false;
    const rail = this.rail(id);
    if (!this.hub.isConnected(id)) {
      this.say(id, 'Waiting for the browser to connect.');
      if (this.browsers.status(id) === 'down') this.startBrowser(acc);
      await this.hub.waitConnected(id, 90_000);
    }
    const st = await rail.ensureSite();
    if (!force && st.loggedIn && (st.tokenExp ?? 0) > minValidUntil) {
      const chk = await rail.checkSession().catch(() => ({ ok: false, status: 0 }));
      if (chk.ok) return true;
      this.say(id, 'Saved session was rejected by the server, logging in again.');
    }
    if (!acc.password) { this.say(id, 'No password saved for this account; log in manually in the browser window.'); return false; }
    if (force && st.loggedIn) {
      this.say(id, 'Logging out first.');
      await rail.logout();
    }
    this.say(id, 'Logging in.');
    const r = await rail.login(acc.mobile, acc.password);
    if (r.ok) { this.say(id, 'Logged in.', undefined, undefined, { type: 'login.ok', data: { mobile: acc.mobile } }, 'success'); await this.refreshSession(id); return true; }
    if (r.turnstilePending) {
      this.say(id, 'Cloudflare wants a human click. Click "Verify you are human" in the browser window; I will wait up to 3 minutes.', undefined, undefined, { type: 'login.click', data: {} }, 'warn');
      const end = Date.now() + 180_000;
      while (Date.now() < end) {
        await sleep(3000);
        const s = await rail.state().catch(() => null);
        if (s?.loggedIn) { this.say(id, 'Logged in.'); await this.refreshSession(id); return true; }
      }
    }
    this.say(id, `Login failed: ${r.error ?? 'unknown error'}`);
    return false;
  }

  // ----- chat -----

  say(accountId: string, text: string, link?: string, image?: string, event?: ChatMessage['event'], kind?: ChatKind): void {
    const msg: ChatMessage = { accountId, from: 'bot', text, ts: Date.now(), kind: kind ?? classify(text) };
    if (link) msg.link = link;
    if (image) msg.image = image;
    if (event) msg.event = event;
    this.store.appendChat(msg);
    this.emit('chat', msg);
    if (event) {
      const acc = this.account(accountId);
      const push = acc ? pushFor(event.type, event.data ?? {}, acc.label, this.jobs.get(accountId)?.view ?? null, this.cfg) : null;
      if (acc && push) void this.notifier.send(acc.ntfyTopic, push);
    }
  }

  pushState(): void { this.emit('state'); }

  async handleChat(accountId: string, text: string): Promise<void> {
    const acc = this.account(accountId);
    if (!acc) return;
    const user: ChatMessage = { accountId, from: 'user', text, ts: Date.now() };
    this.store.appendChat(user);
    this.emit('chat', user);
    const cmd = parseCommand(text);
    try { await this.runCommand(acc, cmd); } catch (e) { this.say(accountId, `Error: ${e instanceof Error ? e.message : String(e)}`); }
  }

  private async runCommand(acc: AccountConfig, cmd: Command): Promise<void> {
    const id = acc.id;
    const job = this.jobs.get(id);
    switch (cmd.kind) {
      case 'error': this.say(id, cmd.message); return;
      case 'help': this.say(id, HELP); return;
      case 'status': this.say(id, this.statusText(acc)); return;
      case 'notify': {
        const ok = await this.notifier.send(acc.ntfyTopic, { title: `${acc.label}: test alert`, message: 'Phone alerts from the train bot work.', priority: 4, tags: ['bell'] });
        this.say(id, ok ? `Test push sent to ${this.notifier.describe(acc.ntfyTopic)}. Subscribe to that topic in the ntfy app if it did not arrive.` : `Push failed; phone alerts are ${this.notifier.describe(acc.ntfyTopic)}. See the server log.`);
        return;
      }
      case 'otp':
        if (!job || !job.provideOtp(cmd.code)) this.say(id, 'Nothing is waiting for an OTP right now.');
        return;
      case 'go':
        if (!job || !job.go()) this.say(id, 'Nothing is waiting for "go" right now.');
        return;
      case 'resend':
        this.say(id, job ? await job.resendOtp() : 'No active job.');
        return;
      case 'cancel':
        if (!job || !job.isActive) { this.say(id, 'No active job.'); return; }
        job.cancel();
        return;
      case 'login':
        await this.ensureLoggedIn(id, now() + 11 * 3600_000);
        return;
      case 'screenshot': {
        const img = await this.rail(id).screenshot();
        this.say(id, 'Browser window:', undefined, img);
        return;
      }
      case 'browser':
        if (cmd.op !== 'start') this.browsers.stop(id);
        if (cmd.op !== 'stop') setTimeout(() => this.startBrowser(acc), cmd.op === 'restart' ? 2000 : 0);
        this.say(id, `Browser ${cmd.op}.`);
        return;
      case 'history': {
        await this.ensureLoggedIn(id, now() + 60_000);
        const h = await this.rail(id).purchaseHistory();
        if (!h.ok) { this.say(id, `History failed: ${h.error}`); return; }
        this.say(id, h.orders.length ? h.orders.slice(0, 10).map((o) => `${o.orderId}  PNR ${o.pnr}  ${o.tripNumber}  ${o.journeyDate}  status ${o.orderStatus}`).join('\n') : 'No purchases.');
        return;
      }
      case 'ticket': {
        const d = await this.rail(id).tripDetails(cmd.orderId);
        if (!d.ok || !d.order) { this.say(id, `Lookup failed: ${d.error}`); return; }
        const o = d.order;
        let link: string | undefined;
        if (o.pdfUrl) {
          const file = `${o.pnr}.pdf`;
          const res = await fetch(o.pdfUrl);
          fs.writeFileSync(this.store.ticketPath(file), Buffer.from(await res.arrayBuffer()));
          link = `/tickets/${file}`;
        }
        this.say(id, `${o.tripNumber} ${o.seatType} ${o.seats.join(', ')} on ${o.journeyDate}, ${o.orderValue} BDT, PNR ${o.pnr}`, link);
        return;
      }
      case 'search': {
        const r = await this.searchTrains(id, cmd.from, cmd.to, cmd.date, cmd.cls);
        if (!r.ok) { this.say(id, `Search failed (${r.status}): ${r.error}`); return; }
        if (!r.trains.length) { this.say(id, 'No trains listed for that date.'); return; }
        const lines = r.trains.map((t) => `${t.tripNumber} ${t.departure}: ` + t.seatTypes.map((s) => `${s.type} ${s.fare + s.vat}৳ x${s.online}`).join(', '));
        this.say(id, lines.join('\n'));
        return;
      }
      case 'book': {
        const newJob = this.createJob(acc, cmd);
        const spec = newJob.view;
        this.announceJob(spec);
        return;
      }
    }
  }

  announceJob(spec: JobView): void {
    const when = spec.watchEveryMs ? `now and every ${spec.watchEveryMs < 60_000 ? `${Math.round(spec.watchEveryMs / 1000)} s` : `${Math.round(spec.watchEveryMs / 60_000)} min`} until seats free up` : spec.openAt <= now() ? 'now' : `at ${formatDhaka(spec.openAt)}`;
    this.say(spec.accountId, `Booking planned: ${spec.seats} x ${spec.classes.join('/')} ${spec.from} to ${spec.to} on ${spec.date}${spec.train ? `, train ${spec.train}` : ''}. Runs ${when}. Passengers: ${spec.passengers.map((p) => p.name).join(', ')}. Bogi: ${spec.coachPick === 'mine' ? spec.myCoaches?.join(', ') : spec.coachPick ?? 'middle'}. Seats: ${spec.seatPick ?? 'together'}.`, undefined, undefined,
      { type: 'job.created', data: { id: spec.id, from: spec.from, to: spec.to, date: spec.date, seats: spec.seats, classes: spec.classes, train: spec.train, openAt: spec.openAt, passengers: spec.passengers.map((p) => p.name) } }, 'success');
  }

  /** Create and register a job from a parsed book command. Throws when one is active. */
  createJob(acc: AccountConfig, cmd: BookCommand): BookingJob {
    const id = acc.id;
    const job = this.jobs.get(id);
    if (job?.isActive) throw new Error(`a job is already ${job.view.state}; cancel it first`);
    const openAt = saleOpenAt(cmd.date);
    if (openAt === null) throw new Error('bad date');
    const spec: JobSpec = {
      id: `${id}-${Date.now().toString(36)}`, accountId: id, from: cmd.from, to: cmd.to, date: cmd.date, classes: cmd.classes,
      seats: cmd.seats, train: cmd.train, passengers: cmd.passengers ?? acc.passengers.slice(0, cmd.seats), autoGo: cmd.autoGo,
      openAt: cmd.now || cmd.watch ? now() : openAt, createdAt: Date.now(), watchEveryMs: cmd.watch ? this.cfg.watchIntervalMs : null,
      coachPick: cmd.coachPick, seatPick: cmd.seatPick, myCoaches: cmd.myCoaches,
    };
    for (let i = spec.passengers.length; i < spec.seats; i++) spec.passengers.push({ name: acc.passengers[i]?.name ?? `Passenger ${i + 1}`, type: 'adult' });
    spec.passengers = spec.passengers.slice(0, spec.seats);
    const newJob = new BookingJob(spec, this.jobContext(id));
    this.jobs.set(id, newJob);
    this.store.saveJob(newJob.view);
    if (spec.openAt <= now() + this.cfg.prepareBeforeMs) newJob.start();
    this.pushState();
    return newJob;
  }

  /** Search with one automatic re-login on 401. */
  async searchTrains(accountId: string, from: string, to: string, date: string, cls: string) {
    await this.ensureLoggedIn(accountId, now() + 60_000);
    let r = await this.rail(accountId).search(from, to, date, cls);
    if (r.status === 401 && (await this.ensureLoggedIn(accountId, now() + 60_000, true))) r = await this.rail(accountId).search(from, to, date, cls);
    return r;
  }

  async stations(accountId: string): Promise<{ name: string; fromEnabled: boolean }[]> {
    if (!this.hub.isConnected(accountId)) return [];
    return this.rail(accountId).stations().catch(() => []);
  }

  private statusText(acc: AccountConfig): string {
    const s = this.sessions.get(acc.id);
    const job = this.jobs.get(acc.id)?.view;
    const lines = [
      `Browser ${this.browsers.status(acc.id)}, extension ${this.hub.isConnected(acc.id) ? 'connected' : 'not connected'}.`,
      s ? `Session: ${s.loggedIn ? `logged in as ${s.displayName ?? acc.mobile}, token valid until ${s.tokenExp ? formatDhaka(s.tokenExp) : '?'}` : 'not logged in'}.` : 'Session: unknown.',
      job ? `Job ${job.id}: ${job.state} ${job.note}${job.reserved.length ? `, seats ${job.reserved.join(', ')}` : ''}` : 'No job.',
      `Phone alerts: ${this.notifier.describe(acc.ntfyTopic)}.`,
      `Server time ${formatDhaka(now())} (offset ${getServerOffsetMs()} ms).`,
    ];
    return lines.join('\n');
  }

  private jobContext(accountId: string) {
    const acc = this.account(accountId) ?? { id: accountId, label: accountId, mobile: '', password: '', bkashWallet: '', passengers: [], ntfyTopic: '' };
    return {
      rail: this.rail(accountId), account: acc, cfg: this.cfg, store: this.store,
      say: (text: string, link?: string) => this.say(accountId, text, link),
      event: (type: string, data: Record<string, unknown>, text: string, kind?: ChatKind) => this.say(accountId, text, undefined, undefined, { type, data }, kind),
      onUpdate: () => this.pushState(),
      waitPaymentUrl: (timeoutMs: number) => new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => { this.paymentWaiters.delete(accountId); resolve(null); }, timeoutMs);
        this.paymentWaiters.set(accountId, (url) => { clearTimeout(timer); resolve(url); });
      }),
      ensureLoggedIn: (minValidUntil: number, force?: boolean) => this.ensureLoggedIn(accountId, minValidUntil, force ?? false),
    };
  }

  // ----- views -----

  uiState(): UiState {
    const accounts: AccountView[] = this.cfg.accounts.map((a) => {
      const s = this.sessions.get(a.id);
      return {
        id: a.id, label: a.label, mobile: a.mobile, browser: this.browsers.status(a.id), connected: this.hub.isConnected(a.id),
        loggedIn: s?.loggedIn ?? false, tokenExp: s?.tokenExp ?? null, displayName: s?.displayName ?? null, ntfyTopic: a.ntfyTopic,
        job: this.jobs.get(a.id)?.view ?? null,
      };
    });
    return { accounts, serverTime: now(), serverOffsetMs: getServerOffsetMs(), jobs: this.store.listJobs().slice(0, 50) };
  }
}
