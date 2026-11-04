// Plan column: flight-style search, result rows, and the plan summary that
// schedules one job per chosen account.
import type { AccountView, JobView, Passenger, SearchResult, TrainSummary, UiState } from '../shared/protocol.js';
import { openAddAccount } from './add-account.js';
import { api } from './api.js';
import { countdown, el, toast } from './components.js';
import { fmtDhaka, isoAddDays, isoToJourney, saleOpenFromIso, todayIsoDhaka } from './format.js';
import { PickFields, pickSummary } from './pick-options.js';
import { StationPicker } from './station-picker.js';

const CLASSES = ['SHOVAN', 'S_CHAIR', 'SNIGDHA', 'F_SEAT', 'F_CHAIR', 'AC_S', 'F_BERTH', 'AC_B', 'AC_CHAIR'];

interface Draft {
  from: string; to: string; iso: string; adults: number; children: number;
  classes: string[]; train: string | null; autoGo: boolean; watch: boolean; names: string[]; accounts: Set<string>;
}

/** Centre the chosen day inside its strip. Scrolls only the strip: scrollIntoView would also move the page past the status cards. */
export function centerChosenDay(root: HTMLElement): void {
  const day = root.querySelector('.day.is-on');
  const strip = day?.parentElement;
  if (!day || !strip) return;
  const d = day.getBoundingClientRect(), s = strip.getBoundingClientRect();
  strip.scrollLeft += d.left + d.width / 2 - (s.left + s.width / 2);
}

export class PlanColumn {
  private draft: Draft = { from: '', to: '', iso: todayIsoDhaka(10), adults: 1, children: 0, classes: [], train: null, autoGo: false, watch: false, names: [], accounts: new Set() };
  private trains: TrainSummary[] = [];
  private searched: { date: string; probe: boolean } | null = null;
  private loading = false;
  private state: UiState | null = null;
  private readonly results = el('div', { class: 'results' });
  private readonly plan = el('div', { class: 'plan' });
  private readonly planHead = el('div', { class: 'plan-head' });
  private readonly planSummary = el('div', { class: 'plan-summary' });
  private readonly passengerList = el('div', { class: 'passenger-list' });
  private readonly accountPicks = el('div', { class: 'accounts-pick' });
  private readonly accountLabel = el('span');
  private readonly planActions = el('div', { class: 'plan-actions' });
  private readonly status = el('div', { class: 'plan-status' });
  private readonly fromPicker = new StationPicker('station-from', 'Dhaka', (v) => { this.draft.from = v; this.renderPlan(); });
  private readonly toPicker = new StationPicker('station-to', 'Rajshahi', (v) => { this.draft.to = v; this.renderPlan(); });
  private readonly picks = new PickFields(() => this.renderPlan());
  private readonly form: HTMLElement;

  constructor(private readonly root: HTMLElement, private readonly onScheduled: () => void) {
    this.form = this.buildForm();
    const autogo = el('input', { type: 'checkbox', checked: this.draft.autoGo, onchange: (e) => { this.draft.autoGo = (e.target as HTMLInputElement).checked; } });
    const watch = el('input', { type: 'checkbox', checked: this.draft.watch, onchange: (e) => { this.draft.watch = (e.target as HTMLInputElement).checked; this.renderPlan(); } });
    this.plan.append(this.planHead,
      el('div', { class: 'plan-body' },
        this.planSummary,
        el('div', { class: 'field' }, el('span', { text: 'Passengers' }), this.passengerList),
        el('div', { class: 'field' }, this.accountLabel, this.accountPicks),
        this.picks.root,
        el('div', { class: 'plan-options' },
          el('label', { class: 'switch' }, watch, el('span', { class: 'switch-text' }, 'Watch a sold-out train', el('small', { text: 'Checks every 30 seconds until a seat frees up, then books.' }))),
          el('label', { class: 'switch' }, autogo, el('span', { class: 'switch-text' }, 'Confirm automatically after the OTP', el('small', { text: 'Skips the final check. An unpaid booking still locks the account for 15 minutes.' })))),
        this.planActions,
      ));
    root.append(
      this.status,
      el('div', { class: 'section-title' }, el('h2', { text: 'Plan a trip' })),
      this.form, this.results, this.plan,
    );
    this.renderPlan();
    this.applyUrl();
  }

