// "How to pick" fields in the plan form: which bogi to try first and which seats
// to prefer inside it. The server does the picking (src/server/seat-picker.ts).
import { COACH_PICKS, SEAT_PICKS, type CoachPick, type SeatPick } from '../shared/protocol.js';
import { el } from './components.js';

const COACH_OPTIONS: Record<CoachPick, { label: string; hint: string }> = {
  middle: { label: 'Middle first', hint: 'Middle bogis first. The first and last bogis are used only when the middle ones run out.' },
  'most-free': { label: 'Most free seats', hint: 'The bogi with the most free seats first, which gives the best chance of seats together.' },
  listed: { label: 'Railway order', hint: 'Bogis in the order the railway lists them.' },
  mine: { label: 'My bogis', hint: 'Your bogis first, in the order you type them. Others are used only when yours run out.' },
};

const SEAT_OPTIONS: Record<SeatPick, { label: string; hint: string }> = {
  together: { label: 'Together', hint: 'Side by side, then the same row across the aisle. Front rows first.' },
  window: { label: 'Window', hint: 'Window seats first. For more than one seat, a group that includes the window.' },
  aisle: { label: 'Aisle', hint: 'Aisle seats first. For more than one seat, a group that includes the aisle.' },
  'middle-rows': { label: 'Middle rows', hint: 'Rows near the middle of the bogi, away from the doors. Still together when possible.' },
};

export interface Picks { coachPick: CoachPick; seatPick: SeatPick; myCoaches: string[] }

/** Short text for the plan summary and the booking card. Old jobs have no picks and ran on the defaults. */
export function pickSummary(p: Partial<Picks>): string {
  const coach = p.coachPick ?? 'middle';
  const coachText = coach === 'mine' && p.myCoaches?.length ? `${p.myCoaches.join(', ')} first` : COACH_OPTIONS[coach].label;
  return `${coachText} · ${SEAT_OPTIONS[p.seatPick ?? 'together'].label}`;
}

/** One-of-many chips with a line under them explaining the current choice. */
function choiceField<T extends string>(label: string, values: readonly T[], options: Record<T, { label: string; hint: string }>, initial: T, onChange: (value: T) => void, extra?: HTMLElement): HTMLElement {
  const chips = el('div', { class: 'chips', role: 'radiogroup', 'aria-label': label });
  const hint = el('span', { class: 'field-hint' });
  const draw = (current: T) => {
    chips.replaceChildren(...values.map((value) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(value === current), class: `chip ${value === current ? 'is-on' : ''}`, onclick: () => { draw(value); onChange(value); } }, options[value].label)));
    hint.textContent = options[current].hint;
  };
  draw(initial);
  return el('div', { class: 'field' }, el('span', { text: label }), chips, extra, hint);
}

export class PickFields {
  readonly root: HTMLElement;
  private coachPick: CoachPick = 'middle';
  private seatPick: SeatPick = 'together';
  private readonly mine: HTMLInputElement;

  constructor(onChange: () => void) {
    this.mine = el('input', { class: 'input', placeholder: 'Bogi names, like UMA, CHA', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your bogis in order', hidden: true, oninput: onChange });
    this.root = el('div', { class: 'pick-fields' },
      choiceField('Bogi', COACH_PICKS, COACH_OPTIONS, this.coachPick, (v) => { this.coachPick = v; this.mine.hidden = v !== 'mine'; onChange(); }, this.mine),
      choiceField('Seats', SEAT_PICKS, SEAT_OPTIONS, this.seatPick, (v) => { this.seatPick = v; onChange(); }),
      el('span', { class: 'hint', text: 'If these seats are gone, the bot takes any free seat rather than lose the booking.' }));
  }

  get value(): Picks {
    const myCoaches = this.coachPick === 'mine' ? this.mine.value.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean) : [];
    return { coachPick: this.coachPick, seatPick: this.seatPick, myCoaches };
  }
}
