// Time helpers: Bangladesh time (UTC+6, no DST), sale-open computation and
// server clock offset measured from the railway API's Date header.
import https from 'node:https';
import { logger } from './log.js';

const log = logger('clock');
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let serverOffsetMs = 0;

/** Railway server time minus local time, in ms. */
export function getServerOffsetMs(): number { return serverOffsetMs; }

/** Local wall clock corrected to railway server time. */
export function now(): number { return Date.now() + serverOffsetMs; }

/** Parse "09-Oct-2026" to a UTC midnight timestamp. Returns null when malformed. */
export function parseJourneyDate(s: string): number | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const mi = MONTHS.findIndex((x) => x.toLowerCase() === (m[2] ?? '').toLowerCase());
  if (mi < 0) return null;
  return Date.UTC(Number(m[3]), mi, Number(m[1]));
}

/** Format a UTC-midnight timestamp as "09-Oct-2026". */
export function formatJourneyDate(utcMidnight: number): string {
  const d = new Date(utcMidnight);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** Normalise user input like "9-oct-2026" or "2026-10-09" to "09-Oct-2026". */
export function normaliseJourneyDate(s: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (iso) return formatJourneyDate(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
  const t = parseJourneyDate(s);
  return t === null ? null : formatJourneyDate(t);
}

/** Sale opens 10 days before the journey at 8:00 AM Bangladesh time. */
export function saleOpenAt(journeyDate: string, daysAhead = 10, hourBst = 8): number | null {
  const d = parseJourneyDate(journeyDate);
  if (d === null) return null;
  return d - daysAhead * 86400000 + hourBst * 3600000 - DHAKA_OFFSET_MS;
}

/** End of the journey day, midnight Bangladesh time. */
export function journeyDayEnd(journeyDate: string): number | null {
  const d = parseJourneyDate(journeyDate);
  return d === null ? null : d + 86400000 - DHAKA_OFFSET_MS;
}

/** "3:01 PM" in Bangladesh time. */
export function formatDhakaTime(ts: number): string {
  const d = new Date(ts + DHAKA_OFFSET_MS);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function formatDhaka(ts: number): string {
  const d = new Date(ts + DHAKA_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getUTCHours();
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${h % 12 || 12}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} ${h < 12 ? 'AM' : 'PM'} BST`;
}

/** Measure railway server clock offset from the Date header of a cheap request. */
export function measureServerOffset(): Promise<number> {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = https.request({ method: 'HEAD', host: 'railspaapi.shohoz.com', path: '/v1.0/web/handshake', timeout: 8000 }, (res) => {
      const date = res.headers['date'];
      res.resume();
      if (!date) { resolve(serverOffsetMs); return; }
      const rtt = Date.now() - started;
      const serverMs = new Date(date).getTime() + rtt / 2;
      // Date header has 1 s resolution; keep only offsets beyond that noise.
      const off = serverMs - Date.now();
      serverOffsetMs = Math.abs(off) > 1500 ? off : 0;
      log.info(`server offset ${off} ms (rtt ${rtt} ms), applied ${serverOffsetMs} ms`);
      resolve(serverOffsetMs);
    });
    req.on('error', (e) => { log.warn('offset measurement failed', String(e)); resolve(serverOffsetMs); });
    req.on('timeout', () => { req.destroy(); resolve(serverOffsetMs); });
    req.end();
  });
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
