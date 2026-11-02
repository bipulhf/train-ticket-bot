// Add-account form in an in-site modal, opened from the Plan tab or the Bookings tab
// without leaving the current view.
import { api } from './api.js';
import { el, toast } from './components.js';

let dialog: HTMLDialogElement | null = null;

function build(): HTMLDialogElement {
  const f = (ph: string, type = 'text', cls = '') => el('input', { class: `input ${cls}`, placeholder: ph, type, autocomplete: 'off' });
  const label = f('Label shown in the rail, e.g. Mum'), mobile = f('Railway account mobile 01XXXXXXXXX', 'tel'), password = f('Railway account password', 'password'), wallet = f('bKash wallet for this account (optional)', 'tel'), names = f('Default passenger names, comma separated', 'text', 'full');
  const inputs = [label, mobile, password, wallet, names];
  // Errors stay inside the modal; the page toast sits under the backdrop.
  const error = el('p', { class: 'add-error full', role: 'alert', hidden: true });
  const dlg = el('dialog', { class: 'modal modal-wide', 'aria-labelledby': 'add-title' });
  const btn = el('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    btn.disabled = true;
    error.hidden = true;
    try {
      await api('/api/accounts', { method: 'POST', body: JSON.stringify({ label: label.value, mobile: mobile.value, password: password.value, bkashWallet: wallet.value, passengers: names.value.split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, type: 'adult' })) }) });
      inputs.forEach((i) => { i.value = ''; });
      dlg.close();
      toast('Account added, its browser is starting.');
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    } finally { btn.disabled = false; }
  } }, 'Add account');
  dlg.append(
    el('div', { class: 'add-head' }, el('h3', { id: 'add-title', text: 'Add an account' }), el('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => dlg.close() }, 'Close')),
    el('div', { class: 'add-form' }, ...inputs, error, el('div', { class: 'full row-actions' }, btn, el('small', { text: 'Each account runs its own browser and books on its own. Up to 4 seats per account per order.' }))));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  return dlg;
}

/** Opens the add-account modal with the cursor in its first field. */
export function openAddAccount(): void {
  dialog ??= build();
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input')?.focus();
}
