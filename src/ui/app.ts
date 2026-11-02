// Web UI entry: auth, live state over WebSocket, Plan and Bookings as tabs
// (one screen at a time on every size), next-opening countdown.
import type { UiPush, UiState } from '../shared/protocol.js';
import { alertFor, initAlerts } from './alerts.js';
import { api, setToken, token } from './api.js';
import { BookingsColumn, stageOf } from './bookings.js';
import { el, fmtRemaining } from './components.js';
import { PlanColumn } from './search.js';

let state: UiState | null = null;
const planRoot = document.getElementById('plan') as HTMLElement;
const bookingsRoot = document.getElementById('bookings') as HTMLElement;
let plan: PlanColumn;
let bookings: BookingsColumn;

function askPassword(): void {
  const dlg = document.getElementById('pw') as HTMLDialogElement;
  if (dlg.open) return;
  dlg.showModal();
  dlg.onclose = () => { setToken((document.getElementById('pwInput') as HTMLInputElement).value); location.reload(); };
}

function showTab(name: 'plan' | 'bookings'): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset['tab'] === name));
  planRoot.classList.toggle('is-active', name === 'plan');
  bookingsRoot.classList.toggle('is-active', name === 'bookings');
  // The day strip is drawn while hidden, so centre the chosen day once Plan is visible.
  if (name === 'plan') planRoot.querySelector('.day.is-on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

async function loadStations(): Promise<void> {
  const acc = state?.accounts.find((a) => a.connected);
  if (!acc || document.getElementById('stations')) return;
  try {
    const list = await api<{ name: string }[]>(`/api/stations?account=${encodeURIComponent(acc.id)}`);
    if (!list.length) return;
    const dl = el('datalist', { id: 'stations' });
    for (const s of list) dl.append(el('option', { value: s.name }));
    document.body.append(dl);
  } catch { /* retry on next state push */ }
}

function nextOpening(): number {
  // 8:00 AM Bangladesh time (UTC+6) today or tomorrow.
  const now = Date.now();
  const dayStartUtc = Math.floor((now + 6 * 3600_000) / 86400_000) * 86400_000 - 6 * 3600_000;
  const today8 = dayStartUtc + 8 * 3600_000;
  return today8 > now ? today8 : today8 + 86400_000;
}

function tickClock(): void {
  const n = document.getElementById('next-open');
  if (n) n.innerHTML = `Next sale opens in <b>${fmtRemaining(nextOpening() - Date.now())}</b>`;
}

function applyState(s: UiState): void {
  state = s;
  plan.setState(s);
  bookings.setState(s);
  const dot = document.querySelector('.tab-dot') as HTMLElement | null;
  if (dot) {
    // Pulsing violet while a booking runs; red when one needs you.
    dot.hidden = !bookings.hasActive();
    dot.classList.toggle('needs', s.accounts.some((a) => stageOf(a).attention));
  }
  void loadStations();
}

function connectWs(): void {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
  const conn = document.getElementById('conn') as HTMLElement;
  ws.onopen = () => { conn.textContent = 'live'; conn.className = 'pill ok'; };
  ws.onclose = () => { conn.textContent = 'reconnecting'; conn.className = 'pill warn'; setTimeout(connectWs, 2000); };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data)) as UiPush;
    if (msg.type === 'state') applyState(msg.state);
    else if (msg.type === 'chat') {
      bookings.appendEvent(msg.message);
      alertFor(msg.message, state?.accounts.find((a) => a.id === msg.message.accountId)?.label ?? msg.message.accountId, (id) => { showTab('bookings'); bookings.focusAccount(id); });
    }
  };
}

async function boot(): Promise<void> {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => { t.onclick = () => showTab(t.dataset['tab'] as 'plan' | 'bookings'); });
  const auth = (await (await fetch('/api/auth')).json()) as { needsPassword: boolean };
  if (auth.needsPassword && !token) { askPassword(); return; }
  bookings = new BookingsColumn(bookingsRoot);
  plan = new PlanColumn(planRoot, () => showTab('bookings'));
  try { applyState(await api<UiState>('/api/state')); } catch (e) { if ((e as { status?: number }).status === 401) askPassword(); return; }
  showTab(bookings.hasActive() ? 'bookings' : 'plan');
  initAlerts();
  connectWs();
  tickClock();
  setInterval(tickClock, 1000);
}

void boot();
