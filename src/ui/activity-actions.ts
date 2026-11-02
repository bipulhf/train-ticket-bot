import { el } from './components.js';

export const ACTIVITY_ACTIONS = [
  { command: 'status', label: 'Status', description: 'Check this account’s browser, session and booking.', icon: '<path d="M3 12h4l3-7 4 14 3-7h4"/>' },
  { command: 'history', label: 'Purchases', description: 'Load recent railway purchases for this account.', icon: '<path d="M3 11a9 9 0 1 1 3 8M3 4v7h7m2-4v5l3 2"/>' },
  { command: 'screenshot', label: 'Screenshot', description: 'Take a screenshot of this account’s railway browser.', icon: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4M3 8h18"/>' },
  { command: 'login', label: 'Log in again', description: 'Log in to the railway using this account’s saved details.', icon: '<path d="M14 3h5v18h-5M3 12h12m-4-4 4 4-4 4"/>' },
  { command: 'help', label: 'Help', description: 'Show available commands and what each one does.', icon: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01"/>' },
] as const;

export function activityAction(command: string, label: string, description: string, send: (command: string) => Promise<unknown>, icon = ''): HTMLButtonElement {
  const button = el('button', {
    class: 'activity-action', type: 'button', title: description, 'data-cmd': command.split(' ')[0],
    onclick: async () => {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      try { await send(command); }
      finally { button.disabled = false; button.removeAttribute('aria-busy'); }
    },
  }, icon ? el('span', { class: 'action-icon', 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>` }) : null, label);
  return button;
}
