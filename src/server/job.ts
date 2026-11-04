// One booking job: state machine from "scheduled" to a downloaded ticket PDF.
import fs from 'node:fs';
import type { JobSpec, JobState, JobView, ProceedResult, SeatCandidate, TrainSummary } from '../shared/protocol.js';
import { formatDhaka, journeyDayEnd, now, sleep } from './clock.js';
import type { AccountConfig, AppConfig } from './config.js';
import { HubError } from './hub.js';
import { logger } from './log.js';
import type { RailClient } from './rail.js';
import { SITE } from './rail.js';
import { pickCandidates } from './seat-picker.js';
import type { Store } from './store.js';

const HOLD_MS = 300_000;
const LOCK_RE = /purchase process is on-going/i;
/** Watch jobs give up after this many seat holds ran out with no answer from the user. */
const MAX_MISSED_HOLDS = 3;
/** Watch searches back off up to this after failed or rate-limited searches. */
const WATCH_MAX_BACKOFF_MS = 5 * 60_000;
/** An account locked by an unpaid booking stays locked ~15 min; no point checking faster than this. */
const WATCH_LOCKED_WAIT_MS = 3 * 60_000;

/** "30 s", "1 min", "5 min". */
function every(ms: number): string {
  return ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`;
}

export interface JobContext {
  rail: RailClient;
  account: AccountConfig;
  cfg: AppConfig;
  store: Store;
  say(text: string, link?: string): void;
  event(type: string, data: Record<string, unknown>, text: string, kind?: 'info' | 'success' | 'warn' | 'error'): void;
  onUpdate(): void;
  /** Resolves with the blocked payment URL once the extension reports it. */
  waitPaymentUrl(timeoutMs: number): Promise<string | null>;
  ensureLoggedIn(minValidUntil: number, force?: boolean): Promise<boolean>;
}

class Cancelled extends Error { constructor() { super('cancelled'); } }
class HoldExpired extends Error { constructor() { super('seat hold expired while waiting for you'); } }

type Target = { train: TrainSummary; cls: string };
type Held = { reserved: SeatCandidate[]; firstReservedAt: number | null };

interface Waiter<T> { resolve: (v: T) => void; reject: (e: Error) => void }

export class BookingJob {
  readonly view: JobView;
  private readonly log;
  private cancelled = false;
  private otpWaiter: Waiter<string> | null = null;
  private goWaiter: Waiter<void> | null = null;
  private knownOrders = new Set<number>();
  private running = false;

  constructor(spec: JobSpec, private readonly ctx: JobContext, existing?: JobView) {
    this.view = existing ?? {
      ...spec, state: 'scheduled', note: '', reserved: [], unitFare: null, fare: null, holdExpiresAt: null, paymentUrl: null, paymentDeadline: null, orderId: null, pnr: null, ticketFile: null,
    };
    this.log = logger(`job:${spec.id}`);
  }

  get isActive(): boolean {
    return !['done', 'failed', 'cancelled'].includes(this.view.state);
  }

  private set(state: JobState, note = ''): void {
    this.view.state = state;
    this.view.note = note;
    this.ctx.store.saveJob(this.view);
    this.ctx.onUpdate();
    this.log.info(`${state} ${note}`);
  }

  private say(text: string, link?: string): void { this.ctx.say(text, link); }

  private check(): void { if (this.cancelled) throw new Cancelled(); }

  // ----- user inputs -----

  provideOtp(code: string): boolean {
    if (!this.otpWaiter) return false;
    const w = this.otpWaiter; this.otpWaiter = null; w.resolve(code);
    return true;
  }

  go(): boolean {
    if (!this.goWaiter) return false;
    const w = this.goWaiter; this.goWaiter = null; w.resolve();
    return true;
  }

  cancel(): void {
    if (!this.isActive) return;
    this.cancelled = true;
    this.otpWaiter?.reject(new Cancelled()); this.otpWaiter = null;
    this.goWaiter?.reject(new Cancelled()); this.goWaiter = null;
    if (!this.running) { this.set('cancelled', 'cancelled before start'); this.ctx.event('job.cancelled', {}, 'Booking cancelled before it started.', 'info'); }
  }

  async resendOtp(): Promise<string> {
    const r = await this.ctx.rail.resendOtp();
    return r.ok ? 'OTP resent.' : `Resend failed: ${r.error}`;
  }

  // ----- main flow -----

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.run().catch((e: unknown) => {
      if (e instanceof Cancelled || this.cancelled) { this.set('cancelled', 'cancelled by user'); this.ctx.event('job.cancelled', {}, 'Booking cancelled. Any held seats expire on their own within 5 minutes.', 'info'); return; }
      const msg = e instanceof Error ? e.message : String(e);
      this.set('failed', msg);
      this.ctx.event('job.failed', { reason: msg }, `Booking failed: ${msg}`, 'error');
    }).finally(() => { this.running = false; });
  }

  private async run(): Promise<void> {
    const v = this.view;
    this.set('preparing', 'connecting to browser');
    await this.prepare();
    this.check();
    if (v.watchEveryMs) {
      // Jobs saved before an interval change pick up the configured value on resume.
      v.watchEveryMs = this.ctx.cfg.watchIntervalMs;
      await this.watch(v.watchEveryMs);
      return;
    }

    if (v.openAt - 3000 > now()) {
      this.set('waiting_open', `sale opens ${formatDhaka(v.openAt)}`);
      this.say(`Armed. Sale opens at ${formatDhaka(v.openAt)}. Polling starts 3 s before.`);
      while (v.openAt - 3000 > now()) { this.check(); await sleep(Math.min(1000, v.openAt - 3000 - now())); }
    }

    const held = await this.tryHold(() => this.pollForOpening());
    if (held === 'locked') throw new Error('account is locked by an unpaid previous booking; wait ~15 minutes');
    if (!held) throw new Error('could not hold any seat');
    await this.checkout(held);
  }

  /** Up to three tries: find a target, then hold seats on it. Null when `find` has nothing. */
  private async tryHold(find: () => Promise<Target | null>): Promise<Held | 'locked' | null> {
    const v = this.view;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const target = await find();
      this.check();
      if (!target) return null;
      const st = target.train.seatTypes.find((x) => x.type === target.cls);
      v.unitFare = st ? st.fare + st.vat : null;
      this.set('booking', `${target.train.tripNumber} ${target.cls}`);
      const res = await this.reserve(target.train, target.cls);
      if (res === 'locked') return 'locked';
      if (res === 'retry') { this.say(`Attempt ${attempt}: seats vanished before we could hold them, retrying.`); continue; }
      return res;
    }
    return null;
  }

  /** From held seats to a paid ticket: OTP, passengers, confirm, payment. */
  private async checkout(held: Held): Promise<void> {
    const v = this.view;
    const reservedAll = held.reserved;
    v.reserved = reservedAll.map((s) => s.seatNumber);
    v.holdExpiresAt = (held.firstReservedAt ?? now()) + HOLD_MS;
    this.set('reserved', v.reserved.join(', '));
    const short = reservedAll.length < v.seats ? ` (wanted ${v.seats}, got ${reservedAll.length})` : '';
    const est = v.unitFare ? ` About ${v.unitFare} BDT per seat plus 20 BDT service charge.` : '';
    this.ctx.event('seats.held', { seats: v.reserved, wanted: v.seats, holdExpiresAt: v.holdExpiresAt, unitFare: v.unitFare }, `Held ${reservedAll.length} seat(s): ${v.reserved.join(', ')}${short}. Hold ends ${formatDhaka(v.holdExpiresAt)}.${est}`, 'success');

    await this.otpStep();
    this.check();
    await this.passengerStep(reservedAll.length);
    this.check();
    await this.confirmStep();
    await this.paymentStep();
  }

  /**
   * Search every `everyMs` (with ±20% jitter so several accounts on one IP do not fire together) until seats
   * free up, then book. Failed or rate-limited searches double the wait up to WATCH_MAX_BACKOFF_MS.
   * A hold that runs out unanswered goes back to watching.
   */
  private async watch(everyMs: number): Promise<void> {
    const v = this.view;
    const endAt = journeyDayEnd(v.date) ?? now();
    let checks = 0;
    let missed = 0;
    let failures = 0;
    for (;;) {
      this.check();
      if (now() >= endAt) throw new Error('journey day is over and no seat freed up');
      checks++;
      v.checks = checks;
      v.nextCheckAt = null;
      this.set('watching', 'checking now');
      if (!(await this.ctx.ensureLoggedIn(now() + everyMs + 10 * 60_000))) throw new Error('not logged in');
      this.watchSearchFailed = false;
      const held = await this.tryHold(() => this.searchOnce());
      failures = this.watchSearchFailed ? failures + 1 : 0;
      v.lastCheckAt = now();
      let wait = Math.min(everyMs * 2 ** failures, WATCH_MAX_BACKOFF_MS);
      if (held === 'locked') {
        wait = Math.max(wait, WATCH_LOCKED_WAIT_MS);
        this.say(`Account is locked by an unpaid booking. Checking again in ${every(wait)}.`);
      } else if (held) {
        try { await this.checkout(held); return; } catch (e) {
          if (!(e instanceof HoldExpired)) throw e;
          missed++;
          if (missed >= MAX_MISSED_HOLDS) throw new Error(`seats were held ${missed} times with no answer; stopped watching`);
          this.otpWaiter = null; this.goWaiter = null;
          v.reserved = []; v.holdExpiresAt = null; v.fare = null;
          this.say(`The seat hold ran out before you answered. Back to watching every ${every(everyMs)}.`);
          await this.ctx.rail.openSearch(v.from, v.to, v.date, v.classes[0] ?? 'S_CHAIR', 'full').catch(() => undefined);
        }
      }
      wait = Math.round(wait * (0.8 + Math.random() * 0.4));
      v.nextCheckAt = now() + wait;
      this.set('watching', failures ? `last ${failures === 1 ? 'search' : `${failures} searches`} failed, waiting longer` : '');
      await this.pause(wait);
    }
  }

  /** Set by searchOnce when the railway search errored or rate-limited, so watch() can back off. */
  private watchSearchFailed = false;

  /** One search for the watch loop; null when nothing matches. */
  private async searchOnce(): Promise<Target | null> {
    const v = this.view;
    const cls = v.classes[0] ?? 'S_CHAIR';
    const fail = (e: unknown) => ({ ok: false, status: 0, trains: [], error: String(e) });
    let r = await this.ctx.rail.search(v.from, v.to, v.date, cls).catch(fail);
    if (r.status === 401 && (await this.ctx.ensureLoggedIn(now() + 3600_000, true))) r = await this.ctx.rail.search(v.from, v.to, v.date, cls).catch(fail);
    if (!r.ok) {
      this.watchSearchFailed = true;
      this.log.warn(`watch search failed (${r.status}): ${r.error ?? ''}`);
      return null;
    }
    const target = this.chooseTarget(r.trains);
    if (target) this.ctx.event('open.detected', { train: target.train.tripNumber, cls: target.cls }, `Seats free: ${target.train.tripNumber} ${target.cls}.`, 'success');
    return target;
  }

  private async pause(ms: number): Promise<void> {
    const end = now() + ms;
    while (now() < end) { this.check(); await sleep(Math.min(1000, end - now())); }
  }

  private async prepare(): Promise<void> {
    // Planned bookings always start from a fresh login, even if a session exists.
    const planned = !this.view.watchEveryMs && this.view.openAt - this.view.createdAt > 60_000;
    const okLogin = await this.ctx.ensureLoggedIn(Math.max(now(), this.view.openAt) + 30 * 60_000, planned);
    if (!okLogin) throw new Error('not logged in');
    const hist = await this.ctx.rail.purchaseHistory().catch(() => ({ ok: false, orders: [] }));
    this.knownOrders = new Set(hist.orders.map((o) => o.orderId));
    const v = this.view;
    const cls = v.classes[0] ?? 'S_CHAIR';
    await this.ctx.rail.openSearch(v.from, v.to, v.date, cls, 'full');
    this.set('preparing', 'search page open');
  }

  private chooseTarget(trains: TrainSummary[]): Target | null {
    const v = this.view;
    const wanted = v.train ? trains.filter((t) => t.tripNumber.toLowerCase().includes(v.train!.toLowerCase())) : trains;
    for (const cls of v.classes) {
      for (const train of wanted) {
        const st = train.seatTypes.find((s) => s.type === cls && s.online > 0);
        if (st) return { train, cls };
      }
    }
    return null;
  }

  private async pollForOpening(): Promise<Target> {
    const v = this.view;
    const started = now();
    let polls = 0;
    this.set('polling', 'waiting for seats to appear');
    for (;;) {
      this.check();
      const elapsed = now() - started;
      if (elapsed > 15 * 60_000) throw new Error('no seats appeared within 15 minutes');
      const r = await this.ctx.rail.search(v.from, v.to, v.date, v.classes[0] ?? 'S_CHAIR').catch((e: unknown) => ({ ok: false, status: 0, trains: [], error: String(e) }));
      polls++;
      if (r.ok) {
        const target = this.chooseTarget(r.trains);
        if (target) {
          this.ctx.event('open.detected', { train: target.train.tripNumber, cls: target.cls, polls, ms: now() - started }, `Seats open: ${target.train.tripNumber} ${target.cls} after ${polls} polls.`, 'success');
          return target;
        }
        if (polls === 1 && r.trains.length === 0) this.say('Target date not listed yet, polling.');
      } else if (r.status === 429) {
        this.log.warn('rate limited, backing off');
        await sleep(2000);
      } else if (r.status === 401) {
        this.say('Session rejected mid-poll, logging in again.');
        if (!(await this.ctx.ensureLoggedIn(now() + 3600_000, true))) throw new Error('re-login failed during polling');
        await this.ctx.rail.openSearch(v.from, v.to, v.date, v.classes[0] ?? 'S_CHAIR', 'full');
      }
      const jitter = Math.floor(Math.random() * 200) - 100;
      await sleep(elapsed < 120_000 ? this.ctx.cfg.pollIntervalMs + jitter : 3000);
    }
  }

  private async reserve(train: TrainSummary, cls: string): Promise<Held | 'locked' | 'retry'> {
    const v = this.view;
    const rail = this.ctx.rail;
    const st = await rail.openSearch(v.from, v.to, v.date, cls, 'inapp');
    if (st.bookNowEnabled === 0) this.log.warn('no BOOK NOW enabled after search render');
    const bn = await rail.bookNow(train.tripNumber, cls);
    if (!bn.ok || !bn.layout) {
      if (bn.error && LOCK_RE.test(bn.error)) { this.say(bn.error); return 'locked'; }
      this.say(`Could not open seat layout: ${bn.error ?? 'unknown'}`);
      return 'retry';
    }
    const candidates = pickCandidates(bn.layout, v.seats, { coachPick: v.coachPick, seatPick: v.seatPick, myCoaches: v.myCoaches });
    if (candidates.length === 0) return 'retry';
    this.log.info('candidates', candidates.slice(0, 8).map((c) => c.seatNumber));
    const res = await rail.reserveSeats(candidates, v.seats);
    if (res.failed.length) this.log.info('failed seats', res.failed);
    if (res.reserved.length === 0) return 'retry';
    return { reserved: res.reserved, firstReservedAt: res.firstReservedAt };
  }

  private waitUser<T>(assign: (w: Waiter<T>) => void, deadline: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new HoldExpired()), Math.max(1000, deadline - now()));
      assign({ resolve: (val) => { clearTimeout(timer); resolve(val); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    });
  }

  private async otpStep(): Promise<void> {
    const v = this.view;
    const cont = await this.ctx.rail.continuePurchase();
    if (!cont.ok) throw new Error(`continue failed: ${cont.error}`);
    if (cont.message !== 'otp_sent') return;
    const deadline = v.holdExpiresAt ?? now() + HOLD_MS;
    for (;;) {
      this.set('awaiting_otp', 'waiting for SMS code');
      this.ctx.event('otp.sent', { mobile: this.ctx.account.mobile, deadline }, `OTP sent to ${this.ctx.account.mobile}. Reply with the 4-digit code before ${formatDhaka(deadline)}.`, 'warn');
      const code = await this.waitUser<string>((w) => { this.otpWaiter = w; }, deadline);
      this.check();
      const r = await this.ctx.rail.enterOtp(code);
      if (r.ok) { this.ctx.event('otp.ok', {}, 'OTP accepted.', 'success'); return; }
      this.say(`OTP rejected: ${r.error ?? 'unknown'}. Send the code again, or type "resend".`);
    }
  }

  private async passengerStep(count: number): Promise<void> {
    const v = this.view;
    this.set('passengers', 'filling names');
    const list = v.passengers.slice(0, count);
    while (list.length < count) list.push({ name: this.ctx.account.passengers[list.length]?.name ?? `Passenger ${list.length + 1}`, type: 'adult' });
    const r = await this.ctx.rail.fillPassengers(list);
    if (!r.ok) this.say(`Passenger form warning: ${r.error ?? r.message ?? ''}`);
    v.fare = await this.ctx.rail.fareDetails().catch(() => null);
    this.ctx.store.saveJob(v);
    const fare = v.fare ? `total ${v.fare.total} BDT (${v.fare.ticket} fare${v.fare.vat ? ` + ${v.fare.vat} VAT` : ''} + ${v.fare.service} service${v.fare.bedding ? ` + ${v.fare.bedding} bedding` : ''})` : '';
    if (v.autoGo) return;
    const deadline = v.holdExpiresAt ?? now() + HOLD_MS;
    this.set('awaiting_go', 'waiting for go');
    this.ctx.event('confirm.ready', { seats: v.reserved, passengers: list.map((p) => p.name), fare, breakdown: v.fare, deadline }, `Seats ${v.reserved.join(', ')} for ${list.map((p) => p.name).join(', ')}${fare ? `, ${fare}` : ''}. Reply "go" to confirm and get the bKash link (this locks the account for 15 minutes), or "cancel".`, 'warn');
    await this.waitUser<void>((w) => { this.goWaiter = w; }, deadline);
  }

  private async confirmStep(): Promise<void> {
    const v = this.view;
    this.set('confirming', 'proceed to payment');
    const urlPromise = this.ctx.waitPaymentUrl(25000);
    const r = await this.ctx.rail.proceedToPayment().catch((e: unknown) => {
      // The tab navigates to the blocked payment page right after confirm; a lost reply is expected.
      if (e instanceof HubError && e.code === 'timeout') return { ok: true } as ProceedResult;
      throw e;
    });
    if (!r.ok) throw new Error(`confirm failed: ${r.error}`);
    const url = r.redirectUrl ?? (await urlPromise);
    if (!url) throw new Error('booking confirmed but no payment link captured; check purchase history on the site');
    v.paymentUrl = url;
    v.paymentDeadline = now() + 15 * 60_000;
    this.set('awaiting_payment', 'pay on phone');
    this.ctx.event('payment.link', { url, deadline: v.paymentDeadline }, `Booking confirmed. Pay within 15 minutes with bKash on your phone (one-time link): ${url}`, 'warn');
    await sleep(1500);
    await this.ctx.rail.navigate(`${SITE}/`).catch(() => undefined);
  }

  private async paymentStep(): Promise<void> {
    const v = this.view;
    const end = now() + 20 * 60_000;
    while (now() < end) {
      this.check();
      await sleep(5000);
      const hist = await this.ctx.rail.purchaseHistory().catch(() => ({ ok: false, orders: [] }));
      const fresh = hist.orders.find((o) => !this.knownOrders.has(o.orderId) && o.orderStatus === 1);
      if (!fresh) continue;
      v.orderId = fresh.orderId;
      v.pnr = fresh.pnr;
      const det = await this.ctx.rail.tripDetails(fresh.orderId).catch(() => ({ ok: false }));
      const pdfUrl = det.ok && 'order' in det ? det.order?.pdfUrl ?? null : null;
      if (pdfUrl) {
        const file = `${fresh.pnr}.pdf`;
        try {
          const res = await fetch(pdfUrl);
          fs.writeFileSync(this.ctx.store.ticketPath(file), Buffer.from(await res.arrayBuffer()));
          v.ticketFile = file;
        } catch (e) { this.log.warn('pdf download failed', String(e)); }
      }
      this.set('done', `PNR ${fresh.pnr}`);
      this.ctx.event('ticket', { pnr: fresh.pnr, orderId: fresh.orderId, seats: v.reserved, file: v.ticketFile, train: fresh.tripNumber, journeyDate: fresh.journeyDate, from: v.from, to: v.to }, `Paid. PNR ${fresh.pnr}, order ${fresh.orderId}, seats ${v.reserved.join(', ')}.`, 'success');
      return;
    }
    throw new Error('payment not seen within 20 minutes; if you did pay, run "history"');
  }
}
