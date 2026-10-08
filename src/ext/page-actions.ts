// Main-world booking actions. Each drives the real Angular UI (so Turnstile
// tokens and the X-Action-Token chain are handled by the site's own code) and
// confirms outcomes through the API tap.
import type {
  BookNowArgs, BookNowResult, CoachLayout, EnterOtpArgs, FillPassengersArgs, LoginArgs, LoginResult,
  OpenSearchArgs, OpenSearchResult, OrderDetails, OrderSummary, PageState, ProceedArgs, ProceedResult,
  ReserveArgs, ReserveResult, SearchArgs, SearchResult, SimpleResult, TrainSummary, TripDetailsArgs,
} from '../shared/protocol.js';
import {
  apiGet, bodyText, buttons, closeSwal, coachSelect, decodeJwtExp, findBookNow, findTrainCard,
  setInputValue, setSelectByText, setSelectByValue, sleep, swalText, waitFor,
} from './page-dom.js';
import { lastApi, waitForApi } from './page-tap.js';

type Json = Record<string, unknown>;

function apiError(body: string | null): string {
  try {
    const j = JSON.parse(body ?? '') as { error?: { messages?: unknown }; message?: string };
    const m = j.error?.messages;
    if (Array.isArray(m)) return m.map(String).join('; ');
    if (m && typeof m === 'object') return JSON.stringify(m);
    if (j.message) return j.message;
  } catch { /* ignore */ }
  return body ? body.slice(0, 200) : 'unknown error';
}

export function pageState(): PageState {
  const path = location.pathname;
  const pageKind: PageState['pageKind'] = path.startsWith('/login') ? 'login'
    : path.startsWith('/booking/train/search') ? 'search'
    : path.startsWith('/booking/train/trip-info') ? 'tripinfo'
    : path === '/' ? 'home' : 'other';
  const token = localStorage.getItem('token');
  let displayName: string | null = null;
  try { displayName = (JSON.parse(localStorage.getItem('user') ?? 'null') as { display_name?: string } | null)?.display_name ?? null; } catch { /* ignore */ }
  const ts = document.querySelector<HTMLInputElement>('input[name=cf-turnstile-response]');
  const bookNowEnabled = buttons(/book now/i).filter((b) => !b.disabled).length;
  return {
    href: location.href, pageKind, loggedIn: !!token, tokenExp: decodeJwtExp(token), displayName,
    turnstileReady: !!(ts && ts.value) || bookNowEnabled > 0,
    bookNowEnabled,
    hasOtpInputs: document.querySelectorAll('input[type=number]').length >= 4,
    hasPassengerForm: !!document.querySelector('#pname0'),
    swalText: swalText(),
  };
}

export async function login(args: LoginArgs): Promise<LoginResult> {
  const mobile = await waitFor(() => document.querySelector<HTMLInputElement>('#mobile_number'), 15000);
  const password = document.querySelector<HTMLInputElement>('#password');
  if (!mobile || !password) return { ok: false, error: 'login form not found' };
  document.querySelector<HTMLButtonElement>('.swal2-confirm')?.click();
  setInputValue(mobile, args.mobile);
  setInputValue(password, args.password);
  const ready = await waitFor(() => {
    const ts = document.querySelector<HTMLInputElement>('input[name=cf-turnstile-response]');
    const btn = document.querySelector<HTMLButtonElement>('button.login-form-submit-btn');
    return !!(ts && ts.value) && !!btn && !btn.disabled;
  }, 30000, 250);
  if (!ready) return { ok: false, turnstilePending: true, error: 'Turnstile did not pass automatically; click the checkbox in the browser window' };
  const t0 = Date.now();
  document.querySelector<HTMLButtonElement>('button.login-form-submit-btn')?.click();
  const rec = await waitForApi((r) => r.url.includes('/auth/sign-in') && r.t >= t0 - 50, 20000);
  if (!rec) return { ok: false, error: 'no sign-in response' };
  if (rec.status !== 200) return { ok: false, error: apiError(rec.resBody) };
  const ok = await waitFor(() => !!localStorage.getItem('token'), 5000);
  return ok ? { ok: true } : { ok: false, error: 'token not stored after login' };
}

