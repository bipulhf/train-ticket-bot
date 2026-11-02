// In-site modal for confirmations and urgent alerts, in place of the browser's
// confirm() box and system-only notifications. One shared <dialog>; a newer
// request replaces an open one, which then resolves as dismissed.
import { el } from './components.js';

export interface DialogAction {
  label: string;
  kind?: 'primary' | 'danger' | 'plain';
  /** Opens in a new tab instead of running code. */
  href?: string;
  run?: () => void;
}

interface DialogSpec {
  title: string;
  text: string;
  tone?: '' | 'warn' | 'danger';
  actions: DialogAction[];
  dismissLabel: string;
  /** Put focus on the dismiss button, for destructive confirmations. */
  focusDismiss?: boolean;
}

let dialog: HTMLDialogElement | null = null;
let settle: ((chosen: number) => void) | null = null;

function ensureDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  dialog = el('dialog', { class: 'modal', 'aria-labelledby': 'modal-title', 'aria-describedby': 'modal-text' });
  dialog.addEventListener('close', () => finish(-1));
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog?.close(); });
  document.body.append(dialog);
  return dialog;
}

function finish(chosen: number): void {
  const done = settle;
  settle = null;
  done?.(chosen);
}

/** Shows the modal; resolves with the chosen action's index, or -1 when dismissed. */
function show(spec: DialogSpec): Promise<number> {
  const dlg = ensureDialog();
  finish(-1);
  const close = (i: number) => { finish(i); dlg.close(); };
  const dismiss = el('button', { class: 'btn', type: 'button', onclick: () => close(-1) }, spec.dismissLabel);
  const buttons = spec.actions.map((a, i) => {
    const cls = `btn ${a.kind === 'primary' ? 'btn-primary' : a.kind === 'danger' ? 'btn-solid-danger' : ''}`;
    return a.href
      ? el('a', { class: cls, href: a.href, target: '_blank', rel: 'noopener', onclick: () => { a.run?.(); close(i); } }, a.label)
      : el('button', { class: cls, type: 'button', onclick: () => { a.run?.(); close(i); } }, a.label);
  });
  dlg.dataset['tone'] = spec.tone ?? '';
  dlg.replaceChildren(
    el('h3', { id: 'modal-title', text: spec.title }),
    el('p', { id: 'modal-text', class: 'modal-text', text: spec.text }),
    el('div', { class: 'modal-actions' }, dismiss, ...buttons));
  const result = new Promise<number>((resolve) => { settle = resolve; });
  if (!dlg.open) dlg.showModal();
  (spec.focusDismiss ? dismiss : buttons[0] ?? dismiss).focus();
  return result;
}

/** Yes/no question; resolves true only when the confirm button is pressed. */
export async function confirmDialog(opts: { title: string; text: string; confirm: string; cancel: string; danger?: boolean }): Promise<boolean> {
  const chosen = await show({
    title: opts.title, text: opts.text, tone: opts.danger ? 'danger' : '',
    actions: [{ label: opts.confirm, kind: opts.danger ? 'danger' : 'primary' }],
    dismissLabel: opts.cancel, focusDismiss: opts.danger === true,
  });
  return chosen === 0;
}

/** Something needs the owner now; actions take them to it. */
export function alertDialog(opts: { title: string; text: string; actions: DialogAction[]; dismiss?: string }): void {
  void show({ title: opts.title, text: opts.text, tone: 'warn', actions: opts.actions, dismissLabel: opts.dismiss ?? 'Later' });
}
