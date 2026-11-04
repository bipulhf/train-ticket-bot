# Train Bot

A self-hosted booking assistant for [Bangladesh Railway](https://eticket.railway.gov.bd/). Plan a journey, schedule the bot for the 08:00 ticket release, then enter your SMS code and pay with bKash on your phone.

The Node coordinator launches one Chromium browser per railway account. A small extension drives the railway website and reports responses back to the coordinator. The web UI shows your trip plan, booking progress, live countdowns and the next action for each account.

## UI preview

The interface takes its colourful direction from [RoleMatch](https://rolematch.sajoki.com/en): Hanken Grotesk typography, a light canvas, black pill buttons and solid lilac, yellow, coral and mint panels. Booking states keep their labels as well as their colours.

These screenshots show the actual application with fictional accounts and sample responses. Prices, availability, payment links and ticket details are illustrative.

### Desktop booking desk

Plan a trip and follow bookings side by side. Choose stations, a journey date, passengers and classes in preference order, then pick a train or let the bot take the first one with seats.

![Desktop booking desk with a lilac trip planner, train results, booking progress and a yellow OTP panel](docs/screenshots/desktop.png)

### Phone layout

Switch between Plan and Bookings. Active bookings open the Bookings tab by default. The welcome area clears away on that tab, and OTP entry appears before the fare details.

<p>
  <img src="docs/screenshots/mobile-plan.png" width="340" alt="Phone trip planner with station fields, journey dates and ordered class preferences">
  <img src="docs/screenshots/mobile-booking.png" width="340" alt="Phone booking progress with four OTP boxes and a live seat-hold countdown">
</p>

### Payment and ticket

The coral panel puts the bKash payment button and deadline together. After payment, the green ticket panel shows the PNR, seats, order and PDF link.

<p>
  <img src="docs/screenshots/payment.png" width="380" alt="Coral payment panel showing the bKash link, countdown and fare breakdown">
  <img src="docs/screenshots/ticket.png" width="380" alt="Green ticket panel showing the PNR, reserved seats and Open ticket PDF button">
</p>

### Activity and account actions

Activity shows booking milestones and command responses. Use **Check status**, **View purchases**, **View browser**, **Log in again** or **Command guide** for the selected account. Status checks render labelled browser, extension, session and booking details. Purchase history includes a **Get ticket PDF** action for paid orders. The custom command field still accepts the commands below, with Up/Down history navigation.

![Activity panel with a formatted account status response and descriptive account action buttons](docs/screenshots/activity.png)

## Requirements

- Node 24+
- A **Chromium** build (not branded Google Chrome; Chrome 137+ ignores `--load-extension`). `npm run install-browser` downloads one.
- A display for the browser: your desktop locally, or Xvfb on a server (the Docker image includes it). Turnstile passed in headed mode in testing; headless is untested and off by default.
- Your own eticket account(s). Each account is limited by the site to 4 seats per order and 2 transactions per day.

## Local setup

```bash
npm install
npm run build
npm run install-browser          # downloads Chromium into ~/.cache/ms-playwright
mkdir -p data
cp config.example.json data/config.json   # edit: accounts, passwords, passengers
npm start                        # UI on http://127.0.0.1:3000
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Two sides:

- **Plan a trip** (left, or the Plan tab on a phone): From/To with station autocomplete, date, adults/children, class preference chips clicked in the order you would accept. "Search trains" lists every train on the route with fare and online seats per class; click a fare to pin that train and class. "Your plan" shows the sale-opening countdown, passenger names, which accounts will book, and the schedule button.
- **Bookings** (right, or the Bookings tab): select an account to see its progress through Armed, Polling, Seats held, OTP, Confirm, Pay and Ticket. The card puts the next action first: OTP entry, final confirmation, payment or the ticket PDF. Activity below has filters, day dividers, relative times, account actions and a custom command field.

Deep link to prefill a search: `/?from=Dhaka&to=Rajshahi&date=2026-10-18&class=SNIGDHA,S_CHAIR&seats=2`.

## Commands (chat)

```
book from=Dhaka to=Rajshahi date=18-Oct-2026 class=SNIGDHA,S_CHAIR seats=2 [train="SILK CITY"] [names="A,B"] [child=0] [coach=middle] [seat=together] [autogo] [now] [watch]
search from=Dhaka to=Joydebpur date=09-Oct-2026 class=S_CHAIR
otp 1234      go      resend      cancel      status      notify      login      screenshot      history      ticket <orderId>
browser start|stop|restart
```

`book` schedules the job: 5 minutes before 08:00 BST, at 07:55 (ten days before the journey), the bot logs out, logs in again with the saved password, opens the search page and arms itself; 3 seconds before opening it polls the search API every 500 ms. The moment the train shows online seats in the first class you listed that has any, it clicks BOOK NOW, picks seats (see "Choosing bogi and seats"), reserves them one by one, clicks CONTINUE PURCHASE and asks you for the SMS OTP in the chat. After the OTP it fills passenger names and shows the fare. Reply `go` and it confirms the booking and posts a one-time bKash link. Pay on your phone within 15 minutes. The bot polls your purchase history, downloads the PDF and posts it in the chat.

`now` books immediately (date already open). `autogo` skips the `go` confirmation.

`watch` is for trains that are already sold out. The bot searches every 30 seconds (±20% jitter, so several accounts on one IP do not search in lockstep) from now until the end of the journey day. A failed or rate-limited search doubles the wait, up to 5 minutes, and the normal pace returns after the next good search. When a seat in one of your classes frees up, it holds it and continues exactly like a normal booking: OTP, `go`, bKash link. If you do not answer before the 5-minute hold runs out, it goes back to watching; after three unanswered holds it stops. In the plan form this is the "Watch a sold-out train" switch.

### Alerts

Phone: each account has its own ntfy topic, so each person only gets alerts for their own account. Install the ntfy app (Android or iPhone) and subscribe to the topic that `status` shows in that account's chat; several phones can subscribe to the same topic, and one phone can subscribe to several accounts. The bot names each topic after the account, like `trainbot_bipul`, and saves it as `ntfyTopic`; change it to something harder to guess if you want. It pushes when you are needed (OTP, `go`, bKash link, Cloudflare click) at urgent priority, plus failures and issued tickets. `notify` sends a test push. Anyone who knows the topic can read the alerts, and a name-based topic is easy to guess on the public ntfy.sh. The bKash link stays out of the push unless you set `ntfyPaymentLink` (use that only with your own ntfy server).

Desktop: with the UI open in a background tab, the same moments beep, blink the tab title and show a system notification. Click anywhere in the UI once after opening it, so the browser allows sound and asks for notification permission.

## Choosing bogi and seats

Set these under "Your plan", or with `coach=` and `seat=` on the `book` command. The defaults are the first option in each list.

Bogi, the order they are tried in:

- **Middle first** (`middle`): middle bogis, then the first and last only when those run out.
- **Most free seats** (`most-free`): the emptiest bogi first.
- **Railway order** (`listed`): the order the railway lists them.
- **My bogis** (`coach=UMA,CHA`): your bogis in the order you type them, then the others.

Seats, the preference inside a bogi:

- **Together** (`together`): front rows first.
- **Window** (`window`): window seats, or a group that includes the window.
- **Aisle** (`aisle`): aisle seats, or a group that includes the aisle.
- **Middle rows** (`middle-rows`): rows near the middle of the bogi.

Every option keeps seats side by side first, then in the same row, then scattered. Bogi order beats seat preference inside each of those steps. When the preferred seats are gone the bot takes any free seat rather than lose the booking.

## Things the site enforces (learned the hard way)

- Seats are held for **5 minutes** after the first click. OTP and `go` must happen inside that.
- Confirming (`go`) **locks the account for 15 minutes** whether or not you pay. Only say `go` when your phone is in your hand.
- Login tokens last **12 hours**. The bot relogs automatically (Turnstile normally passes without a click; if it asks for a click, click it in the browser window).
- The bKash link is one-time. The bot's browser is blocked from opening it, so it stays fresh for your phone. After paying, your phone may show "Ticket booking unsuccessful" because that browser has no session. Ignore it; the chat shows the real result.
- 429 "requesting too frequently" is per device/IP. Keep `pollIntervalMs` at 500 or higher, and do not run many accounts from one IP before testing it on a quiet day.

## Server / cloud

```bash
mkdir -p data
cp config.example.json data/config.json   # edit
docker compose up -d --build
```

Set `UI_PASSWORD` in `docker-compose.yml`; the UI then asks for it once. Put a TLS reverse proxy in front if the port is public. The browser runs headed inside Xvfb in the container. Profiles, chats, tickets and logs live in `./data`.

Without Docker on a Linux server: install `chromium` and `xvfb`, run `Xvfb :99 -screen 0 1366x900x24 &`, set `"display": ":99"` and `"chromePath": "/usr/bin/chromium"` in the config, and run `npm start` under systemd.

### Ubuntu 24.04 VM with 2 GB RAM and 1 vCPU

[Docker Engine supports Ubuntu 24.04](https://docs.docker.com/engine/install/ubuntu/). The included image supplies Node 24, Chromium and Xvfb, so the VM does not need a desktop environment to start the browser.

This VM size has not been benchmarked with Train Bot. Start with **one railway account**: each additional account launches another Chromium process tree, and the 08:00 polling burst needs CPU time. Check memory use and login behaviour before relying on it for a release. Swap can help avoid memory exhaustion, but active swapping can delay booking actions.

1. Install Docker Engine and the Compose plugin using the official Ubuntu instructions linked above.
2. On a fresh checkout, create `data/config.json` from `config.example.json` and enter one account's details. Keep `headless` set to `false`; Xvfb provides the browser display inside the container.
3. Set a private `UI_PASSWORD` in `docker-compose.yml`. For access through an SSH tunnel, change the port mapping to `"127.0.0.1:3000:3000"`.
4. Start the container and inspect its logs and resource use:

```bash
docker compose up -d --build
docker compose logs --tail=100 -f train-bot
```

In another terminal:

```bash
docker stats train-bot
free -h
```

With the localhost port mapping, connect from your computer:

```bash
ssh -N -L 3000:127.0.0.1:3000 your-user@your-vm-ip
```

Then open `http://127.0.0.1:3000` on your computer. Check that the account reports a connected extension and a valid railway login, then try a train search. If Cloudflare asks for a human verification click, you need access to the actual browser through a remote desktop; **View browser** provides a screenshot only. Railway availability, rate limits and verification can still prevent a booking even when the VM runs the app.

## Configuration (`data/config.json`)

| key | meaning |
|---|---|
| `uiHost`, `uiPort`, `uiPassword` | web UI bind address and optional password (env `UI_HOST`, `UI_PORT`, `UI_PASSWORD`) |
| `hubHost`, `hubPort` | WebSocket the extension connects to; keep on localhost |
| `chromePath` | Chromium binary; auto-detected if empty (env `CHROME_PATH`) |
| `headless` | `true` tries `--headless=new`; untested against Turnstile |
| `noSandbox` | needed when running as root (Docker sets it) |
| `display` | X display for the browser (env `DISPLAY`) |
| `logApi` | write redacted API traffic to `data/logs/api-<account>.jsonl` |
| `pollIntervalMs` | search poll interval during the opening burst |
| `prepareBeforeMs` | how early before 08:00 to log in and open the search page; defaults to `300000`, or 5 minutes |
| `ntfyServer` | ntfy server for phone alerts; defaults to `https://ntfy.sh` |
| `ntfyToken` | access token for a private ntfy server (optional) |
| `ntfyPaymentLink` | put the one-time bKash link in the push so a tap opens it; keep `false` on public ntfy.sh |
| `watchIntervalMs` | how often a `watch` job searches; defaults to `30000`, or 30 seconds, minimum 15 seconds |
| `accounts[]` | `id`, `label`, `mobile`, `password`, `bkashWallet`, `passengers[{name,type}]`, `ntfyTopic` (written on first start as `trainbot_<label>`, e.g. `trainbot_bipul`; `""` turns that account's phone alerts off) |

Passwords are stored in plain text in this file. Keep the data directory private.

## Development

```bash
npm run typecheck   # check server, extension and UI TypeScript
npm run build       # compile the server and bundle the extension and UI
```

UI source lives in `src/ui/`, with the static shell and styles in `ui/`. Rebuild after editing TypeScript; the server serves CSS and HTML directly. The generated `ui/app.js`, extension bundles and `dist/` are ignored by Git.

## Project layout

```
src/ext/      extension: background (hub socket, tab routing, payment-URL capture), bridge (isolated world), page (main world: API tap + booking actions)
src/server/   coordinator: config, browser launcher, hub, rail client, seat picker, job state machine, engine, UI server
src/ui/       web UI
ext/          static manifest and rules + built scripts
ui/           static HTML + built app
docs/screenshots/  desktop, mobile, payment, ticket and activity UI previews
```

`npm run build` compiles the server to `dist/` and bundles extension and UI with esbuild.