interface ApiTrain {
  trip_number: string; train_model: string; departure_date_time: string; arrival_date_time: string;
  seat_types: { type: string; trip_id: number; trip_route_id: number; fare: string; vat_amount: number; seat_counts: { online: number; offline: number } }[];
}

export function parseTrains(json: Json | null): TrainSummary[] {
  const data = (json?.['data'] as { trains?: ApiTrain[] } | undefined)?.trains ?? [];
  return data.map((t) => ({
    tripNumber: t.trip_number, trainModel: t.train_model, departure: t.departure_date_time, arrival: t.arrival_date_time,
    seatTypes: (t.seat_types ?? []).map((s) => ({
      type: s.type, tripId: s.trip_id, tripRouteId: s.trip_route_id, fare: Number(s.fare), vat: Number(s.vat_amount ?? 0),
      online: Number(s.seat_counts?.online ?? 0), offline: Number(s.seat_counts?.offline ?? 0),
    })),
  }));
}

export function searchUrl(a: SearchArgs): string {
  const q = new URLSearchParams({ fromcity: a.from, tocity: a.to, doj: a.date, class: a.cls });
  return `/booking/train/search?${q.toString()}`;
}

export async function search(a: SearchArgs): Promise<SearchResult> {
  const q = new URLSearchParams({ from_city: a.from, to_city: a.to, date_of_journey: a.date, seat_class: a.cls });
  const r = await apiGet<Json>(`/bookings/search-trips-v2?${q.toString()}`);
  if (r.status !== 200) return { ok: false, status: r.status, trains: [], error: apiError(r.text) };
  return { ok: true, status: 200, trains: parseTrains(r.json) };
}

export async function openSearch(a: OpenSearchArgs): Promise<OpenSearchResult> {
  const url = searchUrl(a);
  const t0 = Date.now();
  if (a.mode === 'inapp' && location.pathname.startsWith('/booking/train/search')) {
    // Same URL would be ignored by the Angular router; add a changing param.
    history.pushState(null, '', `${url}&r=${t0}`);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    const rec = await waitForApi((r) => r.url.includes('search-trips-v2') && r.url.includes(encodeURIComponent(a.date)) && r.t >= t0, 3000);
    if (rec) {
      const rendered = await waitFor(() => buttons(/book now/i).length > 0 || /No (train|trip)/i.test(bodyText()), 5000);
      return { ok: true, rendered: !!rendered };
    }
  }
  setTimeout(() => { location.href = url; }, 30);
  return { ok: true, reloading: true };
}

interface ApiLayout {
  seatLayout: { floor_name: string; seat_floor: number; seat_fare: string; layout: { ticket_id: number; seat_number: string; seat_availability: number; isHidden: boolean }[][] }[];
  totalSeats: number;
}

export function parseLayout(json: Json | null): { layout: CoachLayout[]; totalSeats: number } {
  const d = json?.['data'] as ApiLayout | undefined;
  const layout = (d?.seatLayout ?? []).map((c) => ({
    floor: c.seat_floor, floorName: c.floor_name, fare: c.seat_fare,
    rows: (c.layout ?? []).map((row) => row.map((s) => ({ ticketId: s.ticket_id, seatNumber: s.seat_number ?? '', available: s.seat_availability === 1, hidden: !!s.isHidden || !s.seat_number }))),
  }));
  return { layout, totalSeats: d?.totalSeats ?? 0 };
}

