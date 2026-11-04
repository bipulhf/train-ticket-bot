// Shared message and data types between the extension, the server and the UI.

// ---------- Railway data ----------

export interface SeatTypeSummary {
  type: string;
  tripId: number;
  tripRouteId: number;
  fare: number;
  vat: number;
  online: number;
  offline: number;
}

export interface TrainSummary {
  tripNumber: string;
  trainModel: string;
  departure: string;
  arrival: string;
  seatTypes: SeatTypeSummary[];
}

export interface LayoutCell {
  ticketId: number;
  seatNumber: string;
  available: boolean;
  hidden: boolean;
}

export interface CoachLayout {
  floor: number;
  floorName: string;
  fare: string;
  rows: LayoutCell[][];
}

export interface SeatCandidate {
  floor: number;
  floorName: string;
  seatNumber: string;
  ticketId: number;
}

export type PassengerType = 'adult' | 'child';

export interface Passenger {
  name: string;
  type: PassengerType;
}

export interface OrderSummary {
  orderId: number;
  pnr: string;
  orderStatus: number;
  tripNumber: string;
  journeyDate: string;
  bookingDate: string;
}

export interface OrderDetails extends OrderSummary {
  orderValue: string;
  seats: string[];
  coaches: string[];
  seatType: string;
  pdfUrl: string | null;
}

// ---------- Page action results ----------

export type PageKind = 'login' | 'home' | 'search' | 'tripinfo' | 'other';

export interface PageState {
  href: string;
  pageKind: PageKind;
  loggedIn: boolean;
  tokenExp: number | null;
  displayName: string | null;
  turnstileReady: boolean;
  bookNowEnabled: number;
  hasOtpInputs: boolean;
  hasPassengerForm: boolean;
  swalText: string | null;
}

export interface LoginArgs { mobile: string; password: string }
export interface LoginResult { ok: boolean; error?: string; turnstilePending?: boolean }

export interface SearchArgs { from: string; to: string; date: string; cls: string }
export interface SearchResult { ok: boolean; status: number; trains: TrainSummary[]; error?: string }

export interface OpenSearchArgs extends SearchArgs { mode: 'inapp' | 'full' }
export interface OpenSearchResult { ok: boolean; reloading?: boolean; rendered?: boolean; error?: string }

export interface BookNowArgs { tripNumber: string; cls: string }
export interface BookNowResult { ok: boolean; layout?: CoachLayout[]; totalSeats?: number; error?: string; status?: number }

export interface ReserveArgs { candidates: SeatCandidate[]; want: number }
export interface ReserveResult { reserved: SeatCandidate[]; failed: { seat: string; error: string }[]; firstReservedAt: number | null }

export interface SimpleResult { ok: boolean; error?: string; message?: string }

export interface EnterOtpArgs { code: string }
export interface FillPassengersArgs { passengers: Passenger[] }
export interface ProceedArgs { method: 'bkash' }
export interface ProceedResult { ok: boolean; redirectUrl?: string; error?: string }
export interface TripDetailsArgs { orderId: number }

// ---------- Hub <-> extension ----------

export type CommandTarget = 'page' | 'bridge' | 'bg';

export interface HubCommand {
  type: 'cmd';
  id: string;
  target: CommandTarget;
  action: string;
  args?: unknown;
  /** chrome.tabs.query url pattern; default eticket site */
  match?: string;
  /** regex against frame location.href; default top frame only */
  frame?: string;
}
export interface HubPing { type: 'ping' }
export type HubToExt = HubCommand | HubPing;

export interface ExtHello { type: 'hello'; accountId: string; version: string }
export interface ExtResult { type: 'result'; id: string; ok: boolean; result?: unknown; error?: string }
export interface ApiRecord {
  t: number;
  method: string;
  url: string;
  status: number;
  reqBody: string | null;
  resBody: string | null;
  resHeaders: Record<string, string>;
}
export interface ExtApi extends ApiRecord { type: 'api' }
export interface ExtEvent { type: 'event'; name: string; data?: unknown }
export interface ExtPong { type: 'pong' }
export type ExtToHub = ExtHello | ExtResult | ExtApi | ExtEvent | ExtPong;

// Messages inside the extension (bridge <-> page via window.postMessage)
export const PAGE_TAG = 'train-bot';

// ---------- Server <-> UI ----------

export type JobState =
  | 'scheduled' | 'preparing' | 'waiting_open' | 'polling' | 'watching' | 'booking' | 'reserved'
  | 'awaiting_otp' | 'passengers' | 'awaiting_go' | 'confirming' | 'awaiting_payment'
  | 'done' | 'failed' | 'cancelled';

/** Which bogi to try first. "mine" uses JobSpec.myCoaches. */
export const COACH_PICKS = ['middle', 'most-free', 'listed', 'mine'] as const;
export type CoachPick = (typeof COACH_PICKS)[number];
/** Which seats to prefer inside a bogi. */
export const SEAT_PICKS = ['together', 'window', 'aisle', 'middle-rows'] as const;
export type SeatPick = (typeof SEAT_PICKS)[number];

export interface JobSpec {
  id: string;
  accountId: string;
  from: string;
  to: string;
  date: string;
  classes: string[];
  seats: number;
  train: string | null;
  passengers: Passenger[];
  autoGo: boolean;
  openAt: number;
  createdAt: number;
  /** Set for watch jobs: search this often until seats free up. Null for opening-time jobs. */
  watchEveryMs?: number | null;
  /** Seat-picking choices. Jobs saved before these existed have none and use the defaults. */
  coachPick?: CoachPick;
  seatPick?: SeatPick;
  myCoaches?: string[];
}

export interface FareBreakdown {
  ticket: number;
  vat: number;
  service: number;
  bedding: number;
  total: number;
}

export interface JobView extends JobSpec {
  state: JobState;
  note: string;
  reserved: string[];
  /** Fare per seat including VAT, from the search result of the chosen class. */
  unitFare: number | null;
  /** Exact breakdown read from the passenger page after the OTP. */
  fare: FareBreakdown | null;
  holdExpiresAt: number | null;
  paymentUrl: string | null;
  paymentDeadline: number | null;
  orderId: number | null;
  pnr: string | null;
  ticketFile: string | null;
  /** Watch jobs: searches done so far, when the last one finished and when the next one starts. */
  checks?: number;
  lastCheckAt?: number | null;
  nextCheckAt?: number | null;
}

export interface AccountView {
  id: string;
  label: string;
  mobile: string;
  browser: 'down' | 'starting' | 'up';
  connected: boolean;
  loggedIn: boolean;
  tokenExp: number | null;
  displayName: string | null;
  /** ntfy topic for this account's phone alerts; empty when off. */
  ntfyTopic: string;
  job: JobView | null;
}

export type ChatKind = 'info' | 'success' | 'warn' | 'error';

export interface ChatMessage {
  accountId: string;
  from: 'user' | 'bot';
  text: string;
  ts: number;
  kind?: ChatKind;
  image?: string;
  link?: string;
  /** Structured event the UI can render richly; text stays as the fallback. */
  event?: { type: string; data?: Record<string, unknown> };
}

export interface UiState {
  accounts: AccountView[];
  serverTime: number;
  serverOffsetMs: number;
  jobs: JobView[];
}

export type UiPush =
  | { type: 'chat'; message: ChatMessage }
  | { type: 'state'; state: UiState };
