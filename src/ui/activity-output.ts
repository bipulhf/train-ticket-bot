// Present the existing command responses without changing the server protocol.
import type { ChatMessage } from '../shared/protocol.js';
import { ACTIVITY_ACTIONS, activityAction } from './activity-actions.js';
import { el, pill } from './components.js';

export function commandOutput(message: ChatMessage, send: (command: string) => Promise<unknown>): HTMLElement | null {
  const text = message.text;
  if (message.from === 'user') return null;

  const lines = text.split('\n');
  const line = (prefix: string) => lines.find((l) => l.startsWith(prefix));
  const browser = /^Browser (up|down|starting), extension (connected|not connected)\.$/.exec(lines[0] ?? '');
  const session = line('Session: ');
  const server = line('Server time ');
  if (browser && session && server) {
    const jobLine = line('Job ') ?? line('No job') ?? '';
    const job = /^Job (.+?): ([a-z_]+)(.*)$/.exec(jobLine);
    const alerts = line('Phone alerts: ');
    const values = el('dl', { class: 'status-values' },
      el('dt', {}, 'Browser'), el('dd', {}, pill(browser[1] === 'up' ? 'Running' : browser[1] === 'starting' ? 'Starting' : 'Stopped', browser[1] === 'up' ? 'ok' : 'warn'), ' ', pill(browser[2] === 'connected' ? 'Extension connected' : 'Extension offline', browser[2] === 'connected' ? 'ok' : 'warn')),
      el('dt', {}, 'Session'), el('dd', {}, session.slice(9).replace(/\.$/, '')),
      el('dt', {}, 'Booking'), el('dd', { title: job?.[1] ?? '' }, job ? `${job[2]?.replaceAll('_', ' ')}${job[3]}` : 'None'),
      alerts ? el('dt', {}, 'Phone alerts') : null, alerts ? el('dd', {}, alerts.slice(14).replace(/\.$/, '')) : null,
      el('dt', {}, 'Server time'), el('dd', {}, server.slice(12).replace(/\.$/, '')));
    return el('div', { class: 'command-output' }, el('h4', {}, 'Account status'), values);
  }

  if (text === 'No purchases.') return el('div', { class: 'command-output' }, el('h4', {}, 'Recent purchases'), el('p', { class: 'muted' }, 'No purchases found for this account.'));
  const purchases = lines.map((line) => /^(\d+) {2}PNR (.*?) {2}(.*?) {2}(.*?) {2}status (\d+)$/.exec(line));
  if (purchases.length && purchases.every((p) => p !== null)) {
    const list = el('div', { class: 'purchase-list' });
    for (const purchase of purchases) {
      if (!purchase) continue;
      const [, order, pnr, train, date, status] = purchase;
      list.append(el('div', { class: 'purchase-row' },
        el('b', {}, train ?? ''),
        el('span', { class: 'ev-meta' }, date ?? ''),
        el('div', { class: 'purchase-meta' }, el('code', {}, `PNR ${pnr}`), pill(status === '1' ? 'Paid' : `Railway status ${status}`, status === '1' ? 'ok' : '')),
        status === '1' ? activityAction(`ticket ${order}`, 'Get ticket PDF', `Fetch the ticket for order ${order}.`, send) : null));
    }
    return el('div', { class: 'command-output' }, el('h4', {}, 'Recent purchases'), list);
  }

  if (text.startsWith('Commands:\n')) {
    return el('div', { class: 'command-output' },
      el('h4', {}, 'Command guide'),
      el('p', { class: 'muted' }, 'The buttons below run the common checks. Plan trips from the Plan side.'),
      el('dl', { class: 'help-values' }, ...ACTIVITY_ACTIONS.flatMap((action) => [el('dt', {}, el('code', {}, action.command)), el('dd', {}, action.description)])),
      el('details', { class: 'command-syntax' }, el('summary', {}, 'All commands and booking syntax'), el('pre', {}, text)));
  }
  if (message.image && text === 'Browser window:') return el('div', { class: 'screenshot-caption' }, el('b', {}, 'Railway browser'), el('span', { class: 'ev-meta' }, 'Tap to open full size.'));
  return null;
}
