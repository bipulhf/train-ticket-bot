# BD Railway e-ticket booking bot — plan v1 (2026-10-08, after live recon)

Status: **implemented** (see README.md for usage). Flow verified end-to-end with a real purchase (PNR 6AC69E37A18E5). This file is the design record; README is the operating manual.

## 0. Decisions (from owner)

- Own web UI, one chat box per account, accounts run in parallel. No WhatsApp.
- Sale opens 08:00 Bangladesh time, tickets 10 days ahead.
- Server in Bangladesh, one public IP. No proxies, no extra IPs.
- bKash only; each account has its own bKash wallet. OTP and PIN relayed live through the UI; PIN never persisted.
- Seats: adjacent first, else scattered; any coach; seat classes given as ordered preference list.
- Passenger names: any Bangladeshi names. Owner's account name is prefilled anyway.
- Owner logs in manually once a day if needed (but see 2.1: bot can log in itself).

## 1. Hard facts from recon (all captured in `recon-out/ext-api.jsonl`)

### 1.1 Anti-bot

- Cloudflare Turnstile everywhere that matters: visible checkbox on login, invisible widget on search-result page. Token is sent as `cft_response` (login body, `seat-layout` query) and as `action_token` (`reserve-seat` body). Fresh token minted after each use.
- Turnstile **fails** in Playwright/CDP-driven Chromium and Chrome, headless or headed ("Verification failed").
- Turnstile **auto-passes** in a plain Chromium launched directly with `--load-extension` (no CDP). Even login passed without clicking the checkbox.
- `X-Action-Token`: server returns one in the `x-action-token` response header of `seat-layout` and every `reserve-seat`; client echoes the latest on the next `reserve-seat`/`release-seat`. Sequential → reserves for one account are serial.
- Rate limit: HTTP 429, "You are requesting too frequently. Please wait and try after some time." Keyed by IP and/or `X-Device-Id`. Limits not yet measured.

### 1.2 Session

- Login JWT valid **12 hours** (nbf → exp). Login at 20:00 expires 08:00. Bot logs in itself at ~07:40, or owner logs in after 20:00.
- Identity = localStorage `token` + `uudid` (FingerprintJS visitor id, `X-Device-Id`) + `ssdk` (`X-Device-Key`, server-issued). One Chromium profile per account keeps all three.

### 1.3 Booking flow (verified live)

