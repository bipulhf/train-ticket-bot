// Isolated-world content script: relays between the page world and the
// service worker, and serves a few eval-free DOM commands for debugging.
import { PAGE_TAG, type HubCommand } from '../shared/protocol.js';

interface PageEnvelope { [PAGE_TAG]: true; dir: 'page->ext' | 'ext->page'; [k: string]: unknown }

window.addEventListener('message', (ev: MessageEvent<PageEnvelope>) => {
  const d = ev.data;
  if (!d || !d[PAGE_TAG] || d.dir !== 'page->ext') return;
  const { dir: _dir, ...rest } = d;
  void chrome.runtime.sendMessage({ ...rest, href: location.href }).catch(() => undefined);
});

const reply = (id: string, ok: boolean, result?: unknown, error?: string): void => {
  void chrome.runtime.sendMessage({ type: 'result', id, ok, result, error, href: location.href }).catch(() => undefined);
};

function snapshot(): unknown {
  return {
    href: location.href,
    title: document.title,
    text: document.body ? document.body.innerText.replace(/\n+/g, ' | ').slice(0, 1500) : '',
    controls: [...document.querySelectorAll<HTMLElement>('input, button, select, textarea')].slice(0, 40).map((e) => ({
      tag: e.tagName, type: (e as HTMLInputElement).type, name: (e as HTMLInputElement).name, id: e.id,
      ph: (e as HTMLInputElement).placeholder, txt: (e.innerText || (e as HTMLInputElement).value || '').trim().slice(0, 40),
      dis: (e as HTMLButtonElement).disabled,
    })),
  };
}

function setNative(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  desc?.set?.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

chrome.runtime.onMessage.addListener((msg: HubCommand) => {
  if (!msg || msg.type !== 'cmd') return;
  const inFrame = msg.frame ? new RegExp(msg.frame).test(location.href) : window === window.top;
  if (!inFrame) return;
  if (msg.target === 'page') {
    window.postMessage({ [PAGE_TAG]: true, dir: 'ext->page', id: msg.id, action: msg.action, args: msg.args }, '*');
    return;
  }
  if (msg.target !== 'bridge') return;
  const args = (msg.args ?? {}) as { selector?: string; value?: string; text?: string };
  try {
    if (msg.action === 'dom') return reply(msg.id, true, snapshot());
    if (msg.action === 'fill') {
      const el = document.querySelector<HTMLInputElement>(args.selector ?? '');
      if (!el) return reply(msg.id, false, null, 'no element ' + args.selector);
      el.focus(); setNative(el, args.value ?? ''); el.blur();
      return reply(msg.id, true, { value: el.value });
    }
    if (msg.action === 'click') {
      let el: HTMLElement | null = args.selector ? document.querySelector<HTMLElement>(args.selector) : null;
      if (!el && args.text) {
        const re = new RegExp(args.text, 'i');
        el = [...document.querySelectorAll<HTMLElement>('button, a, div, span, label, li')].find((e) => e.children.length < 4 && re.test((e.innerText || '').trim())) ?? null;
      }
      if (!el) return reply(msg.id, false, null, 'no element');
      el.click();
      return reply(msg.id, true, { tag: el.tagName, txt: (el.innerText || '').trim().slice(0, 40) });
    }
    reply(msg.id, false, null, 'unknown bridge action ' + msg.action);
  } catch (e) { reply(msg.id, false, null, String(e)); }
});
