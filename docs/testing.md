# Testing

Three suites, each asking a different question, and one script that takes the pictures.

| Command | What it asks | How | Size |
| --- | --- | --- | --- |
| `npm test` | Are the rules right? | Vitest, against an in-memory database | 802 tests in 36 files |
| `npm run test:e2e` | Does every flow work in a real browser? | Playwright, driving Chrome against a throwaway copy | 143 tests in 25 files |
| `npm run test:attack` | Can somebody get in who shouldn't? | A script that attacks a throwaway copy | 141 attacks in 17 groups |
| `npm run lint`, `npm run typecheck` | Is it tidy and does it type-check? | ESLint, `tsc --noEmit` | |

A change isn't done until the first two, lint and the type check pass. The third is run
after anything that touches sign-in, limits, uploads, a route's access check or
[`views.ts`](../src/server/views.ts).

## The rules: `npm test`

The business rules are plain functions in [`src/server/`](../src/server) that take the
database as an argument: `awardQuote(db, …)`, `moveJob(db, …)`, `customerFeed(db, link, now)`.
That is the whole trick. A test makes a fresh in-memory SQLite database, runs the same
migrations the app runs, and calls the functions directly, with no server and no mocks of
the database. Time is passed in too, so "three days later" is an argument, not a wait.

The tests that matter most are the ones about who is sent what. They build what each role
is sent, turn it to text, and look for things that must never be in it:

```ts
// tests/unit/portfolio.test.ts
const feed = customerFeed(db, link, NOW);
// …
const text = JSON.stringify(feed);
for (const secret of ["Hartley", dan.id, dan.url_key, "a.folio.jpg"]) expect(text).not.toContain(secret);
```

The same idea covers a tradesman's feed (no customer name, phone, address, postcode or
real coordinates, and nothing a customer pays) and a customer's (nothing a tradesman is
paid, no margin, no name or clear photo before the job is theirs). Adding a field to what
somebody is sent means adding it to these tests.

Other files worth opening:

- [`guard.test.ts`](../tests/unit/guard.test.ts): limits that count a guess before looking at it, and that keep a day's count through however busy a minute.
- [`scrub.test.ts`](../tests/unit/scrub.test.ts): where a photo or video was taken is blanked out of the file.
  One of its tests makes a real film with `ffmpeg` and is skipped on a machine without it.
- [`soft.test.ts`](../tests/unit/soft.test.ts): the blurred copy of a photo has no edges left in it, not just that it exists.
- [`pipeline.test.ts`](../tests/unit/pipeline.test.ts): which moves between stages are allowed, and what each one does to prices and invoices.
- [`terms-and-late.test.ts`](../tests/unit/terms-and-late.test.ts): interest on a late payment, at the rate that applied on each day.

## The flows: `npm run test:e2e`

Playwright builds the app into its own folder (`.next-e2e`), starts it on its own port
with a throwaway database, and drives Chrome through every flow as each of the three
roles, on a desktop and on a phone: posting a job from a link, pricing it, accepting with
the boxes ticked, booking in, paying, the board, the sheet, sign-up with both codes, ID
checks, the API.

- **It can't touch real data.** The copy is started by
  [`tests/e2e/support/start-app.mjs`](../tests/e2e/support/start-app.mjs), which refuses to
  start unless its data folder is directly inside `.playwright/`, wipes that folder, and
  builds into a folder of its own (never `.next`, which a live copy would be served from).
  It blanks every setting of the app's that the test didn't give it, and decides four for
  itself: those two folders, where pictures of ID go (inside the throwaway data folder),
  and the mode Next runs in. It won't start while another `next.config` file is there for
  Next to use in place of `next.config.ts`, which is what sends a build to that folder. On
  a machine that also runs a live copy, `.env.local` holds the live site's keys, and so does
  any shell that file has been loaded into: neither reaches a test copy. Those checks have
  tests of their own ([`test-copy.test.ts`](../tests/unit/test-copy.test.ts)), so that
  nobody has to try a dangerous setting to find out whether it is refused. One of them
  hands Next's own reader four thousand awkwardly laid out settings files and expects the
  script to have found every name Next would load. Another fails if the code reads a
  setting the script hasn't been told about, or reads one in a way a search of the code
  couldn't follow.
- **Nothing outside is called.** One small server
  ([`postcode-stub.mjs`](../tests/e2e/support/postcode-stub.mjs)) stands in for postcodes.io,
  Google Places, Companies House, the texting service, GoHighLevel and Stripe. It keeps what
  it was asked, so a test can check what the app *told* a service as well as what it showed
  the user: that Stripe was sent the amount the job owes, and that GoHighLevel was asked
  nothing but a lookup and a send.
