// Main-world tap on fetch/XMLHttpRequest for railspaapi traffic. Records are
// kept in memory for actions to await, and forwarded to the bridge.
import { PAGE_TAG, type ApiRecord } from '../shared/protocol.js';

const MAX_RECORDS = 200;
const records: ApiRecord[] = [];
const waiters: { pred: (r: ApiRecord) => boolean; resolve: (r: ApiRecord) => void }[] = [];

export const isApiUrl = (u: string): boolean => u.includes('railspaapi.shohoz.com');

export function postToBridge(msg: Record<string, unknown>): void {
  window.postMessage({ [PAGE_TAG]: true, dir: 'page->ext', ...msg }, '*');
}

function record(r: ApiRecord): void {
  records.push(r);
  if (records.length > MAX_RECORDS) records.shift();
  for (let i = waiters.length - 1; i >= 0; i--) {
    const w = waiters[i];
    if (w && w.pred(r)) { waiters.splice(i, 1); w.resolve(r); }
  }
  postToBridge({ type: 'api', ...r });
}

/** Resolve with the first record (new, or already seen if `since` given) matching pred. */
export function waitForApi(pred: (r: ApiRecord) => boolean, timeoutMs: number, since?: number): Promise<ApiRecord | null> {
  if (since !== undefined) {
    const seen = records.find((r) => r.t >= since && pred(r));
    if (seen) return Promise.resolve(seen);
  }
  return new Promise((resolve) => {
    const w = { pred, resolve: (r: ApiRecord) => { clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); resolve(null); }, timeoutMs);
    waiters.push(w);
  });
}

export function lastApi(pred: (r: ApiRecord) => boolean): ApiRecord | undefined {
  for (let i = records.length - 1; i >= 0; i--) { const r = records[i]; if (r && pred(r)) return r; }
  return undefined;
}

export function installTap(): void {
  const w = window as unknown as { __trainBotTap?: boolean };
  if (w.__trainBotTap) return;
  w.__trainBotTap = true;

  const origFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const reqBody = typeof init?.body === 'string' ? init.body : null;
    const t = Date.now();
    const res = await origFetch.call(this, input, init);
    if (isApiUrl(url)) {
      let resBody: string | null = null;
      try { resBody = await res.clone().text(); } catch { /* ignore */ }
      record({ t, method, url, status: res.status, reqBody, resBody, resHeaders: Object.fromEntries(res.headers.entries()) });
    }
    return res;
  };

  type Tapped = XMLHttpRequest & { __tb?: { method: string; url: string } };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (this: Tapped, method: string, url: string | URL, ...rest: unknown[]) {
    this.__tb = { method, url: String(url) };
    return (open as unknown as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (this: Tapped, body?: Document | XMLHttpRequestBodyInit | null) {
    const tb = this.__tb;
    if (tb && isApiUrl(tb.url)) {
      const t = Date.now();
      this.addEventListener('loadend', () => {
        const resHeaders: Record<string, string> = {};
        for (const line of (this.getAllResponseHeaders() || '').trim().split(/\r?\n/)) {
          const i = line.indexOf(':');
          if (i > 0) resHeaders[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
        }
        let resBody: string | null = null;
        try { resBody = typeof this.response === 'string' ? this.response : null; } catch { /* blob */ }
        record({ t, method: tb.method, url: tb.url, status: this.status, reqBody: typeof body === 'string' ? body : null, resBody, resHeaders });
      });
    }
    return send.call(this, body);
  };
}
