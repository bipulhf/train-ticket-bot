# Design

## Visual Theme

Quiet and organised. Tinted near-white canvas, white panels with one hairline border, ink pills for primary actions. No hero, no decorative tiles: the page opens straight on the trip planner and the bookings. Colour appears only where it carries state (on sale, held, needs you, failed). Flight-search structure: search panel, result rows with price and seats, linear stepper per booking.

Scene: a bright room at 07:58, phone in hand; or a laptop in the evening. Light surfaces keep SMS-reading and screen-reading in the same brightness range.

## Color

OKLCH tokens, neutrals tinted toward hue 285.

| Token | Use |
|---|---|
| `--bg` / `--surface` / `--surface-2` | canvas and footers, panels, quiet fills (idle next-action box, selected filter) |
| `--line` / `--line-strong` | hairlines, input and chip borders |
| `--ink` / `--muted` / `--on-ink` | text, primary buttons, selected states; secondary text |
| `--accent` / `--accent-soft` | focus ring, links, "in progress" pill, current-step halo |
| `--ok` / `--ok-soft` / `--ok-dot` | on sale, seats held, done steps, ticket |
| `--warn` / `--warn-soft` / `--warn-dot` | needs you: OTP, confirm and pay boxes, account attention ring |
| `--bad` / `--bad-soft` / `--bad-dot` | errors, failed booking, countdown near deadline |

Strategy: Restrained. Neutrals plus ink do the work; the three state colours each have one job and never decorate.

## Typography

Hanken Grotesk (Google Fonts) for everything, JetBrains Mono for times, prices, seat numbers, countdowns and commands. System sans fallback. Tabular numerals for times, prices and countdowns. Clock times are always 12-hour Bangladesh time ("2:55 PM", "8:00 AM BST"); durations and countdowns stay `mm:ss`. Body is 1rem with 1.5 line-height; labels and metadata use 0.8125–0.875rem. Section headings are 1.25rem. Weights 400, 500, 600 and 700.

## Spacing and Layout

4 px base. Rhythm: 4, 8, 12, 16, 24, 32, 48. One screen at a time on every size: Plan and Bookings are tabs in the app bar (centred from 640 px), and Bookings opens by default when a job is active or right after scheduling. Content is a single column, max width 960 px; the app bar aligns to the same width. Breakpoints at 640 and 1024 px.

## Components

- Button: minimum 44 px target on primary actions (36 px for compact secondary buttons). Ink pills for primary, outlined pills for secondary. Visible focus, hover, disabled and pending states.
- Input/select: 48 px, radius 10 px, line border, accent focus ring.
- Chips: pills; selected classes are ink with their preference order.
- Stepper: horizontal; steps Armed, Polling, Seats held, OTP, Confirm, Pay, Ticket. Current step ink with accent halo, completed steps teal, waiting steps hollow.
- Countdown: ink pill with `mm:ss`, switches to a red warning near its deadline.
- Result row: train and times on the left, outlined fare buttons on the right; the picked fare turns ink.
- Booking card: header (account, one login pill), trip line, stepper, next-action box, Activity, then "Phone alerts and account" folded at the bottom (ntfy topic, test, remove).
- Next action: neutral grey box; amber tint only when the owner must act (OTP, confirm, pay); teal when done, red when failed.
- Activity: small text filters (All, Needs you, Milestones, Errors); one collapsible section per booking with outcome pill and start time; inside, a vertical timeline of rows (24 h time, state dot with glyph, content). Command replies such as status, purchases and help render as bordered boxes. Footer holds compact quick actions (Status, Purchases, Screenshot, Log in again, Help) and a command line with history.
- Live state: whenever the bot works on its own (armed, polling, watching, holding, confirming) the next-action box shows a pulsing "Running" or "Armed" badge, the account chip gets a pulsing dot, the Bookings tab dot pulses violet (red when a booking needs you), and the current Activity section's "In progress" pill pulses. Watch jobs show checks done, last check time and a ticking countdown to the next check.
- Modal: one in-site dialog for every confirmation and urgent alert (never the browser's confirm box). Title, one plain sentence, dismiss button left of the action. Destructive confirmations (cancel booking, remove account) use a solid red action, a red top edge and focus the safe button. Alerts (OTP needed, check and confirm, pay with bKash, Cloudflare click) use an amber top edge and an action that jumps to the step; they also beep, blink the tab title and send a system notification when the page is in the background.
- Toast: bottom-center, 4 s, for errors and confirmations.

## Motion

150 to 220 ms, ease-out-quart. Only for state changes: step advance, chip select, toast enter/exit, countdown color flip. No page-load choreography. `prefers-reduced-motion` disables transitions.