export async function bookNow(a: BookNowArgs): Promise<BookNowResult> {
  const card = await waitFor(() => findTrainCard(a.tripNumber, a.cls), 8000, 150);
  if (!card) return { ok: false, error: `train card not found: ${a.tripNumber} ${a.cls}` };
  const btn = await waitFor(() => { const b = findBookNow(card, a.cls); return b && !b.disabled ? b : null; }, 8000, 100);
  if (!btn) return { ok: false, error: 'BOOK NOW not enabled (Turnstile token missing or class sold out)' };
  const t0 = Date.now();
  btn.click();
  const rec = await waitForApi((r) => r.url.includes('/bookings/seat-layout') && r.t >= t0 - 50, 12000);
  if (!rec) return { ok: false, error: 'no seat-layout response' };
  if (rec.status !== 200) { closeSwal(); return { ok: false, status: rec.status, error: apiError(rec.resBody) }; }
  let json: Json | null = null;
  try { json = JSON.parse(rec.resBody ?? '') as Json; } catch { /* ignore */ }
  const { layout, totalSeats } = parseLayout(json);
  await waitFor(() => coachSelect(), 4000);
  return { ok: true, layout, totalSeats };
}

export async function reserveSeats(a: ReserveArgs): Promise<ReserveResult> {
  const reserved: ReserveResult['reserved'] = [];
  const failed: ReserveResult['failed'] = [];
  let firstReservedAt: number | null = null;
  for (const cand of a.candidates) {
    if (reserved.length >= a.want) break;
    const sel = coachSelect();
    if (!sel) { failed.push({ seat: cand.seatNumber, error: 'coach selector missing' }); break; }
    if (sel.value !== String(cand.floor)) {
      if (!setSelectByValue(sel, String(cand.floor)) && !setSelectByText(sel, new RegExp('^' + cand.floorName + '\\b'))) {
        failed.push({ seat: cand.seatNumber, error: 'coach not selectable' }); continue;
      }
      await waitFor(() => document.querySelector(`[ticketid="${cand.ticketId}"]`), 3000, 50);
    }
    const btn = document.querySelector<HTMLButtonElement>(`[ticketid="${cand.ticketId}"] button.btn-seat`);
    if (!btn) { failed.push({ seat: cand.seatNumber, error: 'seat button missing' }); continue; }
    if (/seat-selected/.test(btn.className)) { reserved.push(cand); continue; }
    if (!/seat-available/.test(btn.className) || btn.disabled) { failed.push({ seat: cand.seatNumber, error: 'not available' }); continue; }
    const t0 = Date.now();
    btn.click();
    const rec = await waitForApi((r) => r.url.includes('/bookings/reserve-seat') && (r.reqBody ?? '').includes(`"ticket_id":${cand.ticketId}`) && r.t >= t0 - 50, 8000);
    if (!rec) { failed.push({ seat: cand.seatNumber, error: 'no reserve response' }); continue; }
    let ack = false;
    try { ack = rec.status === 200 && (JSON.parse(rec.resBody ?? '') as { data?: { ack?: number } }).data?.ack === 1; } catch { /* ignore */ }
    if (ack) { reserved.push(cand); firstReservedAt ??= Date.now(); }
    else { failed.push({ seat: cand.seatNumber, error: apiError(rec.resBody) }); closeSwal(); }
  }
  return { reserved, failed, firstReservedAt };
}

export async function continuePurchase(): Promise<SimpleResult> {
  const btn = await waitFor(() => buttons(/continue purchase/i).find((b) => !b.disabled), 5000);
  if (!btn) return { ok: false, error: 'CONTINUE PURCHASE not available' };
  const t0 = Date.now();
  btn.click();
  const rec = await waitForApi((r) => r.url.includes('/bookings/passenger-details') && r.t >= t0 - 50, 12000);
  if (!rec) return { ok: false, error: 'no passenger-details response' };
  if (rec.status !== 200) { closeSwal(); return { ok: false, error: apiError(rec.resBody) }; }
  const otp = await waitFor(() => document.querySelectorAll('input[type=number]').length >= 4 || !!document.querySelector('#pname0'), 8000);
  return { ok: !!otp, message: (rec.resBody ?? '').includes('Otp is sent') ? 'otp_sent' : 'continued' };
}

