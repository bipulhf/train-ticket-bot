// Station field: a text input with the app's own suggestion list. Typing a name
// off the list stays allowed, because the list can fail to load and the railway
// search is the final judge of a spelling.
import { el } from './components.js';

export class StationPicker {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly list: HTMLUListElement;
  private stations: string[] = [];
  private shown: string[] = [];
  private active = -1;
  private freshFocus = false;

  constructor(id: string, placeholder: string, private readonly onChange: (value: string) => void) {
    this.list = el('ul', { class: 'station-list', id: `${id}-list`, role: 'listbox', hidden: true,
      // Keep focus in the input so choosing an option does not count as leaving the field.
      onmousedown: (e) => e.preventDefault() });
    this.input = el('input', { class: 'input', id, placeholder, autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': this.list.id,
      onfocus: () => { this.freshFocus = true; this.input.select(); this.open(false); },
      // The mouse press that focused the input also dropped the selection, so restore it once.
      onclick: () => { if (this.freshFocus) this.input.select(); this.freshFocus = false; if (this.list.hidden) this.open(false); },
      onblur: () => { this.adoptExactMatch(); this.close(); },
      oninput: () => { this.onChange(this.value); this.open(true); },
      onkeydown: (e) => this.onKey(e as KeyboardEvent) });
    this.root = el('div', { class: 'station' }, this.input, this.list);
  }

  get value(): string { return this.input.value.trim(); }
  set value(v: string) { this.input.value = v; }

  setStations(names: string[]): void {
    this.stations = [...names].sort((a, b) => a.localeCompare(b));
    if (document.activeElement === this.input) this.open(false);
  }

  /** Show the list. A field that was only clicked lists everything, so its current value does not hide the rest. */
  private open(typed: boolean): void {
    if (!this.stations.length) return;
    const q = typed ? this.value.toLowerCase() : '';
    const has = (s: string) => s.toLowerCase().includes(q);
    const starts = (s: string) => s.toLowerCase().startsWith(q);
    this.shown = q ? [...this.stations.filter(starts), ...this.stations.filter((s) => has(s) && !starts(s))] : this.stations;
    this.active = q ? (this.shown.length ? 0 : -1) : this.shown.indexOf(this.value);
    this.list.replaceChildren(...this.shown.map((name, i) =>
      el('li', { class: `station-option ${name === this.value ? 'is-current' : ''}`, id: `${this.list.id}-${i}`, role: 'option', text: name, onclick: () => this.choose(name) })));
    if (!this.shown.length) this.list.append(el('li', { class: 'station-empty', text: 'No station matches' }));
    this.list.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');
    this.list.scrollTop = 0;
    this.markActive();
  }

  private close(): void {
    this.list.hidden = true;
    this.active = -1;
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
  }

  private choose(name: string): void {
    this.input.value = name;
    this.onChange(name);
    this.close();
  }

  /** A name typed in the wrong case still means that station; store the railway's spelling. */
  private adoptExactMatch(): void {
    const match = this.stations.find((s) => s.toLowerCase() === this.value.toLowerCase());
    if (match && match !== this.input.value) this.choose(match);
  }

  private markActive(): void {
    for (const [i, option] of [...this.list.children].entries()) {
      option.classList.toggle('is-active', i === this.active);
      option.setAttribute('aria-selected', String(i === this.active));
    }
    const current = this.list.children[this.active] as HTMLElement | undefined;
    if (!current || this.active < 0) { this.input.removeAttribute('aria-activedescendant'); return; }
    this.input.setAttribute('aria-activedescendant', current.id);
    // Scroll only the list: scrollIntoView would also move the page.
    if (current.offsetTop < this.list.scrollTop) this.list.scrollTop = current.offsetTop;
    else if (current.offsetTop + current.offsetHeight > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = current.offsetTop + current.offsetHeight - this.list.clientHeight;
  }

  private onKey(e: KeyboardEvent): void {
    const isOpen = !this.list.hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) { this.open(false); return; }
      if (!this.shown.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      this.active = this.active < 0 && step < 0 ? this.shown.length - 1 : (this.active + step + this.shown.length) % this.shown.length;
      this.markActive();
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      this.close();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && isOpen) {
      const name = this.shown[this.active];
      // Enter with nothing highlighted falls through and submits the search form.
      if (name !== undefined) { if (e.key === 'Enter') e.preventDefault(); this.choose(name); } else this.close();
    }
  }
}
