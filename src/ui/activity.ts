// Activity: the story of one account. Structured events render as rich rows;
// plain messages fall back to text. Filters, day dividers, relative times,
// unread badge, working indicator and a command line with history.
import type { ChatKind, ChatMessage } from '../shared/protocol.js';
import { ACTIVITY_ACTIONS, activityAction } from './activity-actions.js';
import { commandOutput } from './activity-output.js';
import { api, withToken } from './api.js';
import { countdown, el, toast } from './components.js';
import { fmtDhaka } from './format.js';

type Filter = 'all' | 'needs' | 'milestones' | 'errors';
const FILTERS: { key: Filter; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'needs', label: 'Needs me' }, { key: 'milestones', label: 'Milestones' }, { key: 'errors', label: 'Errors' }];
const SUGGEST = ['status', 'screenshot', 'history', 'login', 'help', 'cancel', 'resend', 'browser restart'];

export function classifyText(t: string): ChatKind {
  if (/failed|error|rejected|could not|locked|expired|not seen|unsuccessful|cancelled/i.test(t)) return 'error';
  if (/reply with|reply "go"|type the|otp sent|pay within|click|needs you|wants a human/i.test(t)) return 'warn';
  if (/held \d|logged in\.|paid\.|ticket issued|accepted|confirmed\.|seats open|planned|scheduled/i.test(t)) return 'success';
  return 'info';
}

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class Activity {
  readonly root: HTMLElement;
  private readonly tl = el('div', { class: 'timeline' });
  private readonly summaryBadge = el('span', { class: 'pill warn ev-unread', hidden: true });
  private readonly jump: HTMLButtonElement;
  private readonly working = el('div', { class: 'ev-working', hidden: true });
  private readonly details: HTMLDetailsElement;
  private all: ChatMessage[] = [];
  private filter: Filter = 'all';
  private loaded = false;
  private unread = 0;
  private shown = 0;
  private readonly times = new Map<HTMLElement, number>();
  private readonly cmdHistory: string[] = [];
  private cmdIndex = -1;

  constructor(private readonly accountId: string, private readonly send: (text: string) => Promise<unknown>) {
    this.jump = el('button', { class: 'btn btn-sm ev-jump', type: 'button', hidden: true, onclick: () => { this.tl.scrollTop = this.tl.scrollHeight; this.jump.hidden = true; } }, '↓ Latest');
    this.tl.addEventListener('scroll', () => { if (this.atBottom()) this.jump.hidden = true; });
    const filters = el('div', { class: 'seg', role: 'tablist' }, ...FILTERS.map((f) => el('button', { type: 'button', role: 'tab', class: `seg-btn ${f.key === this.filter ? 'is-on' : ''}`, 'data-f': f.key, onclick: () => this.setFilter(f.key) }, f.label)));
    const input = el('input', { class: 'input', list: `cmds-${accountId}`, 'aria-label': 'Railway bot command', placeholder: 'Type a command…', autocomplete: 'off',
      onkeydown: (e) => {
        const ke = e as KeyboardEvent;
        if (ke.key === 'ArrowUp' && this.cmdHistory.length) { ke.preventDefault(); this.cmdIndex = Math.min(this.cmdIndex + 1, this.cmdHistory.length - 1); input.value = this.cmdHistory[this.cmdHistory.length - 1 - this.cmdIndex] ?? ''; }
        if (ke.key === 'ArrowDown') { ke.preventDefault(); this.cmdIndex = Math.max(this.cmdIndex - 1, -1); input.value = this.cmdIndex < 0 ? '' : this.cmdHistory[this.cmdHistory.length - 1 - this.cmdIndex] ?? ''; }
      } });
    const datalist = el('datalist', { id: `cmds-${accountId}` }, ...SUGGEST.map((c) => el('option', { value: c })));
    const form = el('form', { class: 'cmdline', onsubmit: (e) => { e.preventDefault(); const t = input.value.trim(); if (!t) return; this.cmdHistory.push(t); this.cmdIndex = -1; void this.send(t); input.value = ''; } }, input, datalist, el('button', { class: 'btn', type: 'submit' }, 'Send'));
    this.details = el('details', { class: 'activity', ontoggle: () => { if (this.details.open) { void this.load(); this.unread = 0; this.summaryBadge.hidden = true; } } },
      el('summary', {}, el('span', { class: 'ev-title', text: 'Activity' }), this.summaryBadge, el('span', { class: 'muted ev-hint', text: 'Booking updates and account checks' })),
      filters,
      el('div', { class: 'tl-wrap' }, this.tl, this.working, this.jump),
      el('div', { class: 'quick' }, el('span', { class: 'quick-label', text: 'Account actions' }),
        el('div', { class: 'quick-actions', role: 'group', 'aria-label': 'Account actions' }, ...ACTIVITY_ACTIONS.map((action) => activityAction(action.command, action.label, action.description, (command) => { this.setFilter('all'); return this.send(command); }, action.icon)))),
      el('div', { class: 'command-label' }, el('label', { for: `command-${accountId}`, text: 'Custom command' }), el('span', { text: '↑ recalls your last command' })),
      form);
    input.id = `command-${accountId}`;
    this.root = this.details;
    window.setInterval(() => { for (const [node, ts] of this.times) if (node.isConnected) node.textContent = timeAgo(ts); else this.times.delete(node); }, 30_000);
  }

  open(): void { this.details.open = true; }

  setWorking(label: string | null): void {
    this.working.hidden = !label;
    if (label) { this.working.innerHTML = ''; this.working.append(el('span', { class: 'dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), label); }
  }

  append(m: ChatMessage): void {
    this.all.push(m);
    if (!this.loaded) return;
    const wasBottom = this.atBottom();
    if (this.matches(m)) { this.addRow(m); this.shown++; }
    if (wasBottom) this.toBottom(); else this.jump.hidden = false;
    if (!this.details.open && m.from === 'bot') { this.unread++; this.summaryBadge.textContent = `${this.unread} new`; this.summaryBadge.hidden = false; }
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const hist = await api<ChatMessage[]>(`/api/chat?account=${encodeURIComponent(this.accountId)}`);
      const pending = this.all;
      this.all = [...hist, ...pending.filter((p) => !hist.some((h) => h.ts === p.ts && h.text === p.text))];
    } catch (e) { toast((e as Error).message); }
    this.rebuild();
  }

  private atBottom(): boolean { return this.tl.scrollHeight - this.tl.scrollTop - this.tl.clientHeight < 40; }

  private setFilter(f: Filter): void {
    this.filter = f;
    this.root.querySelectorAll<HTMLElement>('.seg-btn').forEach((b) => b.classList.toggle('is-on', b.dataset['f'] === f));
    this.rebuild();
  }

  private kindOf(m: ChatMessage): ChatKind | 'user' {
    if (m.from === 'user') return 'user';
    return m.kind ?? classifyText(m.text);
  }

  private matches(m: ChatMessage): boolean {
    const k = this.kindOf(m);
    switch (this.filter) {
      case 'all': return true;
      case 'needs': return k === 'warn';
      case 'milestones': return k === 'success' || !!m.event;
      case 'errors': return k === 'error';
    }
  }

  private rebuild(): void {
    this.tl.innerHTML = '';
    this.times.clear();
    const list = this.all.filter((m) => this.matches(m));
    const start = Math.max(0, list.length - 60);
    if (start > 0) {
      const earlier = el('button', { class: 'btn btn-quiet btn-sm ev-earlier', type: 'button', onclick: () => { earlier.remove(); this.renderList(list.slice(0, start), true); } }, `Show ${start} earlier`);
      this.tl.append(earlier);
    }
    this.renderList(list.slice(start), false);
    this.shown = list.length - start;
    if (list.length === 0) this.tl.append(el('div', { class: 'ev-empty', text: this.filter === 'all' ? 'Nothing yet. Plan a trip and the story starts here.' : 'Nothing in this filter.' }));
    this.toBottom();
  }

  private toBottom(): void {
    const go = () => { this.tl.scrollTop = this.tl.scrollHeight; };
    go(); requestAnimationFrame(go); setTimeout(go, 150);
  }

  private lastDay: string | null = null;
  private renderList(list: ChatMessage[], prepend: boolean): void {
    if (prepend) {
      const frag = document.createDocumentFragment();
      let day: string | null = null;
      for (const m of list) { const d = this.dayLabel(m.ts); if (d !== day) { day = d; frag.append(el('div', { class: 'ev-day', text: d })); } frag.append(this.row(m)); }
      const firstDay = this.tl.querySelector('.ev-day');
      if (firstDay && day === firstDay.textContent) firstDay.remove();
      this.tl.prepend(frag);
      return;
    }
    this.lastDay = null;
    for (const m of list) this.addRow(m);
  }

  private addRow(m: ChatMessage): void {
    this.tl.querySelector('.ev-empty')?.remove();
    const d = this.dayLabel(m.ts);
    if (d !== this.lastDay) { this.lastDay = d; this.tl.append(el('div', { class: 'ev-day', text: d })); }
    this.tl.append(this.row(m));
  }

  private dayLabel(ts: number): string {
    const d = new Date(ts), t = new Date();
    const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
    return same(d, t) ? 'Today' : same(d, new Date(t.getTime() - 86400_000)) ? 'Yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  private row(m: ChatMessage): HTMLElement {
    const kind = this.kindOf(m);
    const rich = (m.event ? this.rich(m) : null) ?? commandOutput(m, this.send);
    const glyph = kind === 'success' ? '✓' : kind === 'warn' ? '!' : kind === 'error' ? '×' : kind === 'user' ? '›' : '·';
    const body = el('div', { class: 'ev-body' });
    if (rich) body.append(rich);
    else {
      const long = m.text.length > 260;
      const text = el('div', { class: `ev-text ${long ? 'is-clamped' : ''}` }, m.text);
      body.append(text);
      if (long) body.append(el('button', { class: 'ev-more', type: 'button', onclick: (e) => { const c = text.classList.toggle('is-clamped'); (e.target as HTMLElement).textContent = c ? 'Show more' : 'Show less'; } }, 'Show more'));
    }
    if (m.link && !rich) body.append(el('a', { class: 'btn btn-sm ev-link', href: withToken(m.link), target: '_blank', rel: 'noopener', text: m.link.startsWith('/tickets/') ? 'Open ticket PDF' : 'Open link' }));
    if (m.image?.startsWith('data:')) body.append(el('img', { src: m.image, alt: 'Browser screenshot', onclick: () => window.open(m.image) }));
    const time = el('time', { text: timeAgo(m.ts), title: fmtDhaka(m.ts), datetime: new Date(m.ts).toISOString() });
    this.times.set(time, m.ts);
    return el('div', { class: `event ${kind} ${m.event ? 'ev-' + m.event.type.replace('.', '-') : ''}` }, el('span', { class: 'ev-glyph', 'aria-hidden': 'true', text: glyph }), body, time);
  }

  private rich(m: ChatMessage): HTMLElement | null {
    const d = m.event?.data ?? {};
    const future = (v: unknown) => { const n = num(v); return n && n > Date.now() ? n : null; };
    switch (m.event?.type) {
      case 'job.created': {
        const open = num(d['openAt']);
        return el('div', { class: 'ev-card' },
          el('div', { class: 'ev-card-title' }, el('b', { text: `${str(d['from'])} → ${str(d['to'])}` }), el('span', { class: 'muted', text: ` · ${str(d['date'])}` })),
          el('div', { class: 'ev-meta' }, `${str(d['seats'])} × ${arr(d['classes']).join(' › ')}`, ' · ', str(d['train']) || 'first train with seats', ' · ', arr(d['passengers']).join(', ')),
          open ? (open <= Date.now() ? el('span', { class: 'pill ok', text: 'started now' }) : countdown(open, 'Opens in', 5 * 60_000)) : null);
      }
      case 'open.detected':
        return el('div', {}, el('b', { text: 'Seats appeared' }), ` on ${str(d['train'])} ${str(d['cls'])}`, el('span', { class: 'muted', text: ` · ${str(d['polls'])} polls, ${(Number(d['ms'] ?? 0) / 1000).toFixed(1)} s` }));
      case 'seats.held': {
        const seats = arr(d['seats']);
        const hold = future(d['holdExpiresAt']);
        const wanted = num(d['wanted']);
        const unit = num(d['unitFare']);
        return el('div', {}, el('b', { text: `Held ${seats.length} seat${seats.length > 1 ? 's' : ''}` }), wanted && wanted > seats.length ? el('span', { class: 'muted', text: ` (wanted ${wanted})` }) : null,
          el('div', { class: 'seat-chips' }, ...seats.map((s) => el('span', { class: 'seat', text: s }))),
          unit ? el('div', { class: 'ev-meta', text: `${unit} ৳ per seat incl. VAT, about ${unit * seats.length} ৳ plus service charge` }) : null,
          hold ? countdown(hold, 'Hold') : null);
      }
      case 'otp.sent': {
        const dl = future(d['deadline']);
        return el('div', {}, el('b', { text: 'Code sent' }), ` to ${str(d['mobile'])}. Enter it in the card above.`, dl ? countdown(dl, 'Before') : null);
      }
      case 'otp.ok': return el('div', {}, el('b', { text: 'Code accepted' }));
      case 'confirm.ready': {
        const dl = future(d['deadline']);
        const b = d['breakdown'] as { ticket: number; vat: number; service: number; bedding: number; total: number } | null | undefined;
        return el('div', {}, el('b', { text: b ? `Ready to confirm · ${b.total} ৳` : 'Ready to confirm' }),
          el('div', { class: 'seat-chips' }, ...arr(d['seats']).map((s) => el('span', { class: 'seat', text: s }))),
          el('div', { class: 'ev-meta' }, 'for ', arr(d['passengers']).join(', '), b ? ` · ${b.ticket} fare${b.vat ? ` + ${b.vat} VAT` : ''} + ${b.service} service${b.bedding ? ` + ${b.bedding} bedding` : ''}` : str(d['fare']) ? ` · ${str(d['fare'])}` : ''),
          dl ? countdown(dl, 'Decide within') : null);
      }
      case 'payment.link': {
        const url = str(d['url']);
        const dl = future(d['deadline']);
        return el('div', {}, el('b', { text: 'Booking confirmed, pay with bKash' }),
          el('div', { class: 'row-actions' }, el('a', { class: 'btn btn-primary btn-sm', href: url, target: '_blank', rel: 'noopener' }, 'Pay with bKash'), el('button', { class: 'btn btn-sm', type: 'button', onclick: () => void navigator.clipboard.writeText(url).then(() => toast('Payment link copied.')) }, 'Copy payment link'), dl ? countdown(dl, 'Pay within', 3 * 60_000) : null));
      }
      case 'ticket': {
        const file = str(d['file']);
        return el('div', { class: 'ticket' },
          el('div', { class: 'ticket-head' }, el('span', { class: 'ticket-label', text: 'PNR' }), el('span', { class: 'ticket-pnr', text: str(d['pnr']) })),
          el('div', { class: 'ev-meta' }, str(d['train']), ' · ', `${str(d['from'])} → ${str(d['to'])}`, ' · ', str(d['journeyDate'])),
          el('div', { class: 'seat-chips' }, ...arr(d['seats']).map((s) => el('span', { class: 'seat', text: s }))),
          file ? el('a', { class: 'btn btn-primary btn-sm', href: withToken(`/tickets/${file}`), target: '_blank', rel: 'noopener' }, 'Open ticket PDF') : null);
      }
      case 'job.failed': return el('div', {}, el('b', { text: 'Booking failed' }), el('div', { class: 'ev-meta', text: str(d['reason']) }));
      case 'job.cancelled': return el('div', {}, el('b', { text: 'Booking cancelled' }), el('span', { class: 'muted', text: ' · held seats expire within 5 minutes' }));
      case 'login.ok': return el('div', {}, el('b', { text: 'Logged in' }), el('span', { class: 'muted', text: ` as ${str(d['mobile'])}` }));
      default: return null;
    }
  }
}