  setState(s: UiState): void {
    this.state = s;
    if (this.draft.accounts.size === 0) for (const a of s.accounts) this.draft.accounts.add(a.id);
    const first = s.accounts[0];
    if (first?.displayName && this.draft.names.every((n) => !n)) this.draft.names = [first.displayName];
    if (this.pendingAuto && this.searchAccount()) { this.pendingAuto = false; void this.search(); }
    this.renderPlan();
  }
  private pendingAuto = false;

  setStations(names: string[]): void {
    this.fromPicker.setStations(names);
    this.toPicker.setStations(names);
  }

  /** Live per-account status, the same blocks the Bookings tab shows. */
  setStatus(cards: HTMLElement[]): void {
    this.status.replaceChildren(...cards);
  }

  /** Prefill from URL: ?from=Dhaka&to=Rajshahi&date=2026-10-18&class=SNIGDHA,S_CHAIR&seats=2 */
  private applyUrl(): void {
    const q = new URLSearchParams(location.search);
    const from = q.get('from'), to = q.get('to');
    if (!from || !to) return;
    this.draft.from = from; this.draft.to = to;
    this.fromPicker.value = from;
    this.toPicker.value = to;
    const date = q.get('date');
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) { this.draft.iso = date; this.drawDays(); }
    const cls = (q.get('class') ?? '').split(',').map((c) => c.trim().toUpperCase()).filter((c) => CLASSES.includes(c));
    if (cls.length) { this.draft.classes = cls; this.syncChips(); }
    const seats = Number(q.get('seats'));
    if (seats >= 1 && seats <= 4) { this.draft.adults = seats; this.form.querySelector('output')!.value = String(seats); }
    this.pendingAuto = true;
  }

  private syncChips(): void {
    const d = this.draft;
    this.form.querySelectorAll<HTMLElement>('.chip').forEach((chip) => {
      const name = chip.lastChild?.textContent ?? '';
      const i = d.classes.indexOf(name);
      chip.classList.toggle('is-on', i >= 0);
      const n = chip.querySelector('.n');
      if (i >= 0) { if (n) n.textContent = String(i + 1); else chip.prepend(el('span', { class: 'n', text: String(i + 1) })); } else n?.remove();
    });
  }

  private buildForm(): HTMLElement {
    const from = this.fromPicker, to = this.toPicker;
    const days = el('div', { class: 'days', role: 'radiogroup', 'aria-label': 'Journey date' });
    this.daysEl = days;
    this.drawDays();
    const swap = el('button', { class: 'btn btn-icon', type: 'button', title: 'Swap stations', 'aria-label': 'Swap stations', onclick: () => { [from.value, to.value] = [to.value, from.value]; this.draft.from = from.value; this.draft.to = to.value; this.renderPlan(); } }, '⇄');
    const stepper = (key: 'adults' | 'children', min: number) => {
      const out = el('output', { text: String(this.draft[key]) });
      const dec = el('button', { type: 'button', 'aria-label': `fewer ${key}`, onclick: () => { if (this.draft[key] > min && this.total() > 1) { this.draft[key]--; out.value = String(this.draft[key]); this.renderPlan(); } } }, '−');
      const inc = el('button', { type: 'button', 'aria-label': `more ${key}`, onclick: () => { if (this.total() < 4) { this.draft[key]++; out.value = String(this.draft[key]); this.renderPlan(); } } }, '+');
      return el('div', { class: 'stepper' }, dec, out, inc);
    };
    const chips = el('div', { class: 'chips' });
    const drawChips = () => {
      chips.innerHTML = '';
      for (const c of CLASSES) {
        const i = this.draft.classes.indexOf(c);
        chips.append(el('button', { type: 'button', class: `chip ${i >= 0 ? 'is-on' : ''}`, onclick: () => { if (i >= 0) this.draft.classes.splice(i, 1); else this.draft.classes.push(c); drawChips(); this.renderResults(); this.renderPlan(); } },
          i >= 0 ? el('span', { class: 'n', text: String(i + 1) }) : null, c));
      }
    };
    drawChips();
    const search = el('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, 'Search trains');
    const note = el('span', { class: 'note' });
    const form = el('form', { class: 'search-card', onsubmit: (e) => { e.preventDefault(); void this.search(); } },
      el('div', { class: 'route-row' },
        el('div', { class: 'field' }, el('label', { for: from.input.id, text: 'From' }), from.root), swap,
        el('div', { class: 'field' }, el('label', { for: to.input.id, text: 'To' }), to.root)),
      el('div', { class: 'meta-row' },
        el('div', { class: 'field field-days' }, el('span', { text: 'Journey date' }), days),
        el('div', { class: 'field' }, el('span', { text: 'Adults' }), stepper('adults', 1)),
        el('div', { class: 'field' }, el('span', { text: 'Children (3 to 12)' }), stepper('children', 0)),
      ),
      el('div', { class: 'pref-row' }, el('span', { class: 'field-label', text: 'Classes, in order of preference' }), chips),
      el('div', { class: 'search-actions' }, search, note),
    );
    this.noteEl = note;
    return form;
  }
  private noteEl: HTMLElement | null = null;
  private daysEl: HTMLElement | null = null;

  /** Day strip: today through today+11 selectable, two more shown disabled like the railway site. */
  private drawDays(): void {
    const box = this.daysEl;
    if (!box) return;
    box.innerHTML = '';
    const now = Date.now();
    for (let i = 0; i < 14; i++) {
      const iso = todayIsoDhaka(i);
      const open = saleOpenFromIso(iso) ?? 0;
      const allowed = i <= 11;
      const d = new Date(iso + 'T00:00:00Z');
      const dayOf = (t: number) => Math.floor((t + 6 * 3600_000) / 86400_000);
      const inDays = dayOf(open) - dayOf(now);
      const status = !allowed ? 'not yet' : open <= now ? 'on sale' : inDays === 0 ? 'opens today 8 AM' : inDays === 1 ? 'opens tomorrow 8 AM' : `opens ${fmtDhaka(open, false).split(',')[0]}`;
      const btn = el('button', { type: 'button', role: 'radio', 'aria-checked': String(this.draft.iso === iso), class: `day ${this.draft.iso === iso ? 'is-on' : ''} ${!allowed ? 'is-off' : open <= now ? 'is-open' : 'is-soon'}`, disabled: !allowed,
        onclick: () => { this.draft.iso = iso; this.drawDays(); this.renderPlan(); } },
        el('span', { class: 'wd', text: d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) }),
        el('span', { class: 'dn', text: String(d.getUTCDate()) }),
        el('span', { class: 'mo', text: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) }),
        el('span', { class: 'st', text: status }));
      box.append(btn);
    }
    requestAnimationFrame(() => centerChosenDay(box));
  }

  private total(): number { return this.draft.adults + this.draft.children; }

  private searchAccount(): AccountView | undefined {
    return this.state?.accounts.find((a) => a.connected) ?? this.state?.accounts[0];
  }

  private async search(): Promise<void> {
    const d = this.draft;
    const journey = isoToJourney(d.iso);
    if (!d.from || !d.to || !journey) { toast('Enter from, to and a date.'); return; }
    const acc = this.searchAccount();
    if (!acc) { toast('Add an account first; the bot searches through its browser.'); return; }
    const open = saleOpenFromIso(d.iso) ?? 0;
    const probe = open > Date.now();
    // The API lists no trains before a date opens; a week earlier is the same weekday, so the same trains run.
    const date = probe ? (isoToJourney(isoAddDays(d.iso, -7)) ?? journey) : journey;
    this.loading = true;
    this.searched = { date, probe };
    this.renderResults();
    try {
      const r = await api<SearchResult>('/api/search', { method: 'POST', body: JSON.stringify({ accountId: acc.id, from: d.from, to: d.to, date, cls: d.classes[0] ?? 'S_CHAIR' }) });
      if (!r.ok) { toast(`Search failed: ${r.error ?? r.status}`); this.trains = []; }
      else this.trains = r.trains;
    } catch (e) { toast((e as Error).message); this.trains = []; }
    this.loading = false;
    this.renderResults();
    this.renderPlan();
  }

  private renderResults(): void {
    const box = this.results;
    box.innerHTML = '';
    if (!this.searched) return;
    const d = this.draft;
    const head = el('div', { class: 'results-head' },
      el('h3', { text: `${d.from} → ${d.to}` }),
      el('span', { class: 'muted', text: this.searched.probe ? `Not on sale yet. Trains and fares from ${this.searched.date}, the same weekday a week earlier.` : `Seats online right now for ${this.searched.date}.` }),
    );
    box.append(head);
    if (this.loading) { for (let i = 0; i < 4; i++) box.append(el('div', { class: 'skeleton' })); return; }
    if (!this.trains.length) { box.append(el('div', { class: 'empty', text: 'No trains listed for this route and date. Check the station spelling (as on the railway site).' })); return; }
    for (const t of this.trains) {
      const classes = el('div', { class: 'classes' });
      for (const s of t.seatTypes) {
        const on = d.train === t.tripNumber && d.classes[0] === s.type;
        const none = s.online === 0 && !this.searched.probe;
        classes.append(el('button', { type: 'button', class: `fare ${on ? 'is-on' : ''} ${d.classes.includes(s.type) ? 'is-pref' : ''} ${none ? 'none' : ''}`, onclick: () => this.pick(t, s.type) },
          el('span', { class: 'cls', text: s.type }), el('span', { class: 'price', text: `৳${s.fare + s.vat}` }),
          this.searched?.probe ? null : el('span', { class: 'seats', text: s.online > 0 ? `${s.online} seats` : 'sold out' })));
      }
      box.append(el('div', { class: `result ${d.train === t.tripNumber ? 'is-selected' : ''}` },
        el('div', {}, el('div', { class: 'train', text: t.tripNumber }), el('div', { class: 'times' }, el('b', { text: t.departure }), '→', el('b', { text: t.arrival }))),
        classes));
    }
  }

  private pick(t: TrainSummary, cls: string): void {
    const d = this.draft;
    if (d.train === t.tripNumber && d.classes[0] === cls) { d.train = null; }
    else {
      d.train = t.tripNumber;
      d.classes = [cls, ...d.classes.filter((c) => c !== cls)];
      this.syncChips();
    }
    this.renderResults();
    this.renderPlan();
  }

  private renderPlan(): void {
    const d = this.draft;
    const journey = isoToJourney(d.iso);
    const open = saleOpenFromIso(d.iso);
    const ready = !!(d.from && d.to && journey && d.classes.length);
    const isOpen = open !== null && open <= Date.now();
    const total = this.total();
    while (d.names.length < total) d.names.push('');
    const accounts = this.state?.accounts ?? [];

    // Keep existing inputs attached so live updates preserve focus and selection.
    while (this.passengerList.children.length > total) this.passengerList.lastElementChild?.remove();
    for (let i = 0; i < total; i++) {
      const type: Passenger['type'] = i >= d.adults ? 'child' : 'adult';
      let row = this.passengerList.children[i];
      if (!row) {
        row = el('div', { class: 'passenger' },
          el('input', { class: 'input', maxlength: '25', oninput: (e) => { d.names[i] = (e.target as HTMLInputElement).value; } }),
          el('span'));
        this.passengerList.append(row);
      }
      const input = row.querySelector('input')!;
      input.placeholder = `${type === 'child' ? 'Child' : 'Adult'} ${i + 1}, name as on NID`;
      if (input.value !== d.names[i]) input.value = d.names[i] ?? '';
      row.querySelector('span')!.textContent = type === 'child' ? 'Child' : 'Adult';
    }
    const picks = el('div', { class: 'accounts-pick' });
    for (const a of accounts) {
      const on = d.accounts.has(a.id);
      picks.append(el('button', { type: 'button', class: `chip ${on ? 'is-on' : ''}`, onclick: () => { if (on) d.accounts.delete(a.id); else d.accounts.add(a.id); this.renderPlan(); } }, a.label, el('span', { class: 'muted', text: a.loggedIn ? '' : ' (logged out)' })));
    }
    picks.append(el('button', { type: 'button', class: 'chip chip-add', onclick: openAddAccount }, '+ Add account'));
    const cta = el('button', { class: 'btn btn-primary btn-lg', type: 'button', disabled: !ready || d.accounts.size === 0, onclick: () => void this.schedule() }, d.watch ? 'Start watching' : isOpen ? 'Book now' : 'Schedule for opening');

    this.planHead.replaceChildren(el('h3', { text: 'Your plan' }), ...(open ? [isOpen ? el('span', { class: 'pill ok', text: 'Sale open now' }) : countdown(open, 'Opens in', 10 * 60_000)] : []));
    this.planSummary.replaceChildren(
      el('div', {}, el('span', { text: 'Route' }), el('b', { text: d.from && d.to ? `${d.from} → ${d.to}` : 'Pick stations' })),
      el('div', {}, el('span', { text: 'Journey' }), el('b', { text: journey ?? '' })),
      el('div', {}, el('span', { text: 'Sale opens' }), el('b', { text: open ? `${fmtDhaka(open, false)} BST` : '' })),
      el('div', {}, el('span', { text: 'Seats' }), el('b', { text: `${total} (${d.adults} adult${d.children ? `, ${d.children} child` : ''})` })),
      el('div', {}, el('span', { text: 'Classes in order' }), el('b', { text: d.classes.join(' › ') || 'Pick at least one' })),
      el('div', {}, el('span', { text: 'Train' }), el('b', { text: d.train ?? 'First train with seats' })),
      el('div', {}, el('span', { text: 'Bogi and seats' }), el('b', { text: pickSummary(this.picks.value) })),
    );
    this.accountLabel.textContent = `Book with · each account books ${total} seat${total > 1 ? 's' : ''}`;
    this.accountPicks.replaceChildren(...picks.childNodes);
    const note = d.watch ? 'Starts now. You get an OTP request when a seat is held.'
      : isOpen ? 'Runs now on each selected account.' : 'Logs in fresh 5 minutes before 8:00 AM BST and starts polling 3 seconds before.';
    this.planActions.replaceChildren(cta, el('span', { class: 'note', text: note }));
  }

  private async schedule(): Promise<void> {
    const d = this.draft;
    const journey = isoToJourney(d.iso);
    if (!journey) return;
    const total = this.total();
    const passengers: Passenger[] = [];
    for (let i = 0; i < total; i++) passengers.push({ name: (d.names[i] ?? '').trim(), type: i >= d.adults ? 'child' : 'adult' });
    if (passengers.some((p) => !p.name)) { toast('Every passenger needs a name.'); return; }
    const picks = this.picks.value;
    if (picks.coachPick === 'mine' && !picks.myCoaches.length) { toast('Type at least one bogi name, or choose another bogi option.'); return; }
    const open = saleOpenFromIso(d.iso) ?? 0;
    const body = { ...picks, from: d.from, to: d.to, date: journey, classes: d.classes, seats: total, train: d.train, passengers, autoGo: d.autoGo, now: open <= Date.now(), watch: d.watch };
    let ok = 0;
    for (const id of d.accounts) {
      try { await api<{ job: JobView }>('/api/book', { method: 'POST', body: JSON.stringify({ accountId: id, ...body }) }); ok++; }
      catch (e) { toast(`${id}: ${(e as Error).message}`); }
    }
    if (ok) { toast(d.watch ? (ok === 1 ? 'Watching started.' : `Watching on ${ok} accounts.`) : ok === 1 ? 'Booking scheduled.' : `Scheduled on ${ok} accounts.`); this.onScheduled(); }
  }
}
