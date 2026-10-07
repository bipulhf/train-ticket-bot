// Present the existing command responses without changing the server protocol.
import type { ChatMessage } from '../shared/protocol.js';
import { ACTIVITY_ACTIONS, activityAction } from './activity-actions.js';
import { el, pill } from './components.js';

export function commandOutput(message: ChatMessage, send: (command: string) => Promise<unknown>): HTMLElement | null {
  const text = message.text;
  if (message.from === 'user') {
    const action = ACTIVITY_ACTIONS.find((a) => a.command === text.trim());
    return action ? el('div', { class: 'command-request' }, action.label, el('code', {}, action.command)) : null;
  }

  const lines = text.split('\n');
  const browser = /^Browser (up|down|starting), extension (connected|not connected)\.$/.exec(lines[0] ?? '');
  if (browser && lines[1]?.startsWith('Session: ') && lines[3]?.startsWith('Server time ')) {
    const session = lines[1].slice(9).replace(/\.$/, '');
    const job = /^Job (.+?): ([a-z_]+)(.*)$/.exec(lines[2] ?? '');
    const values = el('dl', { class: 'status-values' },
      el('dt', {}, 'Browser'), el('dd', {}, pill(browser[1] === 'up' ? 'Running' : browser[1] === 'starting' ? 'Starting' : 'Stopped', browser[1] === 'up' ? 'ok' : 'warn')),
      el('dt', {}, 'Extension'), el('dd', {}, pill(browser[2] === 'connected' ? 'Connected' : 'Offline', browser[2] === 'connected' ? 'ok' : 'warn')),
      el('dt', {}, 'Session'), el('dd', {}, session),
      el('dt', {}, 'Booking'), el('dd', {}, job ? `${job[2]?.replaceAll('_', ' ')}${job[3]}` : lines[2] ?? ''),
      job ? el('dt', {}, 'Job ID') : null, job ? el('dd', { class: 'status-job' }, job[1] ?? '') : null,
      el('dt', {}, 'Server time'), el('dd', {}, lines[3].slice(12).replace(/\.$/, '')));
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
    return el('div', { class: 'command-output command-help' },
      el('h4', {}, 'Command guide'),
      el('p', { class: 'muted' }, 'Use the quick actions below for account checks. Plan your journey in the Plan tab.'),
      el('dl', { class: 'help-values' }, ...ACTIVITY_ACTIONS.flatMap((action) => [el('dt', {}, el('code', {}, action.command)), el('dd', {}, action.description)])),
      el('details', { class: 'command-syntax' }, el('summary', {}, 'All commands and booking syntax'), el('pre', {}, text)));
  }
  if (message.image && text === 'Browser window:') return el('div', { class: 'screenshot-caption' }, el('b', {}, 'Railway browser'), el('span', { class: 'ev-meta' }, 'Tap the screenshot to view it at full size.'));
  return null;
}
