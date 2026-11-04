// Chat command parsing. Syntax: `verb key=value key="quoted value" flag`.
import { COACH_PICKS, SEAT_PICKS, type CoachPick, type Passenger, type SeatPick } from '../shared/protocol.js';
import { normaliseJourneyDate } from './clock.js';

export interface BookCommand {
  kind: 'book';
  from: string;
  to: string;
  date: string;
  classes: string[];
  seats: number;
  train: string | null;
  passengers: Passenger[] | null;
  autoGo: boolean;
  now: boolean;
  watch: boolean;
  coachPick: CoachPick;
  seatPick: SeatPick;
  myCoaches: string[];
}
export interface SearchCommand { kind: 'search'; from: string; to: string; date: string; cls: string }
export type Command =
  | BookCommand
  | SearchCommand
  | { kind: 'otp'; code: string }
  | { kind: 'go' }
  | { kind: 'cancel' }
  | { kind: 'status' }
  | { kind: 'notify' }
  | { kind: 'login' }
  | { kind: 'screenshot' }
  | { kind: 'history' }
  | { kind: 'ticket'; orderId: number }
  | { kind: 'resend' }
  | { kind: 'browser'; op: 'start' | 'stop' | 'restart' }
  | { kind: 'help' }
  | { kind: 'error'; message: string };

export const HELP = [
  'Commands:',
  'book from=Dhaka to=Rajshahi date=18-Oct-2026 class=SNIGDHA,S_CHAIR seats=2 [train="SILK CITY EXPRESS (753)"] [names="Rahim Uddin,Karim Mia"] [child=0] [coach=middle] [seat=together] [autogo] [now] [watch]',
  '  schedules for 8:00 AM BST ten days before the journey; "now" books immediately.',
  '  add "watch" to search every 30 seconds until seats free up, then book.',
  '  coach=middle|most-free|listed, or your bogis like coach=UMA,CHA. seat=together|window|aisle|middle-rows.',
  'search from=Dhaka to=Joydebpur date=09-Oct-2026 class=S_CHAIR   dry search, shows availability',
  'otp 1234      booking OTP from your SMS',
  'go            confirm booking and get the bKash link (locks the account for 15 min)',
  'resend        resend the booking OTP',
  'cancel        cancel the current job',
  'status        job and session status',
  'notify        send a test alert to your phone (ntfy)',
  'login         log in again (uses saved password)',
  'screenshot    picture of the browser window',
  'history       recent purchases',
  'ticket 1381653999   fetch a ticket PDF by order id',
  'browser start|stop|restart',
].join('\n');

function tokenize(s: string): string[] {
  // key="a b" stays one token; bare quoted strings lose their quotes.
  const out: string[] = [];
  const re = /([A-Za-z_]+=)("[^"]*"|'[^']*'|\S+)|"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] + (m[2] ?? '') : m[3] ?? m[4] ?? m[5] ?? '');
  return out;
}

function kv(tokens: string[]): { opts: Map<string, string>; flags: Set<string> } {
  const opts = new Map<string, string>();
  const flags = new Set<string>();
  for (const t of tokens) {
    const i = t.indexOf('=');
    if (i > 0) {
      let v = t.slice(i + 1);
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      opts.set(t.slice(0, i).toLowerCase(), v);
    } else flags.add(t.toLowerCase());
  }
  return { opts, flags };
}

/** Validated seat-picking choices. Anything unknown, or "mine" with no names, falls back to the defaults. */
export function readPicks(coachPick: unknown, seatPick: unknown, myCoaches: unknown): Pick<BookCommand, 'coachPick' | 'seatPick' | 'myCoaches'> {
  const names = Array.isArray(myCoaches) ? myCoaches.map((c) => String(c).trim().toUpperCase()).filter(Boolean) : [];
  const coach = COACH_PICKS.find((c) => c === coachPick) ?? 'middle';
  return {
    coachPick: coach === 'mine' && names.length === 0 ? 'middle' : coach,
    seatPick: SEAT_PICKS.find((s) => s === seatPick) ?? 'together',
    myCoaches: coach === 'mine' ? names : [],
  };
}