export async function resendOtp(): Promise<SimpleResult> {
  const btn = buttons(/resend otp/i)[0];
  if (!btn || btn.disabled) return { ok: false, error: 'Resend OTP not enabled yet' };
  const t0 = Date.now();
  btn.click();
  const rec = await waitForApi((r) => r.url.includes('resend-otp') && r.t >= t0 - 50, 10000);
  return rec && rec.status === 200 ? { ok: true } : { ok: false, error: rec ? apiError(rec.resBody) : 'no response' };
}

export async function enterOtp(a: EnterOtpArgs): Promise<SimpleResult> {
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type=number]')];
  if (inputs.length < 4) return { ok: false, error: 'OTP inputs not on screen' };
  const digits = a.code.replace(/\D/g, '').slice(0, inputs.length).split('');
  digits.forEach((d, i) => {
    const el = inputs[i];
    if (!el) return;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, d);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: d }));
  });
  await sleep(400);
  const verify = buttons(/^verify/i).find((b) => !b.disabled);
  if (!verify) return { ok: false, error: 'Verify button disabled' };
  const t0 = Date.now();
  verify.click();
  const rec = await waitForApi((r) => r.url.includes('/bookings/verify-otp') && r.t >= t0 - 50, 12000);
  if (!rec) return { ok: false, error: 'no verify-otp response' };
  if (rec.status !== 200) { closeSwal(); return { ok: false, error: apiError(rec.resBody) }; }
  const form = await waitFor(() => document.querySelector('#pname0'), 8000);
  return form ? { ok: true } : { ok: false, error: 'passenger form did not appear' };
}

export async function fillPassengers(a: FillPassengersArgs): Promise<SimpleResult> {
  const first = await waitFor(() => document.querySelector<HTMLInputElement>('#pname0'), 5000);
  if (!first) return { ok: false, error: 'passenger form not on screen' };
  let filled = 0;
  a.passengers.forEach((p, i) => {
    const name = document.querySelector<HTMLInputElement>(`#pname${i}`);
    const type = document.querySelector<HTMLSelectElement>(`#pType${i}`);
    if (!name) return;
    if (type) setSelectByText(type, p.type === 'child' ? /^child/i : /^adult/i);
    setInputValue(name, p.name.slice(0, 25));
    filled++;
  });
  return { ok: filled > 0, message: `filled ${filled}` };
}

export function fareDetails(): { ticket: number; vat: number; service: number; bedding: number; total: number } | null {
  const t = bodyText();
  const grab = (label: string): number => { const m = t.match(new RegExp(label + '\\s*\\n?\\s*(?:৳\\s*)?(\\d+(?:\\.\\d+)?)')); return m ? Number(m[1]) : 0; };
  const total = grab('Total');
  if (!total) return null;
  return { ticket: grab('Ticket Price'), vat: grab('VAT'), service: grab('Service Charge'), bedding: grab('Bedding Charge'), total };
}

export function fareText(): string {
  const f = fareDetails();
  return f ? `total ${f.total} BDT` : '';
}

