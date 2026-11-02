// Alerts for moments that need you: an in-site modal with a button that goes
// straight to the step, a beep, a blinking tab title until the window gets
// focus, and a system notification while the page is in the background.
import type { ChatMessage } from '../shared/protocol.js';
import { alertDialog, type DialogAction } from './dialog.js';
import { clockDhaka } from './format.js';

const URGENT: Record<string, string> = {
  'otp.sent': 'OTP needed',
  'confirm.ready': 'Reply go',
  'payment.link': 'Pay with bKash',
  'login.click': 'Cloudflare click needed',
};

let audio: AudioContext | null = null;
let blink: number | undefined;
const baseTitle = document.title;

/** Browsers allow sound and the permission prompt only after a user gesture. */
export function initAlerts(): void {
  document.addEventListener('click', () => {
    audio ??= new AudioContext();
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
  }, { once: true });
  window.addEventListener('focus', stopBlink);
}

function beep(): void {
  if (!audio) return;
  void audio.resume();
  for (let i = 0; i < 3; i++) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const t = audio.currentTime + i * 0.35;
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.25);
  }
}

function stopBlink(): void {
  window.clearInterval(blink);
  blink = undefined;
  document.title = baseTitle;
}

function startBlink(text: string): void {
  if (document.hasFocus()) return;
  stopBlink();
  let on = false;
  blink = window.setInterval(() => { on = !on; document.title = on ? `⚠ ${text}` : baseTitle; }, 1000);
}

/** Title, text and actions for the in-site modal; `open` shows the account's booking. */
function modalFor(msg: ChatMessage, label: string, open: () => void): { title: string; text: string; actions: DialogAction[] } | null {
  const d = msg.event?.data ?? {};
  const by = typeof d['deadline'] === 'number' ? clockDhaka(d['deadline']) : null;
  const show: DialogAction = { label: 'Show booking', run: open };
  switch (msg.event?.type) {
    case 'otp.sent':
      return { title: `${label}: enter the OTP`, text: `The railway sent a 4-digit code to ${String(d['mobile'] ?? 'your phone')}.${by ? ` Seats are held until ${by}.` : ''}`, actions: [{ label: 'Enter code', kind: 'primary', run: open }] };
    case 'confirm.ready': {
      const total = (d['breakdown'] as { total?: number } | null | undefined)?.total;
      return { title: `${label}: check and confirm`, text: `Seats are held${total ? ` for ${total} ৳` : ''}.${by ? ` Decide before ${by}.` : ''} Confirming locks the account for 15 minutes.`, actions: [{ label: 'Review and confirm', kind: 'primary', run: open }] };
    }
    case 'payment.link': {
      const url = typeof d['url'] === 'string' ? d['url'] : '';
      return { title: `${label}: pay with bKash`, text: `Booking confirmed.${by ? ` Pay before ${by}.` : ''} Open the one-time link on your phone.`, actions: url ? [show, { label: 'Open bKash payment', kind: 'primary', href: url }] : [{ ...show, kind: 'primary' }] };
    }
    case 'login.click':
      return { title: `${label}: Cloudflare needs a click`, text: 'Click "Verify you are human" in this account\'s browser window. The bot waits up to 3 minutes.', actions: [{ ...show, kind: 'primary' }] };
    default:
      return null;
  }
}

export function alertFor(msg: ChatMessage, label: string, open: (accountId: string) => void): void {
  const what = msg.event ? URGENT[msg.event.type] : undefined;
  if (!what || Date.now() - msg.ts > 60_000) return;
  beep();
  startBlink(`${label}: ${what}`);
  const modal = modalFor(msg, label, () => open(msg.accountId));
  if (modal) alertDialog(modal);
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.hasFocus()) return;
  try {
    new Notification(`${label}: ${what}`, { body: msg.text, tag: `${msg.accountId}-${msg.event?.type ?? ''}`, requireInteraction: true });
  } catch { /* some mobile browsers only allow notifications from a service worker */ }
}
