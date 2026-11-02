// Bookings column: an account rail (avatar, status, stage) and one detailed
// card for the selected account: stepper, next action, activity timeline, and
// account settings (phone alerts, removal) folded away at the bottom.
import type { AccountView, ChatMessage, JobState, JobView, UiState } from '../shared/protocol.js';
import { Activity } from './activity.js';
import { api, withToken } from './api.js';
import { countdown, el, liveBadge, otpInput, pill, ticker, toast } from './components.js';
import { confirmDialog } from './dialog.js';
import { clockDhaka, fmtDhaka } from './format.js';

const STEPS: { label: string; states: JobState[] }[] = [
  { label: 'Armed', states: ['scheduled', 'preparing', 'waiting_open'] },
  { label: 'Polling', states: ['polling', 'watching'] },
  { label: 'Seats held', states: ['booking', 'reserved'] },
  { label: 'OTP', states: ['awaiting_otp'] },
  { label: 'Confirm', states: ['passengers', 'awaiting_go', 'confirming'] },
  { label: 'Pay', states: ['awaiting_payment'] },
  { label: 'Ticket', states: ['done'] },
];
const ATTENTION: JobState[] = ['awaiting_otp', 'awaiting_go', 'awaiting_payment'];
/** "30 seconds", "5 minutes". */
function every(ms: number): string {
  return ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`;
}

/** States where the bot is working on its own; the next-action box shows a live badge. */
const RUNNING: JobState[] = ['scheduled', 'waiting_open', 'preparing', 'polling', 'watching', 'booking', 'reserved', 'passengers', 'confirming'];

const clockSec = (ts: number): string => clockDhaka(ts, true);

const ACTIVE: JobState[] = ['scheduled', 'preparing', 'waiting_open', 'polling', 'watching', 'booking', 'reserved', 'awaiting_otp', 'passengers', 'awaiting_go', 'confirming', 'awaiting_payment'];

export function initials(label: string): string {
  const parts = label.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

const AVATAR_HUES = [95, 300, 40, 180, 130, 20];
export function avatarHue(label: string): number {
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length] ?? 300;
}

/** Colour group for a booking stage; CSS maps each to one hue (see [data-stage] in app.css). */
export type StageKey = 'idle' | 'off' | 'armed' | 'search' | 'hold' | 'needs' | 'done' | 'failed' | 'cancelled';

export function stageKey(acc: AccountView): StageKey {
  if (acc.browser !== 'up' || !acc.connected) return 'off';
  if (!acc.loggedIn) return 'needs';
  const st = acc.job?.state;
  if (!st) return 'idle';
  if (st === 'scheduled' || st === 'waiting_open') return 'armed';
  if (st === 'preparing' || st === 'polling' || st === 'watching') return 'search';
  if (st === 'booking' || st === 'reserved' || st === 'passengers' || st === 'confirming') return 'hold';
  if (st === 'awaiting_otp' || st === 'awaiting_go' || st === 'awaiting_payment') return 'needs';
  return st;
}

export function stageOf(acc: AccountView): { text: string; tone: '' | 'ok' | 'warn' | 'bad' | 'accent'; attention: boolean } {
  const j = acc.job;
  if (acc.browser !== 'up' || !acc.connected) return { text: acc.browser === 'starting' ? 'Browser starting' : 'Browser off', tone: 'bad', attention: false };
  if (!acc.loggedIn) return { text: 'Logged out', tone: 'warn', attention: false };
  if (!j) return { text: 'Idle', tone: '', attention: false };
  switch (j.state) {
    case 'scheduled': case 'waiting_open': return { text: 'Armed', tone: 'accent', attention: false };
    case 'preparing': return { text: 'Preparing', tone: 'accent', attention: false };
    case 'polling': return { text: 'Polling', tone: 'accent', attention: false };
    case 'watching': return { text: 'Watching', tone: 'accent', attention: false };
    case 'booking': case 'reserved': return { text: 'Holding seats', tone: 'accent', attention: false };
    case 'awaiting_otp': return { text: 'OTP needed', tone: 'warn', attention: true };
    case 'passengers': case 'confirming': return { text: 'Confirming', tone: 'accent', attention: false };
    case 'awaiting_go': return { text: 'Your go needed', tone: 'warn', attention: true };
    case 'awaiting_payment': return { text: 'Pay now', tone: 'warn', attention: true };
    case 'done': return { text: 'Ticket issued', tone: 'ok', attention: false };
    case 'failed': return { text: 'Failed', tone: 'bad', attention: false };
    case 'cancelled': return { text: 'Cancelled', tone: '', attention: false };
  }
}

export class BookingsColumn {
  private state: UiState | null = null;
  private selected: string | null = null;
  private readonly cards = new Map<string, HTMLElement>();
  private readonly activities = new Map<string, Activity>();
  private readonly rail = el('div', { class: 'acct-rail', role: 'tablist', 'aria-label': 'Accounts' });
  private readonly detail = el('div', { class: 'acct-detail' });
  private readonly addForm: HTMLElement;

  constructor(root: HTMLElement) {
    this.addForm = this.addAccountForm();
    this.addForm.hidden = true;
    root.append(el('div', { class: 'section-title' }, el('h2', { text: 'Bookings' })), this.rail, this.addForm, this.detail);
  }

  setState(s: UiState): void {
    this.state = s;
    if (!this.selected || !s.accounts.some((a) => a.id === this.selected)) this.selected = s.accounts[0]?.id ?? null;
    const current = s.accounts.find((a) => a.id === this.selected);
    if (current && !stageOf(current).attention) {
      const needs = s.accounts.find((a) => stageOf(a).attention);
      if (needs) this.selected = needs.id;
    }
    this.renderRail();
    for (const acc of s.accounts) this.renderCard(acc);
    for (const [id, card] of this.cards) if (!s.accounts.some((a) => a.id === id)) { card.remove(); this.cards.delete(id); this.activities.delete(id); }
    for (const [id, card] of this.cards) card.hidden = id !== this.selected;
    if (s.accounts.length === 0) {
      this.detail.innerHTML = '';
      this.detail.append(el('div', { class: 'empty' }, 'No accounts yet. ', el('button', { class: 'btn btn-quiet', onclick: () => { this.addForm.hidden = false; } }, 'Add your first account')));
    }
  }

  hasActive(): boolean {
    return !!this.state?.accounts.some((a) => a.job && ACTIVE.includes(a.job.state));
  }

  appendEvent(m: ChatMessage): void {
    this.activities.get(m.accountId)?.append(m);
  }

  /** Select an account and bring its next action into view, focusing the OTP box when there is one. */
  focusAccount(id: string): void {
    this.select(id);
    requestAnimationFrame(() => {
      const card = this.cards.get(id);
      card?.querySelector('.action')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card?.querySelector<HTMLInputElement>('.otp input')?.focus({ preventScroll: true });
    });
  }

  private select(id: string): void {
    this.selected = id;
    this.renderRail();
    for (const [cid, card] of this.cards) card.hidden = cid !== id;
  }

  private renderRail(): void {
    const s = this.state;
    this.rail.innerHTML = '';
    if (!s) return;
    for (const acc of s.accounts) {
      const st = stageOf(acc);
      this.rail.append(el('button', { type: 'button', role: 'tab', 'data-stage': stageKey(acc), 'aria-selected': String(acc.id === this.selected), class: `acct ${acc.id === this.selected ? 'is-on' : ''} ${st.attention ? 'needs' : ''}`, onclick: () => this.select(acc.id) },
        el('span', { class: 'avatar', style: `--h:${avatarHue(acc.label)}`, text: initials(acc.label) }),
        el('span', { class: 'acct-text' }, el('span', { class: 'acct-name', text: acc.label }), el('span', { class: `acct-stage ${st.tone} ${acc.job && RUNNING.includes(acc.job.state) ? 'is-live' : ''}`, text: st.text })),
        st.attention ? el('span', { class: 'needs-dot', 'aria-label': 'needs you' }) : null));
    }
    this.rail.append(el('button', { type: 'button', class: 'acct acct-add', title: 'Add account', onclick: () => { this.addForm.hidden = !this.addForm.hidden; } }, el('span', { class: 'avatar plus', 'aria-hidden': 'true', text: '+' }), el('span', { class: 'acct-name', text: 'Add account' })));
  }

  private send(id: string, text: string): Promise<unknown> {
    return api('/api/chat', { method: 'POST', body: JSON.stringify({ accountId: id, text }) }).catch((e: Error) => toast(e.message));
  }

  private renderCard(acc: AccountView): void {
    let card = this.cards.get(acc.id);
    if (!card) {
      card = el('article', { class: 'booking' });
      const activity = new Activity(acc.id, (t) => this.send(acc.id, t));
      this.activities.set(acc.id, activity);
      const settings = el('details', { class: 'acct-more' }, el('summary', { text: 'Phone alerts and account' }), el('div', { class: 'acct-more-body' }));
      card.append(el('div', { class: 'booking-head' }), el('div', { class: 'booking-body' }), activity.root, settings);
      this.cards.set(acc.id, card);
      this.detail.append(card);
      if (window.innerWidth > 900) activity.open();
    }
    const j = acc.job;
    const working = !j ? null : ({
      preparing: 'Getting ready',
      polling: 'Polling the railway every half second',
      watching: `Watching for a free seat${j.checks ? `, ${j.checks} check${j.checks === 1 ? '' : 's'} so far` : ''}`,
      booking: 'Clicking seats',
      passengers: 'Filling passenger names',
      confirming: 'Confirming with the railway',
    } as Partial<Record<JobState, string>>)[j.state] ?? null;
    this.activities.get(acc.id)?.setWorking(working);
    card.dataset['stage'] = stageKey(acc);
    this.renderHead(card.querySelector('.booking-head') as HTMLElement, acc);
    this.renderBody(card.querySelector('.booking-body') as HTMLElement, acc);
    this.renderSettings(card.querySelector('.acct-more-body') as HTMLElement, acc);
  }

  private renderHead(head: HTMLElement, acc: AccountView): void {
    const tokenOk = acc.loggedIn && (acc.tokenExp ?? 0) > Date.now() + 60_000;
    const health = el('div', { class: 'health' },
      acc.browser !== 'up' ? pill(acc.browser === 'starting' ? 'Browser starting' : 'Browser off', 'bad', true) : null,
      acc.browser === 'up' && !acc.connected ? pill('Extension offline', 'bad', true) : null,
      acc.connected ? (tokenOk ? pill(`Logged in${acc.tokenExp ? ` until ${fmtDhaka(acc.tokenExp, false).split(', ')[1]}` : ''}`, 'ok', true) : pill(acc.loggedIn ? 'Session expiring' : 'Logged out', 'warn', true)) : null,
    );
    if (acc.connected && !tokenOk) health.append(el('button', { class: 'btn btn-sm', onclick: () => void this.send(acc.id, 'login') }, 'Log in'));
    if (acc.browser === 'down') health.append(el('button', { class: 'btn btn-sm', onclick: () => void this.send(acc.id, 'browser start') }, 'Start browser'));
    head.replaceChildren(
      el('div', { class: 'head-id' }, el('span', { class: 'avatar lg', style: `--h:${avatarHue(acc.label)}`, text: initials(acc.label) }),
        el('div', {}, el('h3', { text: acc.label }), el('div', { class: 'who', text: `${acc.mobile}${acc.displayName ? ` · ${acc.displayName}` : ''}` }))),
      health);
  }

  /** ntfy topic to subscribe to in the phone app, with copy and test buttons, and account removal. */
  private renderSettings(box: HTMLElement, acc: AccountView): void {
    const topic = acc.ntfyTopic;
    const alerts = topic
      ? el('div', { class: 'alerts-line' }, 'Subscribe in the ntfy app to', el('code', { text: topic }),
        el('button', { class: 'btn btn-sm', type: 'button', onclick: () => { void navigator.clipboard.writeText(topic).then(() => toast('Topic copied.')); } }, 'Copy'),
        el('button', { class: 'btn btn-sm', type: 'button', onclick: () => { void this.send(acc.id, 'notify'); toast('Test alert sent.'); } }, 'Send test'))
      : el('div', { class: 'alerts-line', text: 'Phone alerts are off for this account.' });
    const remove = el('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: async () => {
      if (!(await confirmDialog({ title: `Remove ${acc.label}?`, text: `${acc.mobile} leaves the bot. Its browser profile stays on disk, so you can add it back later.`, confirm: 'Remove account', cancel: 'Keep account', danger: true }))) return;
      try { await api(`/api/accounts/${encodeURIComponent(acc.id)}`, { method: 'DELETE' }); toast('Account removed.'); } catch (e) { toast((e as Error).message); }
    } }, 'Remove account');
    box.replaceChildren(alerts, el('div', {}, remove));
  }

  private renderBody(body: HTMLElement, acc: AccountView): void {
    body.innerHTML = '';
    const j = acc.job;
    if (!j) {
      body.append(el('div', { class: 'empty booking-empty' },
        el('h4', { text: 'No booking yet' }),
        el('p', { text: 'Plan a trip and pick this account under "Book with". Progress shows up here.' })));
      return;
    }
    const action = this.action(acc, j);
    action.dataset['state'] = j.state;
    const title = action.querySelector('h4');
    if (title && RUNNING.includes(j.state)) {
      const top = el('div', { class: 'action-top' });
      title.replaceWith(top);
      top.append(title, liveBadge(j.state === 'scheduled' || j.state === 'waiting_open' ? 'Armed' : 'Running'));
    }
    body.append(
      el('div', { class: 'trip-line' }, el('b', { text: `${j.from} → ${j.to}` }), el('span', { text: `${j.date} · ${j.seats} × ${j.classes.join(' › ')} · ${j.train ?? 'first train with seats'}` }), el('span', { text: j.passengers.map((p) => p.name).join(', ') })),
      this.stepper(j),
      action,
    );
  }

  private stepper(j: JobView): HTMLElement {
    const idx = STEPS.findIndex((s) => s.states.includes(j.state));
    const terminal = j.state === 'failed' || j.state === 'cancelled';
    const steps = el('div', { class: 'steps' });
    STEPS.forEach((s, i) => {
      const done = j.state === 'done' ? true : i < idx;
      const now = i === idx && !terminal;
      steps.append(el('div', { class: `step ${done ? 'done' : ''} ${now ? 'now' : ''} ${terminal && i === idx ? 'fail' : ''}` }, el('i', { text: done ? '✓' : terminal && i === idx ? '!' : '' }), s.label === 'Polling' && j.state === 'watching' ? 'Watching' : s.label));
    });
    return steps;
  }

  private seatsBlock(j: JobView): HTMLElement {
    const n = j.reserved.length;
    const est = j.unitFare ? j.unitFare * n : null;
    const f = j.fare;
    const rows: [string, string][] = f
      ? [[`${n} × ticket`, `${f.ticket} ৳`], ...(f.vat ? [['VAT', `${f.vat} ৳`] as [string, string]] : []), ['Service charge', `${f.service} ৳`], ...(f.bedding ? [['Bedding', `${f.bedding} ৳`] as [string, string]] : [])]
      : est ? [[`${n} × ${j.unitFare} ৳ (fare incl. VAT)`, `${est} ৳`], ['Service charge (railway adds ~20 ৳ per order)', 'exact on next step']] : [];
    const total = f ? f.total : est;
    return el('div', { class: 'seat-block' },
      el('div', { class: 'seat-block-head' }, el('span', { class: 'muted', text: `Seats held (${j.classes[0] ?? ''})` }), el('div', { class: 'seat-chips' }, ...j.reserved.map((x) => el('span', { class: 'seat', text: x })))),
      rows.length ? el('div', { class: 'fare-table' }, ...rows.flatMap(([k, v]) => [el('span', { text: k }), el('b', { text: v })]),
        el('span', { class: 'fare-total', text: f ? 'Total to pay' : 'Estimated total' }), el('b', { class: 'fare-total', text: total !== null ? `${total} ৳` : '' })) : null);
  }

  private action(acc: AccountView, j: JobView): HTMLElement {
    const id = acc.id;
    const cancel = el('button', { class: 'btn btn-danger', onclick: async () => {
      if (await confirmDialog({ title: 'Cancel this booking?', text: `${j.from} → ${j.to}, ${j.date}. The bot stops, and any seats it holds are released by the railway within 5 minutes.`, confirm: 'Cancel booking', cancel: 'Keep booking', danger: true })) void this.send(id, 'cancel');
    } }, 'Cancel');
    const hold = j.holdExpiresAt ? countdown(j.holdExpiresAt, 'Seats held for') : null;
    switch (j.state) {
      case 'scheduled':
      case 'waiting_open':
        return el('div', { class: 'action' }, el('h4', { text: 'Armed' }), el('p', { class: 'muted', text: `Opens ${fmtDhaka(j.openAt, false)} BST. Keep this phone nearby for the OTP.` }), el('div', { class: 'row-actions' }, countdown(j.openAt, 'Opens in', 5 * 60_000), cancel));
      case 'preparing':
        return el('div', { class: 'action' }, el('h4', { text: 'Getting ready' }), el('p', { class: 'muted', text: j.note || 'Checking login and opening the search page.' }), el('div', { class: 'row-actions' }, cancel));
      case 'polling':
        return el('div', { class: 'action' }, el('h4', { text: 'Watching for seats' }), el('p', { class: 'muted', text: 'Polling the railway every half second. Seats are clicked the moment they appear.' }), el('div', { class: 'row-actions' }, cancel));
      case 'watching': {
        const next = j.nextCheckAt ?? null;
        return el('div', { class: 'action' },
          el('h4', { text: 'Watching for a free seat' }),
          el('dl', { class: 'run-stats' },
            el('div', {}, el('dt', { text: 'Checks' }), el('dd', { text: String(j.checks ?? 0) })),
            el('div', {}, el('dt', { text: 'Last check' }), el('dd', { text: j.lastCheckAt ? clockSec(j.lastCheckAt) : '–' })),
            el('div', {}, el('dt', { text: 'Next check' }), el('dd', {}, next ? ticker(next, 'now') : 'now'))),
          j.note && j.note !== 'checking now' ? el('p', { class: 'run-note', text: j.note }) : null,
          el('p', { class: 'muted', text: `Searches every ${every(j.watchEveryMs ?? 30_000)} until the journey day ends. When a seat frees up the bot holds it and asks you for the OTP.` }),
          el('div', { class: 'row-actions' }, cancel));
      }
      case 'booking':
        return el('div', { class: 'action hot' }, el('h4', { text: 'Grabbing seats' }), el('p', { class: 'muted', text: j.note }));
      case 'reserved':
        return el('div', { class: 'action hot' }, el('h4', { text: `Held ${j.reserved.length} seat${j.reserved.length > 1 ? 's' : ''}` }), this.seatsBlock(j), el('p', { class: 'muted', text: 'Requesting the OTP.' }), hold);
      case 'awaiting_otp': {
        const box = otpInput((code) => { void this.send(id, `otp ${code}`); toast('Code sent to the bot.'); });
        return el('div', { class: 'action hot' },
          el('h4', { text: 'Enter your railway code' }),
          el('p', { class: 'lead', text: `Type the 4-digit code the railway just sent to ${acc.mobile}.` }),
          box,
          el('div', { class: 'row-actions' }, hold, el('button', { class: 'btn btn-quiet', onclick: () => void this.send(id, 'resend') }, 'Resend code'), cancel),
          this.seatsBlock(j));
      }
      case 'passengers':
        return el('div', { class: 'action hot' }, el('h4', { text: 'Filling passenger names' }), this.seatsBlock(j), hold);
      case 'awaiting_go':
        return el('div', { class: 'action hot' },
          el('h4', { text: 'Check and confirm' }),
          this.seatsBlock(j),
          el('div', { class: 'kv' }, el('span', { text: 'Passengers' }), el('b', { text: j.passengers.slice(0, j.reserved.length).map((p) => p.name).join(', ') }), el('span', { text: 'Train' }), el('b', { text: `${j.train ?? ''} ${j.from} → ${j.to}, ${j.date}` })),
          el('p', { class: 'muted', text: 'Confirming asks the railway for a bKash link and locks this account for 15 minutes whether or not you pay. Have bKash ready.' }),
          el('div', { class: 'row-actions' }, el('button', { class: 'btn btn-primary btn-lg', onclick: () => void this.send(id, 'go') }, 'Confirm and get bKash link'), hold, cancel));
      case 'confirming':
        return el('div', { class: 'action hot' }, el('h4', { text: 'Confirming with the railway' }));
      case 'awaiting_payment': {
        const url = j.paymentUrl ?? '';
        const copy = el('button', { class: 'btn', onclick: () => { void navigator.clipboard.writeText(url).then(() => toast('Link copied.')); } }, 'Copy link');
        return el('div', { class: 'action hot' },
          el('h4', { text: j.fare ? `Pay ${j.fare.total} ৳ with bKash` : 'Pay with bKash' }),
          el('p', { class: 'lead', text: 'Open this one-time link on your phone and pay. The bot watches your purchase history and fetches the ticket.' }),
          el('a', { class: 'btn btn-primary btn-lg btn-block', href: url, target: '_blank', rel: 'noopener' }, 'Open bKash payment'),
          el('div', { class: 'linkbox' }, el('input', { class: 'input', readonly: true, value: url }), copy),
          el('div', { class: 'row-actions' }, j.paymentDeadline ? countdown(j.paymentDeadline, 'Pay within', 3 * 60_000) : null, el('span', { class: 'muted', text: 'If your phone shows "booking unsuccessful" after paying, ignore it; the result appears here.' })),
          this.seatsBlock(j));
      }
      case 'done':
        return el('div', { class: 'action good' },
          el('h4', { text: `Ticket issued · PNR ${j.pnr ?? ''}` }),
          el('div', { class: 'seat-chips' }, ...j.reserved.map((x) => el('span', { class: 'seat', text: x }))),
          el('div', { class: 'kv' }, el('span', { text: 'Paid' }), el('b', { text: j.fare ? `${j.fare.total} ৳` : '' }), el('span', { text: 'Order' }), el('b', { text: String(j.orderId ?? '') })),
          el('div', { class: 'row-actions' }, j.ticketFile ? el('a', { class: 'btn btn-primary', href: withToken(`/tickets/${j.ticketFile}`), target: '_blank', rel: 'noopener' }, 'Open ticket PDF') : el('button', { class: 'btn', onclick: () => void this.send(id, `ticket ${j.orderId ?? ''}`) }, 'Fetch PDF')));
      case 'failed':
        return el('div', { class: 'action bad' }, el('h4', { text: 'Booking failed' }), el('p', { text: j.note }), el('p', { class: 'muted', text: 'Plan again when ready.' }));
      case 'cancelled':
        return el('div', { class: 'action' }, el('h4', { text: 'Cancelled' }), el('p', { class: 'muted', text: 'Held seats are released by the railway within 5 minutes.' }));
    }
  }

  private addAccountForm(): HTMLElement {
    const f = (ph: string, type = 'text', cls = '') => el('input', { class: `input ${cls}`, placeholder: ph, type, autocomplete: 'off' });
    const label = f('Label shown in the rail, e.g. Mum'), mobile = f('Railway account mobile 01XXXXXXXXX', 'tel'), password = f('Railway account password', 'password'), wallet = f('bKash wallet for this account (optional)', 'tel'), names = f('Default passenger names, comma separated', 'text', 'full');
    const btn = el('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      btn.disabled = true;
      try {
        await api('/api/accounts', { method: 'POST', body: JSON.stringify({ label: label.value, mobile: mobile.value, password: password.value, bkashWallet: wallet.value, passengers: names.value.split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, type: 'adult' })) }) });
        [label, mobile, password, wallet, names].forEach((i) => { i.value = ''; });
        this.addForm.hidden = true;
        toast('Account added, its browser is starting.');
      } catch (e) { toast((e as Error).message); } finally { btn.disabled = false; }
    } }, 'Add account');
    return el('div', { class: 'add-card' },
      el('div', { class: 'add-head' }, el('h3', { text: 'Add an account' }), el('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => { this.addForm.hidden = true; } }, 'Close')),
      el('div', { class: 'add-form' }, label, mobile, password, wallet, names, el('div', { class: 'full row-actions' }, btn, el('small', { text: 'Each account runs its own browser and books on its own. Up to 4 seats per account per order.' }))));
  }
}
