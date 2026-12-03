# Architecture

How Sleak Fix is put together, and why. The short version: one Next.js app, one SQLite
file, business rules as plain functions, and a single module that decides what each kind
of person is allowed to know.

**Contents:** [The stack](#the-stack) · [The layout](#the-layout) ·
[The path of a request](#the-path-of-a-request) · [Who sees what](#who-sees-what) ·
[The data](#the-data) · [Stages](#stages) · [Money](#money) ·
[Consent](#consent) · [Files](#files) · [The map](#the-map) ·
[Outside services](#outside-services) · [Background work](#background-work) ·
[Where it runs, and why](#where-it-runs-and-why)

## The stack

| | |
| --- | --- |
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript in strict mode |
| Styling | Tailwind 4, Radix primitives, Motion for animation, dnd-kit for the board |
| Data | SQLite through better-sqlite3, in WAL mode, with migrations kept in the code |
| Validation | zod schemas for request bodies, shared with the forms |
| Map | MapLibre GL 6 with OpenFreeMap tiles, and an image-tile fallback where WebGL is missing |
| Fetching | SWR, polling every few seconds, so a new job or price appears without a refresh |
| Files | The server's disk for photos, Cloudflare R2 for videos and backups |
| Tests | Vitest, Playwright, and a break-in script: see [testing](testing.md) |

There are seventeen runtime dependencies. No ORM, no auth library, no AWS SDK (R2 is spoken
to with a signature written out in [`r2.ts`](../src/server/r2.ts)), no state library.

## The layout

```
src/
  app/                 pages, and the API under app/api
    admin/  login/     the business's own view
    t/[key]/           a tradesman's link
    c/[token]/         a customer's link
    j/[token]/         the public page a text about a job leads to
    paid/[id]/         where a customer lands when the payment page sends them back
    account/           signing in, for those who made an account
    terms/             the two terms pages
    api/admin/  api/t/[key]/  api/c/[token]/  api/my/  api/v1/  api/account/  api/agent/
    api/j/[token]/  api/pay/[id]/    the public page's pictures; what became of one payment
  components/
    map/               the map (two engines behind engine.ts), photo pins, stacks, cards
    shell/             the screen all three roles share: top bar, list, filters, job window
    job/               what's inside a job's window: gallery, price form, uploader, reviews
    admin/ trade/ customer/   what each role adds (the board and the sheet are in admin/)
    account/ terms/ ui/
  server/              the database, the rules, and views.ts
  lib/                 what both sides share: types, schemas, stages, money, terms
seed/                  the demo jobs' photos
scripts/               setup, the API client, the screenshot studio
tests/unit/  tests/e2e/  tests/attack/
```

All three roles use the same screen ([`components/shell`](../src/components/shell)): a map,
a list and a job window. What differs is the data they are sent and the buttons each role
adds. The admin's "see it as this tradesman" switch loads that tradesman's data through
the tradesman's own endpoints, so the preview can't differ from the real thing.

## The path of a request

```mermaid
flowchart LR
  subgraph who [Who is asking]
    A[Admin<br/>passcode]
    T[Tradesman<br/>link + PIN, or account]
    C[Customer<br/>link, or account]
    K[A tool<br/>API key]
  end
  subgraph route [A thin route]
    H["handle()<br/>same-site check, errors"]
    R["require…()<br/>one check per role"]
    Z[zod schema]
  end
  subgraph rules [src/server]
    F["Rules: plain functions<br/>that take the database"]
    V["views.ts<br/>one object per role"]
  end
  A & T & C & K --> H --> R --> Z --> F --> V --> J[JSON]
  F <--> DB[(SQLite)]
  F <--> D[Disk and R2]
  F -.-> S[Stripe, texts, email,<br/>Google, Companies House]
```

- **Every route is wrapped in `handle()`** ([`http.ts`](../src/server/http.ts)), which
  refuses anything that changes data and was sent by a page on another site, and turns a
  thrown `AppError` into a status and a plain message. Bodies are read with `readJson()`,
  which stops at 128 KB.
- **Each role has its own prefix and its own check.** `/api/admin/*` → `requireAdmin`,
  `/api/t/<key>/*` → `requireTradeAccess` (or `requireTradeAccount` for anything about
  money or saved details, which a PIN alone must not open), `/api/c/<token>/*` →
  `requireLink`, `/api/my/*` → `requireCustomer`, `/api/v1/*` → `requireApiKey`.
- **Routes stay thin.** A route checks who is asking, validates the body, calls one or two
  functions from `src/server/`, and returns what `views.ts` builds. There are 125 of them
  and most are under thirty lines.
- **Rules are plain functions that take the database**: `submitQuote(db, …)`,
  `awardQuote(db, …)`, `moveJob(db, …)`. That is what makes them testable without a server.
- **There is no `proxy.ts`** (Next's middleware). Next buffers request bodies when one
  exists, with a 10 MB cap, which would break streamed video uploads.

## Who sees what

This is the centre of the design. The app sits between two parties who must not be able
to go round it, so most of the data model is about withholding.

[`src/server/views.ts`](../src/server/views.ts) is the only place that decides what a
viewer may know. Routes never return database rows. Each role has its own types in
[`src/lib/types.ts`](../src/lib/types.ts) (`AdminJob`, `TradeJob`, `CustomerJob`, and a
`PublicJob` for the page a text leads to), and `views.ts` builds each from the rows.
Exposing a new field means adding it to the right type and building it there, per role,
which makes "who can see this?" a question the compiler asks.

| | Is sent | Is never sent |
| --- | --- | --- |
| **Tradesman** | The job, its photos, a pin moved 180 to 420 metres, the name of the area, their own price. Once the job is theirs: the address, the customer's first name and how to get in. | Before then: the customer's name (one letter, beside their reviews), address, postcode and real coordinates. At any time: the customer's phone number and email, other tradesmen's prices, anything the customer pays, and whether they have paid. |
| **Customer** | Their job, and each price as one total with the margin already in it. Beside it: a blurred photo, one letter of a name, and what the admin has checked. Once they accept: who it is. | What a tradesman is paid. That there is a margin. A tradesman's name, clear photo, links or notes, before the job is theirs. |
| **Public page** | The kind of work, the town, a point rounded to about a kilometre, the pictures. | Everything else. |

Two details from the code:

- **The moved pin doesn't wander.** [`approximate()`](../src/server/geo.ts) derives the
  offset from a hash of the job and the server's secret. It is the same on every request,
  so nobody can average many answers back to the true spot, and it can't be worked out
  from the job's id.
- **A photo is blurred on the server, never in the page.**
  [`soft.ts`](../src/server/soft.ts) keeps a small blurred copy beside each tradesman's
  photo, and that copy is all a customer's phone is sent until the price is theirs. A CSS
  blur would mean sending the clear photo and asking the browser not to look.

The tests for all of this turn what each role is sent into text and search it for things
that must not be there. See [testing](testing.md#the-rules-npm-test).

## The data

One SQLite file in WAL mode, opened by [`db.ts`](../src/server/db.ts). Schema changes are
appended to a `MIGRATIONS` array and the database remembers how many it has applied
(`PRAGMA user_version`). An entry that has shipped is never edited. There are 25 tables:

| Tables | Hold |
| --- | --- |
| `jobs`, `media`, `quotes` | A job, its photos and videos, and each price on it (with both of its figures) |
| `customer_links`, `tradesmen`, `accounts`, `signups` | The ways in: a customer's link, a tradesman with their link and PIN, optional accounts, and sign-ups waiting on their two codes |
| `agreements` | What each person ticked, word for word, with the figure, when and from where |
| `invoices`, `customer_payments` | What a tradesman is owed, and what a customer has paid |
| `trade_links`, `work_photos`, `portfolio_photos`, `reviews`, `id_checks` | A tradesman's Google, Facebook, Yell and Companies House listings, their photos of the work, their portfolio, reviews in both directions, and ID pictures awaiting a decision |
| `outreaches`, `outreach_trades`, `visit_texts` | Texts to local trades, and the reminders before a visit, each claimed before it is sent |
| `kept_files`, `stale_files` | What has been copied to R2 and when it may go; files nothing points at any more |
| `api_keys`, `api_posts` | Keys for the team's tools, and the jobs each has posted |
| `events`, `geo_cache`, `meta` | The activity list, cached postcode lookups, settings |

PINs and bank details are stored encrypted, passwords and codes hashed
([`crypto.ts`](../src/server/crypto.ts)). See [security](security.md#secrets).

## Stages

A job's stage is worked out, never stored ([`stages.ts`](../src/lib/stages.ts)): it is the
job's status, plus "paid" once its tradesman's invoice is. The board, the sheet and the
server share one function, `checkMove`, for whether a job can go where it was dropped, so
they can't disagree.

```mermaid
stateDiagram-v2
  direction LR
  Paused --> Open: put live
  Open --> Awarded: a price is accepted
  Awarded --> InProgress: the tradesman books it in
  InProgress --> Completed: the work is finished
  Completed --> Paid: the tradesman is paid
  Paid --> Completed: undo
  Awarded --> Open: choose again
  InProgress: In progress
```

[`moveJob`](../src/server/pipeline.ts) is the one place a job's status, its prices and its
invoice change together, so an invoice can't be left behind on a job that is no longer
finished. Anything that takes a job away from its winner goes through one constant,
`FORGET_WINNER`, so the agreement and the agreed start date go with it.

## Money

A price has two figures, and only the admin is sent both.

- **What the tradesman is paid**: `quotes.amount_pence`, with its VAT.
- **What the customer sees**: `customerPriceOf()` in [`quotes.ts`](../src/server/quotes.ts),
  which is the admin's own figure if they set one, otherwise the tradesman's plus the usual
  margin.

A price is accepted through `awardQuote` and nowhere else. A customer's acceptance carries
the figure they were looking at, and is refused if it no longer matches, so a price that
changed a moment before can't be agreed by accident. Once accepted, the figure on the
price is the record of what was agreed and can't be edited.

Paying is the same shape. [`startCardPayment`](../src/server/payments.ts) takes nothing
from the request: the amount is what the job owes, worked out here. The only thing that
marks a card payment as paid is the server reading the checkout back from Stripe. Arriving
at the "paid" page proves nothing. A unique index allows one open card payment per job, so
twenty presses at the same instant set up one checkout.

All money is integer pence.

## Consent

The customer's contract is with the business, which does the work or has a tradesman do it
as its subcontractor. Every box either side ticks is worded for that, and the sentences
live in one file, [`terms.ts`](../src/lib/terms.ts).

A request only ever says *which* boxes were ticked, by id.
[`agreements.ts`](../src/server/agreements.ts) builds the sentences again on the server
and stores a copy with the agreement, so nobody can be recorded as agreeing to something
they weren't shown. A customer's acceptance and its agreement are written in one
transaction. The admin can accept a price or book a job in for somebody, but nothing is
then recorded as agreed by them: they are asked the next time they open the job.

## Files

- **On the way in**, [`receiveUpload`](../src/server/media-http.ts) checks a file by what it
  is, not what it is called, stores it under a name the server chooses, and blanks the
  location and camera notes out of JPEGs and videos ([`scrub.ts`](../src/server/scrub.ts)).
- **Large videos are sent in parts** ([`parts.ts`](../src/server/parts.ts)). The app sits
  behind Cloudflare, which turns away any request over 100 MB. A video can be 700 MB
  because the browser sends it in pieces, to the same addresses and through the same checks
  as a whole file. The server keeps 5 GB of disk free and limits unfinished uploads.
- **Videos move to Cloudflare R2, with a backup** ([`keeper.ts`](../src/server/keeper.ts)).
  A timer copies each to two private buckets, and the local file is deleted only once both
  copies have been checked against its MD5. A viewer who has already been checked is sent
  to a signed link that lasts two hours.
- **Pictures of ID are different.** They are never written to disk as they arrive, are
  encrypted before they are, and are deleted when the admin decides
  ([`idchecks.ts`](../src/server/idchecks.ts)).
- **Photos are served as they are asked for**, with `Content-Range` for ranged requests,
  because Next strips `Content-Length` from route handlers.

## The map

Components only ever talk to one interface,
[`MapEngine`](../src/components/map/engine.ts). Behind it are two engines: MapLibre GL
([`gl-engine.ts`](../src/components/map/gl-engine.ts)) and an image-tile map for browsers
with no WebGL2 ([`lite-engine.ts`](../src/components/map/lite-engine.ts)): remote desktops,
virtual machines, preview panes. `maplibre-gl` is imported by `gl-engine.ts` and
`basemap.ts`, its stylesheet by `map-canvas.tsx`, and nothing else touches it.
Anything added to the interface has to work in both, and one browser test runs the whole
flow with WebGL turned off.

Pins are a job's first photo. Jobs too close to draw apart share a stacked pin with a
count, and jobs on exactly the same spot offer a short list instead of zooming for ever.
Finding one person among hundreds is done in the browser, on what the admin was already
sent ([`people.ts`](../src/lib/people.ts)), which is why the list can follow every letter.

## Outside services

Every one is optional, sits behind one function, and has a by-hand fallback: with no keys
at all the app still works, and the admin passes codes on and types figures in.

| For | Service | Without it |
| --- | --- | --- |
| Postcodes | postcodes.io (free, no key) | |
| Map tiles | OpenFreeMap (free, no key) | |
| Card payments | Stripe Checkout | The customer is shown the bank details for a transfer (`PAY_BANK_*`), or with none set is asked to get in touch, and the admin records the payment |
| Texts and email | Twilio, Resend, GoHighLevel, or a webhook of your own | The admin is shown each code to pass on |
| Reviews and companies | Google Places, Companies House | The tradesman types their business's name, and the admin finds it |
| Videos | Cloudflare R2 | Videos stay on the server's disk |
| Finding local trades | An AI agent, started by a webhook | The admin sends a job to one person at a time |

Services take their address from the environment as well as their key, which is how the
tests point them at stand-ins. Each has a timeout, never passes a service's own words to a
visitor, and anything that costs money per request has a ceiling counted before the request
goes out ([`notify.ts`](../src/server/notify.ts), [`lookups.ts`](../src/server/lookups.ts)).

The AI agent that finds local trades gets very little rope. Pressing the button writes a
row and posts only its id to a webhook. The agent calls back into routes of its own
(`/api/agent/*`, with its own key, from the same machine only) and can do one thing: pick
businesses by their Google id. Phone numbers come from Google, the words of the text are
fixed on the server, and the server holds the limits. There is no way to give it a number
or words of its own ([`outreach.ts`](../src/server/outreach.ts)).

## Background work

[`instrumentation.ts`](../src/instrumentation.ts) starts two timers, in the built app
only: one sends the texts before a visit (each claimed in the database before it is sent,
so none goes twice and a failure is shown to the admin, never retried), the other copies
files to R2. `npm run dev` starts neither, so a development copy can't text anybody.

## Where it runs, and why

One Node process (`next start`) on a server with a disk, listening on `127.0.0.1` behind a
Cloudflare tunnel. That is a deliberate fit for a business with one office:

- **SQLite and files on a disk** mean nothing else to sign up for, back up or pay for, and
  a database that is a single file to copy before an update.
- **Limits are kept in memory**, which is right for one copy of the app and wrong for two.
- **It can't run on a serverless host as it stands.** Functions there have no disk of
  their own, and uploads are capped at a few megabytes. Moving would mean a hosted
  database, uploads sent straight from the browser to storage, and the limits kept
  somewhere every copy can see. The screens, the stage rules and `views.ts` would carry
  over as they are; the queries in `src/server/` and the tests that run them against an
  in-memory database are where the work would be.

Pages render at request time. Every page reads a session or a link, so its async part
calls `await connection()` and sits inside `<Suspense>`.