- **The map is real.** MapLibre needs WebGL, which headless Chrome gets from its software
  renderer. One file ([`08-simple-map.spec.ts`](../tests/e2e/08-simple-map.spec.ts)) turns
  WebGL off and runs the fallback map instead.
- **One server, one worker.** Every test shares a server and an address, so they share its
  rate limits, and a new test has to count what it adds to them. That is deliberate: the
  limits are part of what is being tested.

It uses the Chrome already installed, and takes about half an hour.

## Breaking in: `npm run test:attack`

Described in [security.md](security.md#the-break-in-test). It builds into the same folder
as the browser tests, so the two are run one after the other, never together.
(`E2E_SKIP_BUILD=1` makes either reuse the build the other made.)

## The pictures: `npm run screenshots`

Every picture in [`docs/screenshots/`](screenshots) is taken by a script, so they can be
retaken whenever a screen changes and never show a real customer.

1. [`scripts/screenshots/story.ts`](../scripts/screenshots/story.ts) tells a made-up story
   to a throwaway copy, through the app's own API as each role: tradesmen with profiles,
   jobs with prices, one accepted, one booked in, one finished and owed for, one paid and
   reviewed. Faces, a driving licence and an insurance certificate are drawn
   ([`art.ts`](../scripts/screenshots/art.ts)), and marked as specimens.
2. [`readme.shots.ts`](../scripts/screenshots/readme.shots.ts) walks through the app in
   Chrome, at desktop and phone sizes, and saves each screen.
3. [`frame.mjs`](../scripts/screenshots/frame.mjs) puts a browser window or a phone round
   each one, and builds the pictures that hold several.

To retake only some, give a pattern for their names:
`SHOTS_ONLY='^(terms|admin-board)$' npm run screenshots`. The rest are left as they were. A
screen that carries on from an earlier one is reached the way a full run reaches it, so it
comes out the same. A picture that holds several screens (the one at the top of the README,
the rows of phones) is rebuilt only when all of its screens were taken: if one was retaken
without the others, the command says so, gives the pattern that takes them together, and fails.

It needs the internet (the map tiles are real) and shares a build folder and two ports with
the browser tests, so run one, then the other. The photos of leaks and fences in the jobs
are the demo data's: their credits are in [`seed/CREDITS.md`](../seed/CREDITS.md).

## On GitHub

[`ci.yml`](../.github/workflows/ci.yml) runs lint, the type check, the unit tests and a
production build on every push to `main` and every pull request. The browser tests and
the break-in test are run on a developer's machine before a release: they want a real
Chrome, the better part of an hour, and nothing else using the same ports.

All of it has been written and run on Linux, and the checks on GitHub run on Ubuntu.
Nothing here has been tried on Windows.

## Inbox and settlement regression checks

- `tests/unit/inbox.test.ts` covers rival quotes, unrelated accounts, customer and trade
  support, reporting, restrictions, appeals, milestones, read receipts, extras, cases,
  refund limits, private costs, surveys, expiry and visit conflicts.
- `tests/unit/payout-safety.test.ts` records the 14 checks from the January role audit.
  They run against simulated time and a stand-in payment service.
- `tests/e2e/29-inbox.spec.ts` exercises a signed-in mobile customer and trade on separate
  browser sessions, then a support account and revocation. The privacy checks also cover
  PIN-only access. The account invoice flow tries a duplicate before using a different
  after photo.
- Use distinct before and after photos for normal completion tests. For work completed
  immediately, choose the early start explicitly. Exercise the waiting period separately.
  Keep demo jobs and all external services isolated as described above.

### Operations, mobile evidence and refunds

Run the unit suite plus the complete isolated browser suite. The inbox tests exercise
role restrictions and district boundaries, crew capacity, travel, leave, appeals,
private evidence and qualifications, acquisition figures and Web Push with a fake
delivery function. Refund tests use fabricated receipts and injected Stripe replies,
including a lost acknowledgement, lookup-only recovery and deferred confirmation.
The timed check must never send a second POST.

Browser spec 15 disconnects the trade browser and drops an acknowledgement after
the photo arrives. The queue must clear with exactly one saved copy. Specs 29 and 30
cover chat history, private dispute photos, the operations tabs, finance access and
staff revocation. Use the screenshot story for the dashboard and schedule. These
tests never send a real push to a device or move money. Browser support and device
delivery need a separate opt-in check on a test installation with HTTPS.
