# Design

## Visual Theme

Light, paper-warm, spacious. One accent (plum) for primary actions, selection and live state; amber for countdowns that matter; green only for success. No dark mode. Modeled on flight-search products: wide search bar, result rows with price and availability right-aligned, a linear stepper for each booking.

Scene: a bright room at 07:58, phone in hand; or a laptop in the evening. Light surfaces keep SMS-reading and screen-reading in the same brightness range.

## Color

OKLCH tokens, all neutrals tinted toward the accent hue (330).

| Token | Value | Use |
|---|---|---|
| `--bg` | oklch(0.975 0.006 80) | page background (warm paper) |
| `--surface` | oklch(0.995 0.003 80) | cards, inputs |
| `--surface-2` | oklch(0.96 0.008 80) | rails, table headers, quiet panels |
| `--line` | oklch(0.90 0.01 80) | borders |
| `--text` | oklch(0.25 0.02 330) | body |
| `--muted` | oklch(0.52 0.02 330) | secondary text |
| `--accent` | oklch(0.46 0.14 330) | primary buttons, selection, links |
| `--accent-weak` | oklch(0.95 0.03 330) | selected backgrounds |
| `--amber` / `--amber-weak` | oklch(0.70 0.15 70) / oklch(0.96 0.05 80) | countdowns, holds, waiting |
| `--green` / `--green-weak` | oklch(0.55 0.13 150) / oklch(0.95 0.04 150) | success, seats held, paid |
| `--red` / `--red-weak` | oklch(0.55 0.18 25) / oklch(0.96 0.04 25) | errors, cancel |

Strategy: Restrained. Accent under 10 % of the surface.

## Typography

System sans: `-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif`. Tabular numerals for times, prices, countdowns. Scale (rem): 0.75, 0.8125, 0.875 (body), 1, 1.125, 1.375, 1.75. Weights 400, 500, 600. Line-height 1.45 body, 1.2 headings.

## Spacing and Layout

4 px base. Rhythm: 4, 8, 12, 16, 24, 32, 48. Page max width 1200 px. Desktop: two columns, search and results left (7/12), bookings right (5/12). Phone: tabs "Plan" and "Bookings"; the Bookings tab is default when any job is active.

## Components

- Button: 40 px tall (44 px on touch), radius 10 px. Primary (accent fill), secondary (surface + line), quiet (text only), danger (red text). States: hover (darken 6 %), focus ring 3 px accent at 35 %, disabled 50 %, loading (label swaps to progress text).
- Input/select: 44 px, radius 10 px, line border, focus ring same as button.
- Chips: 32 px pills; selectable chips show order number when ordered.
- Stepper: horizontal on desktop, vertical on phone; steps: Armed, Polling, Held, OTP, Confirm, Pay, Ticket. Current step accent, done steps green check, waiting steps muted.
- Countdown: amber pill with `mm:ss`, flips to red under 60 s.
- Result row: train name and number, depart → arrive with duration, then class pills with fare and seat count; clicking a class pill selects train and class.
- Activity: timeline list (time, text), not chat bubbles; user commands shown muted with a prompt glyph.
- Toast: bottom-center, 4 s, for errors and confirmations.

## Motion

150 to 220 ms, ease-out-quart. Only for state changes: step advance, chip select, toast enter/exit, countdown color flip. No page-load choreography. `prefers-reduced-motion` disables transitions.