export async function proceedToPayment(a: ProceedArgs): Promise<ProceedResult> {
  const holder = document.querySelector<HTMLElement>(`.payment-icon-holder.${a.method}`);
  if (!holder) return { ok: false, error: 'payment method tile not found' };
  if (!/selected_box/.test(holder.className)) { holder.click(); await sleep(500); }
  if (!/selected_box/.test(holder.className)) return { ok: false, error: 'could not select payment method' };
  const btn = await waitFor(() => buttons(/proceed to payment/i).find((b) => !b.disabled), 5000);
  if (!btn) return { ok: false, error: 'PROCEED TO PAYMENT disabled' };
  const t0 = Date.now();
  btn.click();
  const rec = await waitForApi((r) => r.url.includes('/bookings/confirm') && !r.url.includes('confirm-payment') && r.t >= t0 - 50, 20000);
  if (!rec) return { ok: false, error: 'no confirm response' };
  if (rec.status !== 200) { closeSwal(); return { ok: false, error: apiError(rec.resBody) }; }
  let redirectUrl: string | undefined;
  try { redirectUrl = (JSON.parse(rec.resBody ?? '') as { data?: { redirectUrl?: string } }).data?.redirectUrl; } catch { /* ignore */ }
  return redirectUrl ? { ok: true, redirectUrl } : { ok: true };
}

interface ApiOrder {
  order_id: number; pnr: string; order_status: number; trip_number: string; journey_date: string; booking_date: string;
  order_value?: string; seats?: { seat_number: string }[]; coaches?: string[]; seat_type?: string; pdf_url?: string;
}

export async function purchaseHistory(): Promise<{ ok: boolean; orders: OrderSummary[]; error?: string }> {
  const r = await apiGet<{ data?: ApiOrder[] }>('/purchase-history');
  if (r.status !== 200) return { ok: false, orders: [], error: apiError(r.text) };
  const orders = (r.json?.data ?? []).map((o) => ({
    orderId: o.order_id, pnr: o.pnr, orderStatus: o.order_status, tripNumber: o.trip_number, journeyDate: o.journey_date, bookingDate: o.booking_date,
  }));
  return { ok: true, orders };
}

export async function tripDetails(a: TripDetailsArgs): Promise<{ ok: boolean; order?: OrderDetails; error?: string }> {
  const r = await apiGet<{ data?: ApiOrder }>(`/trips-v2/${a.orderId}`);
  const o = r.json?.data;
  if (r.status !== 200 || !o) return { ok: false, error: apiError(r.text) };
  return {
    ok: true,
    order: {
      orderId: o.order_id, pnr: o.pnr, orderStatus: o.order_status, tripNumber: o.trip_number, journeyDate: o.journey_date, bookingDate: o.booking_date ?? '',
      orderValue: o.order_value ?? '', seats: (o.seats ?? []).map((s) => s.seat_number), coaches: o.coaches ?? [], seatType: o.seat_type ?? '', pdfUrl: o.pdf_url ?? null,
    },
  };
}

/** Drop the stored session the way the site's own logout does. */
export function logout(): SimpleResult {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  sessionStorage.removeItem('atk');
  return { ok: true };
}

export async function checkSession(): Promise<{ ok: boolean; status: number }> {
  if (!localStorage.getItem('token')) return { ok: false, status: 0 };
  const r = await apiGet<Json>('/auth/profile');
  if (r.status === 401) { localStorage.removeItem('token'); localStorage.removeItem('user'); }
  return { ok: r.status === 200, status: r.status };
}

export function stations(): { name: string; fromEnabled: boolean }[] {
  try {
    const hs = JSON.parse(localStorage.getItem('handshake_data') ?? 'null') as { cities?: { city_name: string; is_enable_for_from?: number }[] } | null;
    return (hs?.cities ?? []).map((c) => ({ name: c.city_name, fromEnabled: c.is_enable_for_from !== 0 })).sort((a, b) => a.name.localeCompare(b.name));
  } catch { return []; }
}

export async function devEval(a: { code: string }): Promise<unknown> {
  const fn = new Function(`return (async () => { ${a.code} })()`) as () => Promise<unknown>;
  return fn();
}

export function lastLayoutFromTap(): CoachLayout[] | null {
  const rec = lastApi((r) => r.url.includes('/bookings/seat-layout') && r.status === 200);
  if (!rec) return null;
  try { return parseLayout(JSON.parse(rec.resBody ?? '') as Json).layout; } catch { return null; }
}