| # | UI | API | Notes |
|---|---|---|---|
| 1 | search URL `/booking/train/search?fromcity=Dhaka&tocity=Joydebpur&doj=09-Oct-2026&class=SHOVAN` | `GET /bookings/search-trips-v2` | per train: `seat_types[]` with `trip_id`, `trip_route_id`, `fare`, `vat_amount`, `seat_counts.online`. Before 08:00 the target date returns trains with 0 or is absent (to verify at a real opening). |
| 2 | "BOOK NOW" button in the seat-type block (disabled until Turnstile token exists) | `GET /bookings/seat-layout?trip_id&trip_route_id&cft_response` | `data.seatLayout[]` coaches: `floor_name`, `seat_floor`, `layout` = rows × 6 cells, aisle at index 3 (3+2). Cell: `ticket_id`, `seat_number`, `seat_availability` (1 = free), `isHidden`. Response header `x-action-token`. |
| 3 | coach `<select>` (options "CHA - 11 Seat(s)"), then click `[ticketid] button.btn-seat.seat-available` | `PATCH /bookings/reserve-seat` body `{ticket_id, route_id, extras:{seat_number, trip_number, origin_name, destination_name}, action_token}` + header `X-Action-Token` | "Reserved successfully!" Button gains `seat-selected`. **Hold = 300 s** from first reserve (`sessionStorage.booking_continued_on`). Max 4 seats. |
| 4 | "CONTINUE PURCHASE" | `POST /bookings/passenger-details` `{trip_id, trip_route_id, ticket_ids}` | response "Otp is sent". 4-digit SMS OTP to account mobile. UI: 4 `input[type=number]` + "Verify". Resend after 90 s, max 2. |
| 5 | enter OTP, "Verify" | `POST /bookings/verify-otp` `{trip_id, trip_route_id, ticket_ids, otp}` | "otp verified". |
| 6 | passenger form: `#pType0` (Adult/Child), `#pname0` (max 25), `#pmobile`, `#pemail` prefilled; payment tiles `div.payment-icon-holder.bkash` toggle class `selected_box`; "PROCEED TO PAYMENT" | `PATCH /bookings/confirm` (body: `is_bkash_online:true`, `boarding_point_id`, `pname[]`, `passengerType[]`, `gender[]`, `ticket_ids`, `trip_id`, `trip_route_id`, contact) | "Ticket booking is confirmed!", `redirectUrl` → `https://train-pay.shohoz.com/bkash/<id>`. Page timer says 15 min to pay. |
| 7 | **Owner pays manually on phone.** Bot's Chromium blocks navigation to `train-pay.shohoz.com` (declarativeNetRequest), reads `redirectUrl` from the confirm response and shows it in the UI. Link worked first-open on the phone; a reloaded link shows `#error=invalid payment id`, so never open it from the bot. Page asks geolocation permission. | — | Verified 2026-10-08: paid 65 BDT, ticket issued. |
| 8 | after pay the phone browser lands on eticket "Ticket booking unsuccessful … unknown errors" because that browser has no session. **Ignore it**; truth is server-side. | `GET /purchase-history` → `[{order_id, pnr, order_status:1, trip_number, journey_date}]`; `GET /trips-v2/<order_id>` → `pdf_url` (public S3 link), seats, fare | Bot polls purchase-history every 5 s after handing over the link, then downloads `pdf_url` and shows it. |

### 1.4 Account-level locks

- After step 6, an **unpaid confirmed booking locks the account**: `seat-layout` returns 422 "Sorry! Your purchase process is on-going. Please try again after N minute." for the rest of the 15-minute window. A failed payment therefore costs the whole race. Never confirm until the owner is at the UI ready for bKash OTP/PIN.
- Handshake: `max_ticket_per_order` 4. ToS: 2 transactions/day per account. Eid: 1 transaction.
- Fare example: SHOVAN 45 + service charge 20 = 65 BDT.

## 2. Architecture

```
server (BD VM, one IP)
├── coordinator/   Node 24 + TypeScript. WebSocket hub for extensions, job state machines,
│                  SQLite, web UI (one chat panel per account), NTP/server-clock sync.
├── profiles/<account>/   one Chromium user-data-dir per account (token, uudid, ssdk, geolocation grant)
└── chromium launched per account: plain binary, --load-extension=ext/, headed on Xvfb (or headless=new if Turnstile still passes — to test)

ext/ (MV3, unpacked)
├── background.js  WebSocket to coordinator, keepalive via chrome.alarms (SW dies after 30 s idle otherwise), tab routing
├── bridge.js      isolated world: eval-free DOM commands (dom/fill/click), frame targeting by URL regex
└── page.js        main world: fetch/XHR tap for railspaapi logging, eval for dev
```

### 2.1 Why this shape

- Turnstile forces a real browser. Extension in a non-automated Chromium is the only thing that passed. Playwright is out for the hot path.
- Bot drives the site's own Angular UI (clicks), so Turnstile token minting and the `X-Action-Token` chain are handled by the site's code. Fewer things to break when they change payloads.
- Speed: DOM click → PATCH is ~ms. Measured reserve round trip ≈ 1 s including UI update.
- Login can be automated too (Turnstile passed on login). Keep "owner logs in manually" as fallback: owner pastes mobile/password once; bot logs in at 07:40 if token expires before 08:00.

### 2.2 Per-account isolation on one IP

- Each account: own Chromium profile → own `uudid`/`ssdk`. Same IP for all. Unknown whether IP-level 429 trips with N accounts polling. Measure (section 5). Default: 2 accounts in parallel, add more only after measurement.

