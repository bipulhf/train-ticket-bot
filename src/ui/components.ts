// Small DOM helpers shared by UI modules.

type Attrs = Record<string, string | boolean | number | ((ev: Event) => void) | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'html') node.innerHTML = String(v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

let toastTimer: number | undefined;
export function toast(text: string): void {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, 4000);
}

export function pill(text: string, tone: '' | 'ok' | 'warn' | 'bad' | 'accent' = '', withDot = false): HTMLElement {
  return el('span', { class: `pill ${tone}` }, withDot ? el('span', { class: 'dot' }) : null, text);
}

/** mm:ss or h:mm:ss for a remaining duration. */
export function fmtRemaining(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/**
 * Run `tick` now and every second while `node` is on the page. `tick` returns true when finished.
 * The first tick runs before the caller attaches the node, so detachment only stops the timer after the
 * node has been seen on the page (or after 5 s if it never is).
 */
function everySecond(node: HTMLElement, tick: () => boolean): void {
  let seen = false;
  const born = Date.now();
  const run = () => {
    if (node.isConnected) seen = true;
    else if (seen || Date.now() - born > 5000) { window.clearInterval(timer); return; }
    if (tick()) window.clearInterval(timer);
  };
  const timer = window.setInterval(run, 1000);
  run();
}

/** Countdown pill that updates itself every second. */
export function countdown(deadline: number, label: string, hotUnderMs = 60_000): HTMLElement {
  const node = el('span', { class: 'countdown' });
  everySecond(node, () => {
    const left = deadline - Date.now();
    node.textContent = `${label} ${fmtRemaining(left)}`;
    node.classList.toggle('late', left < hotUnderMs);
    return left <= 0;
  });
  return node;
}

/** Plain "00:23" that counts down to `at`, then shows `doneText`. */
export function ticker(at: number, doneText: string): HTMLElement {
  const node = el('span');
  everySecond(node, () => {
    const left = at - Date.now();
    node.textContent = left > 0 ? fmtRemaining(left) : doneText;
    return left <= 0;
  });
  return node;
}

/** Pulsing badge for work the bot is doing right now. */
export function liveBadge(label: string): HTMLElement {
  return el('span', { class: 'live' }, el('span', { class: 'live-dot', 'aria-hidden': 'true' }), label);
}

/** Four single-digit boxes with paste and auto-advance; calls onComplete with the code. */
export function otpInput(onComplete: (code: string) => void): HTMLElement {
  const wrap = el('div', { class: 'otp', role: 'group', 'aria-label': 'OTP code' });
  const boxes: HTMLInputElement[] = [];
  for (let i = 0; i < 4; i++) {
    const b = el('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '1', autocomplete: i === 0 ? 'one-time-code' : 'off', 'aria-label': `Digit ${i + 1}` });
    boxes.push(b);
    wrap.append(b);
  }
  const code = () => boxes.map((b) => b.value).join('');
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      const v = b.value.replace(/\D/g, '');
      if (v.length > 1) { // paste
        v.split('').slice(0, 4).forEach((ch, j) => { const t = boxes[i + j]; if (t) t.value = ch; });
        boxes[Math.min(3, i + v.length - 1)]?.focus();
      } else {
        b.value = v;
        if (v && i < 3) boxes[i + 1]?.focus();
      }
      if (code().length === 4) onComplete(code());
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !b.value && i > 0) boxes[i - 1]?.focus();
      if (e.key === 'Enter' && code().length === 4) onComplete(code());
    });
  });
  return wrap;
}
