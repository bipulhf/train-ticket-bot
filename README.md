# Train Bot

Books Bangladesh Railway e-tickets (eticket.railway.gov.bd) the second they open at 08:00, for one or more of your own accounts, and hands you a bKash link to pay on your phone.

How it works: a Node coordinator launches one plain Chromium per account with a small extension loaded. The extension drives the real site UI (so Cloudflare Turnstile and the site's own seat-reservation token chain keep working), reports every API response back, and the coordinator runs the booking state machine and a web UI with one chat panel per account.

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
cp config.example.json data/config.json   # edit: accounts, passwords, passengers
npm start                        # UI on http://127.0.0.1:3000
```

Open the UI. Two sides:

- **Plan a trip** (left, or the Plan tab on a phone): From/To with station autocomplete, date, adults/children, class preference chips clicked in the order you would accept. "Search trains" lists every train on the route with fare and online seats per class; click a fare to pin that train and class. "Your plan" shows the sale-opening countdown, passenger names, which accounts will book, and the schedule button.
- **Bookings** (right, or the Bookings tab): one card per account with a stepper (Armed, Polling, Seats held, OTP, Confirm, Pay, Ticket). The card always shows the one thing to do next: a 4-digit OTP box, a "Confirm and get bKash link" button, the payment link with a countdown, then the ticket PDF. Activity below is the account's story: rich rows for planned bookings, seats held, OTP, confirmation, payment link and the issued ticket (PNR card with PDF), filters (All, Needs me, Milestones, Errors), day dividers, relative times, an unread badge while collapsed, a live "working" indicator, and a command line with history for power users.

Deep link to prefill a search: `/?from=Dhaka&to=Rajshahi&date=2026-10-18&class=SNIGDHA,S_CHAIR&seats=2`.

## Commands (chat)

```
book from=Dhaka to=Rajshahi date=18-Oct-2026 class=SNIGDHA,S_CHAIR seats=2 [train="SILK CITY"] [names="A,B"] [child=0] [autogo] [now]
search from=Dhaka to=Joydebpur date=09-Oct-2026 class=S_CHAIR
otp 1234      go      resend      cancel      status      login      screenshot      history      ticket <orderId>
browser start|stop|restart
```

`book` schedules the job: 10 minutes before 08:00 BST (ten days before the journey) the bot checks the login, opens the search page and arms itself; 3 seconds before opening it polls the search API every 500 ms. The moment the train shows online seats in the first class you listed that has any, it clicks BOOK NOW, picks seats (adjacent first, same row second, any seat third), reserves them one by one, clicks CONTINUE PURCHASE and asks you for the SMS OTP in the chat. After the OTP it fills passenger names and shows the fare. Reply `go` and it confirms the booking and posts a one-time bKash link. Pay on your phone within 15 minutes. The bot polls your purchase history, downloads the PDF and posts it in the chat.

`now` books immediately (date already open). `autogo` skips the `go` confirmation.

## Things the site enforces (learned the hard way)

- Seats are held for **5 minutes** after the first click. OTP and `go` must happen inside that.
- Confirming (`go`) **locks the account for 15 minutes** whether or not you pay. Only say `go` when your phone is in your hand.
- Login tokens last **12 hours**. The bot relogs automatically (Turnstile normally passes without a click; if it asks for a click, click it in the browser window).
- The bKash link is one-time. The bot's browser is blocked from opening it, so it stays fresh for your phone. After paying, your phone may show "Ticket booking unsuccessful" because that browser has no session. Ignore it; the chat shows the real result.
- 429 "requesting too frequently" is per device/IP. Keep `pollIntervalMs` at 500 or higher, and do not run many accounts from one IP before testing it on a quiet day.

## Server / cloud

```bash
cp config.example.json data/config.json   # edit
docker compose up -d --build
```

Set `UI_PASSWORD` in `docker-compose.yml`; the UI then asks for it once. Put a TLS reverse proxy in front if the port is public. The browser runs headed inside Xvfb in the container. Profiles, chats, tickets and logs live in `./data`.

Without Docker on a Linux server: install `chromium` and `xvfb`, run `Xvfb :99 -screen 0 1366x900x24 &`, set `"display": ":99"` and `"chromePath": "/usr/bin/chromium"` in the config, and run `npm start` under systemd.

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
| `prepareBeforeMs` | how early before 08:00 to log in and open the search page |
| `accounts[]` | `id`, `label`, `mobile`, `password`, `bkashWallet`, `passengers[{name,type}]` |

Passwords are stored in plain text in this file. Keep the data directory private.

## Layout

```
src/ext/      extension: background (hub socket, tab routing, payment-URL capture), bridge (isolated world), page (main world: API tap + booking actions)
src/server/   coordinator: config, browser launcher, hub, rail client, seat picker, job state machine, engine, UI server
src/ui/       web UI
ext/          static manifest and rules + built scripts
ui/           static HTML + built app
```

`npm run build` compiles the server to `dist/` and bundles extension and UI with esbuild.
