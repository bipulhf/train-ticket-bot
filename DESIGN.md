# Design

## Visual Theme

Near-white canvas, ink-black pill buttons, and solid pastel tiles (sun, lilac, peach, teal, lime) in the spirit of rolematch.sajoki.com. A compact welcome uses large black type and a lilac highlight; three tiles explain planning, opening and payment. The trip planner has a lilac surface. Each booking stage has a named colour and an explicit state label. Flight-search structure: wide search card, result rows with price and seats, linear stepper per booking.

Scene: a bright room at 07:58, phone in hand; or a laptop in the evening. Light surfaces keep SMS-reading and screen-reading in the same brightness range.

## Color

OKLCH tokens, all neutrals tinted toward the accent hue (330).

| Token | Value | Use |
|---|---|---|
| `--bg` / `--surface` / `--surface-2` | oklch(0.991 0.003 290) / oklch(0.999 0.001 290) / #f3f3f5 | canvas, cards, quiet fills |
| `--line` / `--line-strong` | #e4e4e6 / #d7d7da | hairlines, input borders |
| `--ink` / `--muted` | #16151b / #5a5963 | text, primary buttons, selected states |
| `--violet` / `--violet-soft` / `--violet-ink` / `--lilac` | #9964e5 / #f1eaff / #6a34ab / #e3d6fe | focus ring, links, armed stage, plan header |
| `--teal` / `--teal-soft` / `--teal-ink` | #17b6a8 / #d9f6f1 / #00605c | seats held, done steps, on-sale days |
| `--sun` | #fbe584 | planning guide, release countdown, polling and OTP stages, opening-soon days |
| `--amber` / `--amber-soft` / `--amber-ink` | #f5ae39 / #fff0d5 / #834b14 | needs-you badges and account attention ring |
| `--peach` / `--coral` / `--coral-soft` / `--coral-ink` | #fb9167 / #f56f57 / #ffe9e4 / #a52c18 | confirm stage, payment stage, errors, attention dot |
| `--lime` / `--lime-soft` / `--lime-ink` | #a7db58 / #e8f9d5 / #365f19 | ticket issued |

Strategy: Full palette. Each color has one named job; ink carries all primary actions so the pastels never compete for the click.

## Typography

Hanken Grotesk (Google Fonts) for everything, JetBrains Mono for times, prices, seat numbers, countdowns and commands. System sans fallback. Tabular numerals for times, prices and countdowns. Body is 1rem with 1.5 line-height; labels and metadata use 0.8125–0.875rem. Welcome headings are 2.75rem on phones and 3.75rem on desktops. Weights 400, 500, 600 and 700.

## Spacing and Layout

4 px base. Rhythm: 4, 8, 12, 16, 24, 32, 48. Page max width 1280 px. Mobile-first breakpoints at 640, 768, 1024 and 1280 px; the navigation centres at 1328 px to retain 24 px side gutters. From 1024 px, search and results use 7/12 of the workspace and bookings use 5/12. Narrower screens use Plan and Bookings tabs; Bookings opens by default when a job is active. The welcome area is hidden on the narrow Bookings view so the next action appears sooner.

## Components

- Button: minimum 44 px target. Primary actions use ink pills; account actions use rounded rectangles with labelled SVG icons. Visible keyboard focus, hover, disabled and pending states.
- Input/select: 52 px, radius 10 px, line border, violet focus ring.
- Chips: minimum 44 px pills; selected classes show their preference order.
- Stepper: horizontal on all sizes, with wrapping labels; steps: Armed, Polling, Held, OTP, Confirm, Pay, Ticket. Current step ink with lilac ring, completed steps teal with a dark check, waiting steps muted.
- Countdown: ink pill with `mm:ss`, switches to a coral warning near its deadline.
- Result row: train name and number, depart → arrive with duration, then class pills with fare and seat count; clicking a class pill selects train and class.
- Activity: timeline with structured milestones, formatted status checks, purchase rows and expandable command help. Paid purchases offer a ticket-fetch action. Account action buttons have descriptive labels and show a pending state while submitting; custom commands retain keyboard history.
- Next action: OTP entry and payment links precede fare details. Idle accounts explain how to start a booking.
- Toast: bottom-center, 4 s, for errors and confirmations.

## Motion

150 to 220 ms, ease-out-quart. Only for state changes: step advance, chip select, toast enter/exit, countdown color flip. No page-load choreography. `prefers-reduced-motion` disables transitions.
