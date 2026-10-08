// Desktop alerts for moments that need you: a system notification, a beep and
// a blinking tab title until the window gets focus.
import type { ChatMessage } from '../shared/protocol.js';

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

export function alertFor(msg: ChatMessage, label: string): void {
  const what = msg.event ? URGENT[msg.event.type] : undefined;
  if (!what || Date.now() - msg.ts > 60_000) return;
  beep();
  startBlink(`${label}: ${what}`);
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.hasFocus()) return;
  try {
    new Notification(`${label}: ${what}`, { body: msg.text, tag: `${msg.accountId}-${msg.event?.type ?? ''}`, requireInteraction: true });
  } catch { /* some mobile browsers only allow notifications from a service worker */ }
}
