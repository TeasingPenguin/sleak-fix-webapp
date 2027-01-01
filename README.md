<div align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="">
  <h1>Sleak Fix</h1>
  <p>
    <strong>How a property maintenance business runs its jobs.</strong><br>
    Customers post them, tradesmen price them, and the business in the middle sees every one on a map.
  </p>
  <p>
    Next.js 16 · React 19 · TypeScript · SQLite · Tailwind CSS 4 · MapLibre GL
  </p>
  <p>
    <a href="https://github.com/TeasingPenguin/sleak-fix-webapp/actions/workflows/ci.yml"><img src="https://github.com/TeasingPenguin/sleak-fix-webapp/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  </p>
  <p>
    <a href="docs/tour.md">Tour in pictures</a> ·
    <a href="docs/handbook.md">Handbook</a> ·
    <a href="docs/architecture.md">Architecture</a> ·
    <a href="docs/security.md">Security</a> ·
    <a href="docs/testing.md">Testing</a> ·
    <a href="CHANGELOG.md">Changelog</a>
  </p>
</div>

![The admin's map of jobs on a desktop, with a customer's prices and a tradesman's list of jobs on two phones](docs/screenshots/hero.webp)

## What it is

Sleak Fix is two things in one app.

**It is how Sleak Property Services runs its work.** Every job the business takes on is
a pin on a map, a card on a board and a row on a sheet: who it is for, who is doing it,
what it costs, what it is charged at, and where it has got to. The business can put its
own team on a job or find a contractor for it. This half is useful with nobody else
signed up.

**It also has a public side.** A customer posts a job from a link, with photos or a
video. Tradesmen nearby see it and send a price. The customer is shown each price with
the business's margin already in it, picks one, and ticks what they are agreeing to. When
the work is done the customer pays the business, and the business pays the tradesman.

The business is in the middle of every job, and the code is built round that. The
customer's contract is with the business. Neither side is told who the other is until a
price is accepted, and neither is ever sent the other's figure.

It is live at **[sleakfix.com](https://sleakfix.com)**. It was designed and is run by
Jordan Leak, who owns the business it is for.

## Three ways in

| | Gets in with | Is sent | Is never sent |
| --- | --- | --- | --- |
| **The business** | A passcode | Everything: both figures on every price, the margin, every customer and tradesman | Anybody's password. And it can't tick anybody's boxes for them |
| **A customer** | A link the business sends them. An account is optional | Their own jobs, each price with the margin already in it, and what the business has checked about each tradesman | What a tradesman is paid, the margin, or who a price is from before they accept it |
| **A tradesman** | A link and a four-digit PIN. An account is optional | Open jobs and roughly where they are; their own prices, work and invoices | A customer's address, or more of their name than its first letter, before the job is theirs; their phone number or email at any time; another tradesman's price; what the customer pays |

A job goes through six stages. A stage is worked out from what has happened to the job,
never stored, and the same rules decide what can move where on the board and on the
server.

```mermaid
flowchart LR
  P([Paused]) --> O([Open]) --> A([Awarded]) --> I([In progress]) --> C([Completed]) --> D([Paid])
```

## A look round

Every picture here is taken by a script, from made-up data
([how](docs/testing.md#the-pictures-npm-run-screenshots)). The **[tour](docs/tour.md)** has
every screen.

### The business

![The board: one column for each stage a job goes through](docs/screenshots/admin-board.webp)

The [operations guide](docs/handbook.md#running-the-business) covers staff access,
scheduling, performance reports, offline photos, dispute reviews, alerts and refunds.


The same jobs three ways: a map, this board, and a sheet with what each job pays,
charges and keeps.

![The prices on a job, each with the figure the customer is shown](docs/screenshots/admin-job-prices.webp)

A price has two figures: what the tradesman is paid, and under it what the customer
sees, with the margin between them.

![The checks on one tradesman, and what a customer will be shown](docs/screenshots/admin-profile.webp)

Everything a customer is asked to trust gets a yes or a no from the admin. The dark
panel is exactly what a customer will see: one letter of the name and a blurred photo,
until they accept the price.

### The customer

![A customer's four steps: describe the job, compare prices, agree the terms, pay](docs/screenshots/journey-customer.webp)

No account and no app: one link, one page.

### The tradesman

![A tradesman's four steps: enter a PIN, see jobs nearby, open a job, send a price](docs/screenshots/journey-tradesman.webp)

A link and a PIN. Until a job is theirs they are told what the work is and roughly
where, and nothing about whose it is.

## What is under it

The interesting problems here are about trust: three kinds of people use one app, each
with something the others must not see, and there is money in the middle.

- **Who sees what is decided in one file.** No route returns a database row.
  [`views.ts`](src/server/views.ts) builds a separate object for each role from the types
  in [`types.ts`](src/lib/types.ts), so a field nobody decided to send isn't sent. The
  tests build what each role would be sent, turn it to text, and search it for what must
  not be there ([example](tests/unit/quotes-and-views.test.ts)).
- **A price is two figures, and only the admin is sent both.** A customer's acceptance
  carries the figure they were looking at and is refused if it has changed since
  ([`quotes.ts`](src/server/quotes.ts)). No customer's request can set a figure.
- **Consent can't be given for somebody else.** A request says which boxes were ticked.
  The server builds the sentences again, and keeps them with the figure, the time and how
  the person got in ([`agreements.ts`](src/server/agreements.ts),
  [`terms.ts`](src/lib/terms.ts)). The admin can accept a price for a customer, and the
  customer is then still asked.
- **A payment is worked out here and confirmed by Stripe.** The amount comes from the
  job, never from the request. A unique index means twenty presses of Pay set up one
  checkout. Arriving at the "paid" page proves nothing: only reading the checkout back
  from Stripe marks it paid ([`payments.ts`](src/server/payments.ts)).
- **Guesses are counted before they are looked at.** A limit that checks, then looks,
  then counts can be beaten by sending every guess at once. That was a real hole, found
  by this project's own break-in test: a tradesman's PIN fell in half a minute
  ([`guard.ts`](src/server/guard.ts), and [what happened](docs/security.md#what-the-test-has-found)).
- **Files are cleaned on the way in.** Tradesmen are shown a customer's videos while
  being told only roughly where the job is, so the phone's position has to come out of
  the file. A real iPhone video kept a second copy that the first cleaner missed
  ([`scrub.ts`](src/server/scrub.ts)).
- **A photo is blurred on the server.** Blurring in the page would mean sending the clear
  photo and asking the phone not to look. The test checks that the copy has no edges
  left in it, not just that it exists ([`soft.ts`](src/server/soft.ts),
  [`soft.test.ts`](tests/unit/soft.test.ts)).
- **A picture of somebody's ID has one way out.** It is held in memory, encrypted before
  it touches the disk, opened by one admin route, and deleted the moment a decision is
  made ([`idchecks.ts`](src/server/idchecks.ts)).
- **The map works without WebGL.** MapLibre and an image-tile fallback sit behind one
  interface, and the components only ever talk to that
  ([`engine.ts`](src/components/map/engine.ts)).
- **Videos of 700 MB get through a proxy that turns away 100 MB.** They are sent in
  parts, copied to two Cloudflare R2 buckets, and deleted locally only when both copies
  match their checksum. The S3 signing is written out by hand, with no SDK
  ([`parts.ts`](src/server/parts.ts), [`keeper.ts`](src/server/keeper.ts),
  [`r2.ts`](src/server/r2.ts)).
- **An AI agent on a short lead.** One button asks an agent to find local tradesmen for a
  job and text them. It can pick who, from Google. It can't supply a phone number or a
  word of the text, and the server holds every limit
  ([`outreach.ts`](src/server/outreach.ts)).

```mermaid
flowchart LR
  A["Admin<br>passcode"] --> R
  T["Tradesman<br>link + PIN"] --> R
  C["Customer<br>link"] --> R
  K["Other tools<br>API key"] --> R
  R["Route<br>one check per role"] --> B["Rules<br>plain functions"]
  B <--> D[("SQLite")]
  B --> V["views.ts<br>one object per role"]
  V --> J["What they are sent"]
```

More in [architecture.md](docs/architecture.md).

## How it is tested

| Command | What it asks | Size |
| --- | --- | --- |
| `npm test` | Are the rules right? Plain functions against an in-memory database | 802 tests in 36 files |
| `npm run test:e2e` | Does every flow work in a real browser, as each role, on a desktop and a phone? | 143 tests in 25 files |
| `npm run test:attack` | Can somebody get in who shouldn't? A script attacks a throwaway copy as a stranger, a tradesman and a customer | 141 attacks in 17 groups |
| `npm run lint` · `npm run typecheck` | ESLint, and TypeScript in strict mode | |

The browser tests and the break-in test call nothing outside: one small server stands in
for Stripe, Google, Companies House, the texting service and the rest, and remembers
what it was asked. More in [testing.md](docs/testing.md) and
[security.md](docs/security.md).

## What it is made of

| | |
| --- | --- |
| **App** | Next.js 16 (App Router), React 19, TypeScript in strict mode |
| **Data** | SQLite through `better-sqlite3`, with hand-written migrations. 25 tables, no ORM |
| **Interface** | Tailwind CSS 4, Radix primitives, MapLibre GL, `dnd-kit` for the board |
| **Security** | `node:crypto` and nothing else: scrypt for passwords, HMAC-signed sessions, AES-256-GCM for PINs, bank details and pictures of ID |
| **Files** | Photos and PDFs with `sharp` and `pdf-lib`. Videos in Cloudflare R2 |
| **Optional services** | Stripe, Twilio, Resend, GoHighLevel, Google Places, Companies House, postcodes.io. Each sits behind one function and has a by-hand fallback, so the app works with none of them |
| **Tests** | Vitest, Playwright, and a break-in script |

About 41,000 lines of TypeScript in `src`, 19,000 lines of tests, 125 API routes, and 17
runtime dependencies.

## Run it

It is built and run on Node 24.

```bash
git clone https://github.com/TeasingPenguin/sleak-fix-webapp.git
cd sleak-fix-webapp
npm install
npm run dev          # http://localhost:3000
```

`npm install` makes `.env.local` with a random twelve-digit admin passcode and prints
it (it is in that file if you miss it). Sign in at `/admin`. The map starts with a few
demo jobs, tradesmen and customer links, and **⋯ → Remove demo data** clears them.

Nothing outside has to be connected. With no keys set, the admin passes sign-up codes on
by hand and types in what a lookup would have fetched.
[configuration.md](docs/configuration.md) lists every setting.

Both `npm run dev` and `npm run start` listen on this machine only, so starting the app
never puts it on the internet by accident.

## Where things are

```text
src/
  app/            the pages, and the API with a folder for each role (api/admin, t, c, my, v1)
  server/         the rules, as plain functions that take the database
    views.ts      who is sent what
    db.ts         the schema, as a list of migrations
  lib/            types and logic shared with the browser
  components/     the interface, by role, and the map
tests/
  unit/           the rules, against an in-memory database
  e2e/            every flow in a real browser
  attack/         the break-in test
scripts/
  screenshots/    takes every picture in this README
docs/             the pages listed below
```

## The documents

| | |
| --- | --- |
| [Tour in pictures](docs/tour.md) | Every screen, by who is looking at it |
| [Handbook](docs/handbook.md) | What each part does, for whoever runs the business |
| [Architecture](docs/architecture.md) | How it is built and why |
| [Security](docs/security.md) | Who is kept out, how, and what the break-in test has found |
| [Testing](docs/testing.md) | The three suites, and how the pictures are taken |
| [Configuration](docs/configuration.md) | Every setting, and the outside services |
| [API guide](docs/api.html) | For the team's own tools that add jobs. It is a web page: the same text is in [`api-guide.ts`](src/lib/api-guide.ts) |
| [Changelog](CHANGELOG.md) | What has changed, newest first |
| [`AGENTS.md`](AGENTS.md) | The rules the code is written to |

## What it doesn't do

It is one business's tool, and some of it shows:

- There is one owner account. Additional staff have limited roles.
- It runs as one copy on one server. Limits are kept in memory and the database is a
  file, which suits its size and wouldn't suit ten times it.
- Bank refunds are manual. Stripe card refunds require explicit owner approval.
- The only email it sends is a sign-up code.
- The terms were written for this business. They aren't a template, and they aren't
  legal advice.

The fuller list is at the end of the [handbook](docs/handbook.md#not-built-yet).

## How it was built

Sleak Fix was designed, specified and tested by Jordan Leak, and written with AI coding
agents (Claude Code) working to his direction. What keeps that honest is in the
repository:

- **[`AGENTS.md`](AGENTS.md) is the rulebook** every agent reads before touching the
  code. Each rule is a decision about the business or a lesson from a bug, and many carry
  the date it was made.
- **Nothing is done until it passes**: the unit tests, the browser tests, lint and the
  type check, and the break-in test after any change to who can reach what.
- **The mistakes are written down.** [security.md](docs/security.md#what-the-test-has-found)
  describes two holes that were found and closed, and what changed in how the app is
  tested because of them.

## Licence and credits

© 2026 Jordan Leak. All rights reserved: the code is published to be read, not reused.
See [LICENSE](LICENSE).

The photos in the demo jobs are credited in [`seed/CREDITS.md`](seed/CREDITS.md). Map
tiles and style are from [OpenFreeMap](https://openfreemap.org), ©
[OpenMapTiles](https://openmaptiles.org), with data ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