const stationCase = (s: string): string => s.split('_').map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('_');

export function parseCommand(text: string): Command {
  const tokens = tokenize(text.trim());
  const verb = (tokens.shift() ?? '').toLowerCase();
  if (!verb) return { kind: 'error', message: 'empty command' };
  if (/^\d{4,6}$/.test(verb)) return { kind: 'otp', code: verb };
  switch (verb) {
    case 'help': case '?': return { kind: 'help' };
    case 'go': case 'confirm': case 'yes': return { kind: 'go' };
    case 'cancel': case 'stop': return { kind: 'cancel' };
    case 'status': return { kind: 'status' };
    case 'notify': return { kind: 'notify' };
    case 'login': return { kind: 'login' };
    case 'screenshot': case 'shot': return { kind: 'screenshot' };
    case 'history': return { kind: 'history' };
    case 'resend': return { kind: 'resend' };
    case 'otp': {
      const code = (tokens[0] ?? '').replace(/\D/g, '');
      return code.length >= 4 ? { kind: 'otp', code } : { kind: 'error', message: 'usage: otp 1234' };
    }
    case 'ticket': {
      const id = Number(tokens[0]);
      return Number.isFinite(id) && id > 0 ? { kind: 'ticket', orderId: id } : { kind: 'error', message: 'usage: ticket <orderId>' };
    }
    case 'browser': {
      const op = tokens[0];
      return op === 'start' || op === 'stop' || op === 'restart' ? { kind: 'browser', op } : { kind: 'error', message: 'usage: browser start|stop|restart' };
    }
    case 'search': case 'book': {
      const { opts, flags } = kv(tokens);
      const from = opts.get('from'), to = opts.get('to'), dateRaw = opts.get('date');
      const classes = (opts.get('class') ?? opts.get('classes') ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
      if (!from || !to || !dateRaw || classes.length === 0) return { kind: 'error', message: `usage: ${verb} from=.. to=.. date=DD-Mon-YYYY class=..` };
      const date = normaliseJourneyDate(dateRaw);
      if (!date) return { kind: 'error', message: `bad date "${dateRaw}", use DD-Mon-YYYY like 18-Oct-2026` };
      if (verb === 'search') return { kind: 'search', from: stationCase(from), to: stationCase(to), date, cls: classes[0] ?? 'S_CHAIR' };
      const seats = Math.min(4, Math.max(1, Number(opts.get('seats') ?? 1) || 1));
      const child = Math.max(0, Number(opts.get('child') ?? 0) || 0);
      const names = (opts.get('names') ?? '').split(',').map((n) => n.trim()).filter(Boolean);
      const passengers: Passenger[] | null = names.length
        ? names.slice(0, seats).map((name, i) => ({ name, type: i >= seats - child ? 'child' : 'adult' }))
        : null;
      const coach = (opts.get('coach') ?? 'middle').trim();
      const isKeyword = COACH_PICKS.some((c) => c === coach.toLowerCase());
      const seat = (opts.get('seat') ?? 'together').trim().toLowerCase();
      if (!SEAT_PICKS.some((s) => s === seat)) return { kind: 'error', message: `seat must be one of ${SEAT_PICKS.join(', ')}` };
      const picks = readPicks(isKeyword ? coach.toLowerCase() : 'mine', seat, isKeyword ? [] : coach.split(','));
      return {
        kind: 'book', from: stationCase(from), to: stationCase(to), date, classes, seats,
        train: opts.get('train') ?? null, passengers, autoGo: flags.has('autogo'), now: flags.has('now'), watch: flags.has('watch'), ...picks,
      };
    }
    default:
      return { kind: 'error', message: `unknown command "${verb}". Type help.` };
  }
}
