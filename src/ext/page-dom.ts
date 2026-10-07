// DOM helpers for driving the Angular eticket UI from the main world.

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => T | null | undefined | false, timeoutMs: number, stepMs = 100): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(stepMs);
  }
}

export function setInputValue(el: HTMLInputElement, value: string): void {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  el.focus();
  desc?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

export function setSelectByText(sel: HTMLSelectElement, re: RegExp): boolean {
  const opt = [...sel.options].find((o) => re.test(o.text.trim()));
  if (!opt) return false;
  sel.value = opt.value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

export function setSelectByValue(sel: HTMLSelectElement, value: string): boolean {
  const opt = [...sel.options].find((o) => o.value === value);
  if (!opt) return false;
  sel.value = opt.value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

export function buttons(re: RegExp): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => re.test((b.innerText || '').trim()));
}

export function swalText(): string | null {
  const el = document.querySelector<HTMLElement>('.swal2-html-container, .swal2-title');
  return el ? (el.innerText || '').trim() : null;
}

export function closeSwal(): void {
  document.querySelector<HTMLButtonElement>('.swal2-confirm')?.click();
}

export function bodyText(): string {
  return document.body ? document.body.innerText : '';
}

/** Coach selector on the seat layout ("CHA - 11 Seat(s)"). */
export function coachSelect(): HTMLSelectElement | undefined {
  return [...document.querySelectorAll<HTMLSelectElement>('select')].find((s) => [...s.options].some((o) => /Seat\(s\)/.test(o.text)));
}

/** Train card element: smallest div holding the train name, the class name and buttons. */
export function findTrainCard(tripNumber: string, cls: string): HTMLElement | undefined {
  const divs = [...document.querySelectorAll<HTMLElement>('div')];
  const hits = divs.filter((d) => {
    const t = d.innerText;
    return !!t && t.length < 2500 && t.includes(tripNumber) && t.includes(cls) && d.querySelectorAll('button').length > 0;
  });
  return hits.sort((a, b) => a.innerText.length - b.innerText.length)[0];
}

/** "BOOK NOW" button of a class block inside a train card. */
export function findBookNow(card: HTMLElement, cls: string): HTMLButtonElement | undefined {
  const blocks = [...card.querySelectorAll<HTMLElement>('div')].filter((d) => {
    const t = (d.innerText || '').trim();
    return t.startsWith(cls) && d.querySelector('button') !== null;
  });
  const block = blocks[blocks.length - 1];
  if (!block) return undefined;
  return [...block.querySelectorAll<HTMLButtonElement>('button')].find((b) => /book/i.test(b.innerText));
}

export function decodeJwtExp(token: string | null): number | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1] ?? '';
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp === 'number' ? json.exp * 1000 : null;
  } catch { return null; }
}

export function apiHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Device-Id': localStorage.getItem('uudid') ?? '',
  };
  const key = localStorage.getItem('ssdk');
  if (key) h['X-Device-Key'] = key;
  const token = localStorage.getItem('token');
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}

export const API_BASE = 'https://railspaapi.shohoz.com/v1.0/web';

export async function apiGet<T>(path: string): Promise<{ status: number; json: T | null; text: string }> {
  const res = await fetch(API_BASE + path, { headers: apiHeaders() });
  const text = await res.text();
  let json: T | null = null;
  try { json = JSON.parse(text) as T; } catch { /* not json */ }
  return { status: res.status, json, text };
}
