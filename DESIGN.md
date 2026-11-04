# Design

## Visual Theme

Follows the RoleMatch site (rolematch.sajoki.com): soft grey-white canvas, white cards with a 1 px hairline ring and a soft lift shadow, large radii (28 px cards, 22 px inner tiles), a floating rounded header bar, ink-black pill buttons with white outlined pill secondaries, and solid pastel tiles holding ink text. Big medium-weight headings with tight tracking; tiny uppercase tracked labels inside tiles and stats.

Scene: a bright room at 07:58, phone in hand; or a laptop in the evening. Light surfaces keep SMS-reading and screen-reading in the same brightness range.

## Color

OKLCH tokens, neutrals tinted toward hue 285. Ink carries every action and selection (buttons, chosen day, class chips, fares, active filter, switches). Pastels carry meaning, and each booking stage owns one, used the same way everywhere: the next-action tile is filled with it, the stepper's current step and the Running badge's dot use it, the Activity working bar and section status dot use it. State words always accompany colour.

| Stage | Tile | Dot | Also used for |
|---|---|---|---|
| Armed (scheduled, waiting for 8:00 AM) | lilac | lilac-dot | plan header tile, "Booking planned" dot |
| Searching (preparing, polling, watching) | sun | sun-dot | opening-soon days, next-sale chip, brand mark |
| Holding seats (booking, reserved, passengers, confirming) | mint | mint-dot | seat chips, seats-found dots |
| Needs you (OTP, confirm, pay) | peach | peach-dot | urgent modal dot, Bookings tab dot |
| Ticket issued | lime | lime-dot | ticket tile, success dots, logged-in dot |
| Failed, browser off | rose | rose-dot | errors, destructive confirmations |
| Idle, cancelled | surface-2 grey | line grey | |

Status chips are white pills with a hairline ring and a coloured dot. Strategy: Full palette, each pastel with one job; ink does all the clicking.

## Typography

Hanken Grotesk (Google Fonts) for everything; system monospace only for typed commands, the ntfy topic and command help. Body 16 px, line-height 1.5. Page headings 36–44 px weight 500, tracking −0.04em; tile headings 28 px; big stat numbers 30 px weight 500. Labels inside tiles and stats are 11 px uppercase, weight 600, tracking 0.12em. Tabular numerals everywhere. Clock times are always 12-hour Bangladesh time ("2:55 PM", "8:00 AM BST"); countdowns stay `mm:ss`.

## Spacing and Layout

4 px base. Rhythm: 4, 8, 12, 16, 24, 32, 48. One screen at a time on every size: Plan and Bookings are pill tabs centred in the app bar, and Bookings opens by default when a job is active or right after scheduling. Content is a single column, max width 880 px; the app bar is wider, up to 72 rem. Breakpoints at 640 and 1024 px.

## Components

- Header: floating white pill bar (sticky, hairline + soft shadow, up to 72 rem wide) on a wrapper that fades the page out behind it. Brand, Plan/Bookings tabs (active tab is an ink pill) and connection status on one row at every size; below 640 px the brand shrinks to its mark. From 1024 px, the next-sale countdown sits on a small sun tile.
- Button: pills. Primary ink with a → on large CTAs; secondary white with a 20 % ink outline; quiet and danger are text pills. 44 px targets on primary actions.
- Input: 48 px, 14 px radius, hairline border, lilac focus ring. Steppers are pills with round grey ± buttons.
- Station picker: an input with a chevron and a floating white list, filtered as you type; the highlighted option is lilac.
- Plan status: one booking card per account above the Plan form, with the same head, stepper and action tile as Bookings while a job runs. A finished job shrinks to one line.
- Chips: outlined pills; selected classes turn ink with a sun preference number.
- Day strip: 72 px rounded tiles with a hairline ring; opening-soon days are sun, the chosen day is ink.
- Results: white rounded rows; fares are grey rounded tiles that go lilac on hover and ink when picked.
- Plan: white card with a lilac header tile, uppercase-labelled summary, passengers, accounts and switches.
- Booking card: account line with a status chip, large route title, stepper (done steps ink with a check, current step filled with the stage pastel and ringed in ink), then the next-action tile filled with the stage pastel. Watching shows three big stats (checks so far, last check, next check countdown). Activity and "Phone alerts and account" sit inside the card as a ringed panel and a grey panel. The account switcher (ink pill for the chosen account) appears only with two or more accounts; "Add account" sits beside the Bookings heading.
- Countdown: ink pill with `mm:ss`; turns rose near its deadline.
- Activity: ink pill for the active filter; collapsible sections with a status chip; vertical timeline of rows (time, pastel dot by event type, content); command replies on grey rounded panels; a pastel working bar in the stage colour; quick actions as outlined pills and a pill command line with an ink Send.
- Modal: white rounded dialog (hairline + lift) for every confirmation and urgent alert, never the browser confirm box. Title has a peach dot for alerts and a rose dot for destructive confirmations; the safe button has focus on destructive ones. Alerts also beep, blink the tab title and send a background notification.
- Toast: bottom-center ink pill, 4 s.

## Motion

150 to 220 ms, ease-out-quart. Only for state changes: step advance, chip select, toast enter/exit, countdown color flip. No page-load choreography. `prefers-reduced-motion` disables transitions.
