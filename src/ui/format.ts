// Date/time formatting shared by UI modules. Bangladesh is UTC+6, no DST.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DHAKA_MS = 6 * 3600_000;

/** 12-hour Bangladesh time: "2:55 PM", or "2:55:07 PM" with seconds. */
export function clockDhaka(ts: number, withSeconds = false): string {
  const d = new Date(ts + DHAKA_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${p(d.getUTCMinutes())}${withSeconds ? ':' + p(d.getUTCSeconds()) : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "2 Nov 2026, 2:55:07 PM" in Bangladesh time. */
export function fmtDhaka(ts: number, withSeconds = true): string {
  const d = new Date(ts + DHAKA_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${clockDhaka(ts, withSeconds)}`;
}

/** Rewrite 24-hour times in older saved messages ("2026-11-03 02:55:07 BST") as 12-hour ("2026-11-03 2:55:07 AM BST"). */
export function to12h(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})(:\d{2})? BST/g, (_, date: string, hh: string, mm: string, ss: string | undefined) => {
    const h = Number(hh);
    return `${date} ${h % 12 || 12}:${mm}${ss ?? ''} ${h < 12 ? 'AM' : 'PM'} BST`;
  });
}

export function fmtTime(ts: number): string {
  return clockDhaka(ts);
}

/** "2026-10-18" (input[type=date]) to "18-Oct-2026". */
export function isoToJourney(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`;
}

/** Sale opening for a journey date given as ISO: 8:00 AM BST ten days earlier. */
export function saleOpenFromIso(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 10 * 86400_000 + 8 * 3600_000 - DHAKA_MS;
}

/** Same ISO date moved by whole days: isoAddDays("2026-11-15", -7) is "2026-11-08". */
export function isoAddDays(iso: string, days: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);
}

export function todayIsoDhaka(offsetDays = 0): string {
  return new Date(Date.now() + DHAKA_MS + offsetDays * 86400_000).toISOString().slice(0, 10);
}
