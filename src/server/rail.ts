// Typed client for one account's browser: wraps hub calls into the booking
// primitives the job engine needs.
import type {
  BookNowResult, CoachLayout, FareBreakdown, LoginResult, OpenSearchResult, OrderDetails, OrderSummary, PageState, Passenger,
  ProceedResult, ReserveResult, SeatCandidate, SearchResult, SimpleResult,
} from '../shared/protocol.js';
import { sleep } from './clock.js';
import type { Hub } from './hub.js';

export const SITE = 'https://eticket.railway.gov.bd';

export class RailClient {
  constructor(private readonly hub: Hub, readonly accountId: string) {}

  private page<T>(action: string, args?: unknown, timeoutMs = 30000): Promise<T> {
    return this.hub.call<T>(this.accountId, { target: 'page', action, args, timeoutMs });
  }

  state(): Promise<PageState> { return this.page<PageState>('state', undefined, 8000); }

  async navigate(url: string): Promise<void> {
    await this.hub.call(this.accountId, { target: 'bg', action: 'navigate', args: { url }, timeoutMs: 10000 });
  }

  async screenshot(): Promise<string> {
    return this.hub.call<string>(this.accountId, { target: 'bg', action: 'screenshot', timeoutMs: 10000 });
  }

  /** Wait until the content script answers and the page kind matches. */
  async waitForPage(kind: PageState['pageKind'] | null, timeoutMs: number): Promise<PageState> {
    const end = Date.now() + timeoutMs;
    let last: Error | null = null;
    while (Date.now() < end) {
      try {
        const st = await this.state();
        if (!kind || st.pageKind === kind) return st;
      } catch (e) { last = e as Error; }
      await sleep(400);
    }
    throw last ?? new Error(`page "${kind}" did not appear in time`);
  }

  async login(mobile: string, password: string): Promise<LoginResult> {
    const st = await this.waitForPage(null, 20000);
    if (st.pageKind !== 'login') {
      await this.navigate(`${SITE}/login`);
      await this.waitForPage('login', 20000);
    }
    return this.page<LoginResult>('login', { mobile, password }, 70000);
  }

  /** Clear the session and reload the login page so the next login starts clean. */
  async logout(): Promise<void> {
    await this.page<SimpleResult>('logout', undefined, 8000);
    await this.navigate(`${SITE}/login`);
    await sleep(1500);
    await this.waitForPage('login', 20000);
  }

  search(from: string, to: string, date: string, cls: string): Promise<SearchResult> {
    return this.page<SearchResult>('search', { from, to, date, cls }, 15000);
  }

  async openSearch(from: string, to: string, date: string, cls: string, mode: 'inapp' | 'full'): Promise<PageState> {
    const r = await this.page<OpenSearchResult>('openSearch', { from, to, date, cls, mode }, 15000);
    if (r.reloading) await sleep(1500);
    const st = await this.waitForPage('search', 25000);
    if (r.reloading || !r.rendered) {
      const end = Date.now() + 15000;
      let cur = st;
      while (Date.now() < end && cur.bookNowEnabled === 0) { await sleep(400); cur = await this.state(); }
      return cur;
    }
    return st;
  }

  bookNow(tripNumber: string, cls: string): Promise<BookNowResult> {
    return this.page<BookNowResult>('bookNow', { tripNumber, cls }, 30000);
  }

  reserveSeats(candidates: SeatCandidate[], want: number): Promise<ReserveResult> {
    return this.page<ReserveResult>('reserveSeats', { candidates, want }, 90000);
  }

  stations(): Promise<{ name: string; fromEnabled: boolean }[]> { return this.page('stations', undefined, 8000); }

  checkSession(): Promise<{ ok: boolean; status: number }> { return this.page('checkSession', undefined, 10000); }

  lastLayout(): Promise<CoachLayout[] | null> { return this.page<CoachLayout[] | null>('lastLayout', undefined, 8000); }

  continuePurchase(): Promise<SimpleResult> { return this.page<SimpleResult>('continuePurchase', undefined, 30000); }
  resendOtp(): Promise<SimpleResult> { return this.page<SimpleResult>('resendOtp', undefined, 15000); }
  enterOtp(code: string): Promise<SimpleResult> { return this.page<SimpleResult>('enterOtp', { code }, 30000); }
  fillPassengers(passengers: Passenger[]): Promise<SimpleResult> { return this.page<SimpleResult>('fillPassengers', { passengers }, 15000); }
  fareText(): Promise<string> { return this.page<string>('fareText', undefined, 8000); }
  fareDetails(): Promise<FareBreakdown | null> { return this.page<FareBreakdown | null>('fareDetails', undefined, 8000); }
  proceedToPayment(): Promise<ProceedResult> { return this.page<ProceedResult>('proceedToPayment', { method: 'bkash' }, 30000); }

  purchaseHistory(): Promise<{ ok: boolean; orders: OrderSummary[]; error?: string }> {
    return this.page('purchaseHistory', undefined, 15000);
  }

  tripDetails(orderId: number): Promise<{ ok: boolean; order?: OrderDetails; error?: string }> {
    return this.page('tripDetails', { orderId }, 15000);
  }

  /** Make sure an eticket tab exists and answers; navigates home if needed. */
  async ensureSite(): Promise<PageState> {
    try { return await this.state(); } catch {
      await this.navigate(`${SITE}/`);
      return this.waitForPage(null, 25000);
    }
  }
}