## 3. Job timeline (per account, BST)

| T | Action |
|---|---|
| day before | Owner enters target in that account's chat: route, date, class list, seat count, passenger names/types, bKash wallet. Bot validates stations and shows trains on the same route for a past date. |
| 07:30 | Launch Chromium for the account if not running. Check token expiry; log in if needed (owner may need to click Turnstile if it ever goes interactive; UI shows a live screenshot). |
| 07:55 | Open search URL for target date. Confirm Turnstile token present ("BOOK NOW" enabled). |
| 07:59:58 | Start polling: re-run search every 500 ms ±100 (API call from page context or UI "MODIFY SEARCH"); stop when target train + class shows `online > 0`. Cap 90 s, then back off to 3 s for 5 min. |
| T0 | Click BOOK NOW → layout. Pick coach with most free seats matching preference. Compute candidate list (section 4). |
| T0+ | Click seats serially; wait for `seat-selected` or error per click; on failure take next candidate. Max 3 layout re-reads. |
| T0+~3 s | N seats held. UI: "Reserved CHA-21, CHA-22 …". Click CONTINUE PURCHASE → OTP SMS. UI prompt "Enter 4-digit OTP". Hold timer shown (300 s). |
| +OTP | Verify, fill names/types, select bKash, **wait for owner "go"** (because confirm locks the account for 15 min), PROCEED TO PAYMENT. |
| pay | UI shows bKash link (and QR for phone). Owner pays on phone. Bot never loads the link. |
| done | Poll `purchase-history` until new `order_id` appears, fetch `trips-v2/<order_id>`, download `pdf_url`, show in UI. |
| fail | If payment fails: account locked ~15 min; UI tells owner, offers retry with other account. |

## 4. Seat selection

- Input: coach layouts (rows × 6, aisle index 3). Free = `seat_availability === 1`.
- Rank: (a) N adjacent in one row segment (cols 0-2 or 4-5), (b) N in the same row across aisle, (c) any N in the same coach, (d) spread across coaches. Within rank, prefer coach with more free seats (less contention), lower seat numbers.
- Candidates = 3 × N so conflicts don't stall.
- Class fallback: owner's ordered list; each class has its own `trip_route_id`, so fallback means going back and clicking BOOK NOW on the next class.

## 5. Measurements still needed

1. Rate limits for search polling: 2 req/s and 5 req/s from one profile; then two profiles on the same IP. Record 429 timing and any `Retry-After`.
2. What search returns before 08:00 for the just-opening date (empty list vs zero counts).
3. Whether the bKash link stays valid if opened a few minutes after confirm (owner on phone), and whether a second open works after a failed attempt.
4. Whether `headless=new` Chromium with extension still passes Turnstile (saves Xvfb on the server).
5. Login Turnstile behaviour over many days (stays invisible or starts demanding a click).

## 6. Build order

1. Convert `tools/ext` into `ext/` proper: commands `login`, `search`, `layout`, `pick-seats`, `continue`, `otp`, `passengers`, `confirm`, `pay-bkash`, each returning structured results; no eval in production.
2. Coordinator in TypeScript: account registry, Chromium launcher (profile per account), job state machine, SQLite event log.
3. Web UI: one chat panel per account, prompts for OTP/PIN, live step log, screenshot button.
4. Scheduler with server-clock offset; dry run on a quiet date (reserve → release).
5. Rate-limit measurement script; set polling intervals.
6. Two-account parallel rehearsal at a real 08:00 opening on a low-demand route.
7. Ops: systemd units, log rotation, profile backup.

## 7. Risks

- Turnstile policy change (interactive challenge at 08:00) → UI must show screenshot and relay a click; still a real browser so it should pass.
- 15-minute account lock after confirm → confirm only with owner present.
- Service worker idle death → chrome.alarms keepalive + coordinator pings (done in dev ext).
- Payment page changes → selectors isolated in one module, screenshot on failure, owner can finish by hand in the same window.
- Shared IP 429 → measure, cap parallel accounts.
