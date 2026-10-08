// Phone alerts through ntfy (ntfy.sh or a self-hosted server) for the moments
// that need the owner: OTP, final "go", bKash link, Cloudflare click, outcome.
import type { JobView } from '../shared/protocol.js';
import { formatDhaka } from './clock.js';
import type { AppConfig } from './config.js';
import { logger } from './log.js';

const log = logger('notify');

export interface Push {
  title: string;
  message: string;
  /** ntfy priority: 5 rings through as urgent, 3 is a normal notification. */
  priority: 1 | 2 | 3 | 4 | 5;
  tags: string[];
  click?: string;
}

/** Build the push for a chat event, or null when the event does not need the owner. */
export function pushFor(type: string, data: Record<string, unknown>, label: string, job: JobView | null, cfg: AppConfig): Push | null {
  const trip = job ? `${job.from} → ${job.to}, ${job.date}. ` : '';
  const seats = job?.reserved.length ? `Seats ${job.reserved.join(', ')}. ` : '';
  const deadline = typeof data['deadline'] === 'number' ? ` before ${formatDhaka(data['deadline']).slice(11, 16)}` : '';
  switch (type) {
    case 'otp.sent':
      return { title: `${label}: OTP needed`, message: `${trip}${seats}Type the SMS code into the bot${deadline}.`, priority: 5, tags: ['rotating_light'] };
    case 'confirm.ready':
      return { title: `${label}: reply go`, message: `${trip}${seats}Check the fare and confirm in the bot${deadline}.`, priority: 5, tags: ['warning'] };
    case 'payment.link': {
      const url = typeof data['url'] === 'string' && cfg.ntfyPaymentLink ? data['url'] : '';
      return {
        title: `${label}: pay with bKash`,
        message: `${trip}Pay${deadline}. ${url ? 'Tap to open the one-time payment page.' : 'Open the bot for the payment link.'}`,
        priority: 5, tags: ['moneybag'], ...(url ? { click: url } : {}),
      };
    }
    case 'login.click':
      return { title: `${label}: Cloudflare click needed`, message: 'Click "Verify you are human" in the bot\'s browser window within 3 minutes.', priority: 5, tags: ['warning'] };
    case 'job.failed':
      return { title: `${label}: booking failed`, message: `${trip}${String(data['reason'] ?? '')}`, priority: 4, tags: ['x'] };
    case 'ticket':
      return { title: `${label}: ticket issued`, message: `${trip}PNR ${String(data['pnr'] ?? '')}.`, priority: 3, tags: ['white_check_mark'] };
    default:
      return null;
  }
}

export class Notifier {
  constructor(private readonly cfg: AppConfig) {}

  describe(topic: string): string {
    return topic ? `ntfy topic "${topic}" on ${this.cfg.ntfyServer}` : 'off (this account has no ntfyTopic)';
  }

  /** Send to one account's topic; false when the topic is empty or the server refused. */
  async send(topic: string, p: Push): Promise<boolean> {
    if (!topic) return false;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.cfg.ntfyToken) headers['authorization'] = `Bearer ${this.cfg.ntfyToken}`;
    try {
      const res = await fetch(this.cfg.ntfyServer.replace(/\/+$/, ''), {
        method: 'POST', headers, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ topic, ...p }),
      });
      if (!res.ok) log.warn(`push rejected: HTTP ${res.status}`);
      return res.ok;
    } catch (e) {
      log.warn('push failed', String(e));
      return false;
    }
  }
}
