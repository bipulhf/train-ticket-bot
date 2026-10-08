// Main-world entry: installs the API tap and dispatches page actions sent by
// the bridge (which relays them from the coordinator).
import { PAGE_TAG } from '../shared/protocol.js';
import type {
  BookNowArgs, EnterOtpArgs, FillPassengersArgs, LoginArgs, OpenSearchArgs, ProceedArgs, ReserveArgs, SearchArgs, TripDetailsArgs,
} from '../shared/protocol.js';
import * as act from './page-actions.js';
import { installTap, postToBridge } from './page-tap.js';

installTap();

interface Envelope { [PAGE_TAG]?: true; dir?: string; id?: string; action?: string; args?: unknown }

const actions: Record<string, (args: never) => unknown | Promise<unknown>> = {
  state: () => act.pageState(),
  login: (a: LoginArgs) => act.login(a),
  logout: () => act.logout(),
  search: (a: SearchArgs) => act.search(a),
  openSearch: (a: OpenSearchArgs) => act.openSearch(a),
  bookNow: (a: BookNowArgs) => act.bookNow(a),
  reserveSeats: (a: ReserveArgs) => act.reserveSeats(a),
  continuePurchase: () => act.continuePurchase(),
  resendOtp: () => act.resendOtp(),
  enterOtp: (a: EnterOtpArgs) => act.enterOtp(a),
  fillPassengers: (a: FillPassengersArgs) => act.fillPassengers(a),
  fareText: () => act.fareText(),
  fareDetails: () => act.fareDetails(),
  proceedToPayment: (a: ProceedArgs) => act.proceedToPayment(a),
  purchaseHistory: () => act.purchaseHistory(),
  tripDetails: (a: TripDetailsArgs) => act.tripDetails(a),
  lastLayout: () => act.lastLayoutFromTap(),
  checkSession: () => act.checkSession(),
  stations: () => act.stations(),
  devEval: (a: { code: string }) => act.devEval(a),
};

window.addEventListener('message', (ev: MessageEvent<Envelope>) => {
  const d = ev.data;
  if (!d || !d[PAGE_TAG] || d.dir !== 'ext->page' || !d.id || !d.action) return;
  const id = d.id;
  const fn = actions[d.action];
  if (!fn) { postToBridge({ type: 'result', id, ok: false, error: 'unknown page action ' + d.action }); return; }
  Promise.resolve()
    .then(() => fn(d.args as never))
    .then((result) => postToBridge({ type: 'result', id, ok: true, result }))
    .catch((e: unknown) => postToBridge({ type: 'result', id, ok: false, error: String((e as Error)?.stack ?? e) }));
});

postToBridge({ type: 'event', name: 'pageReady', data: { href: location.href } });
