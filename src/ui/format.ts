// Date/time formatting shared by UI modules. Bangladesh is UTC+6, no DST.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DHAKA_MS = 6 * 3600_000;

export function fmtDhaka(ts: number, withSeconds = true): string {
  const d = new Date(ts + DHAKA_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${withSeconds ? ':' + p(d.getUTCSeconds()) : ''}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${t}`;
}

export function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** "2026-10-18" (input[type=date]) to "18-Oct-2026". */
export function isoToJourney(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`;
}

/** Sale opening for a journey date given as ISO: 08:00 BST ten days earlier. */
export function saleOpenFromIso(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 10 * 86400_000 + 8 * 3600_000 - DHAKA_MS;
}

export function todayIsoDhaka(offsetDays = 0): string {
  return new Date(Date.now() + DHAKA_MS + offsetDays * 86400_000).toISOString().slice(0, 10);
}
