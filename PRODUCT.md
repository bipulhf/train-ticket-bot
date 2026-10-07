# Product

## Register

product

## Users

One person (the owner) and occasionally family members they book for. They run the bot for themselves, with one to four Bangladesh Railway e-ticket accounts. Two moments of use:

1. The evening before, calmly, on a laptop or phone: decide the trip (route, date, class order, seats, names) and schedule it, much like searching a flight.
2. At 07:58 to 08:05, mildly anxious, on whatever device is in hand, often the same phone that receives the OTP SMS and pays with bKash: glance at state, type the 4-digit OTP, tap "confirm", tap the pay link, see the ticket PDF.

The job to be done: get seats on a train that sells out in a minute, without watching a browser.

## Product Purpose

A self-hosted booking assistant. It drives real browsers against eticket.railway.gov.bd, holds seats the second sales open, and asks the owner only for what a machine cannot do (SMS OTP, final confirmation, bKash payment). Success: the owner schedules in under a minute, and at 08:00 the only human actions are reading an SMS, typing four digits, and paying.

## Brand Personality

Calm, exact, reassuring. Like a good flight-search result page: everything needed is visible, nothing shouts, the next action is obvious. Three words: clear, quick, trustworthy.

## Anti-references

- Dark "hacker tool" dashboards and terminal aesthetics.
- Dense admin panels with tiny text, nested cards and a dozen badges.
- Chat-only interfaces where the user must remember commands.
- Government-portal styling (Bangladesh Railway green, cluttered notices, red warning banners).
- Generic SaaS hero metrics and gradient accents.

## Design Principles

- Next action first. At every state the single thing the owner must do is the largest, most visible element.
- Time is the subject. Opening time, hold timer and payment window are shown as live countdowns, never as raw timestamps alone.
- Search like a flight. Route, date, passengers, then a list of trains with prices and seat counts. Pick, then schedule.
- One account, one story. Each account's booking is a linear stepper, readable at a glance on a phone.
- Chat is the fallback, not the interface. Commands remain available but the UI never requires them.

## Accessibility & Inclusion

Target WCAG AA contrast. Minimum 44 px tap targets on phone. OTP entry works with numeric keyboard and paste. No information conveyed by color alone (state words always accompany color). Respect prefers-reduced-motion. Bangla station names appear as the site spells them (Latin), so no font requirements beyond system sans.
