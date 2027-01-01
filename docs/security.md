# Security: keeping people out

Sleak Fix is on the public internet and holds home addresses, phone numbers, bank details,
photos of people's houses and, for a short while, photos of their passports. It is written
on the assumption that somebody will try to get at them, and three kinds of visitor are
treated as hostile:

- **A stranger**, with no link, guessing at addresses, passcodes and files.
- **A tradesman**, with a real link and PIN, reaching for a customer's name and address,
  another tradesman's price, or a job they didn't win.
- **A customer**, with a real link, reaching for somebody else's job, for who is behind a
  price before they have accepted it, or for a lower figure than the one they were shown.

The admin is trusted with the data, but not with other people's consent: the admin can't
tick a customer's boxes or a tradesman's.

**Contents:** [The break-in test](#the-break-in-test) ·
[What stands in the way](#what-stands-in-the-way) ·
[What the test has found](#what-the-test-has-found) ·
[What it doesn't do](#what-it-doesnt-do) ·
[Reporting a problem](#reporting-a-problem)

## The break-in test

```bash
npm run test:attack
```

This builds a throwaway copy of the app, starts it on its own port with its own empty
database, and attacks it the way those three people might
([`tests/attack/attack.mjs`](../tests/attack/attack.mjs), started by
[`run.mjs`](../tests/attack/run.mjs)). Each line it prints is one attack: `held` means the
app turned it away, `BROKEN` means it got in. It refuses to run against anything that
looks like a real site.

It works through seventeen groups:

| | Group | For example |
| --- | --- | --- |
| 1 | Every door, with no key | Each private address with no sign-in at all |
| 2 | Forged cookies | Sessions that are made up, edited, or swapped between roles |
| 3 | A tradesman reaching past their own | Another tradesman's jobs and prices, a customer's details, a job they lost |
| 4 | A customer reaching past theirs | Accepting a price on somebody else's job |
| 5 | Guessing | Ten thousand PINs sent in the same instant; passcodes; passwords |
| 6 | Things sent to break it | Six megabytes posted at the sign-in page; database and template tricks in addresses and fields |
| 7 | Other websites | Requests that change data, sent from a page on another site |
| 8 | Uploads | Files that pretend to be photos; where a video was taken left inside it |
| 9 | What the pages say | Guesses at the server's own files; a cookie a script could read; the picture resizer used to fetch other sites |
| 10 | Planted scripts | A job posted with a script in every field, for the admin's browser to run |
| 11 | Passwords | A reset link guessed or used twice; anything of a password in the admin's lists |
| 12 | The two codes | Hundreds of guesses at a texted code; one link used to text phone after phone |
| 13 | Profiles | A tradesman giving themselves five stars and the ID tick |
| 14 | Pictures of ID | A tradesman, a stranger and another website each reaching for a passport photo |
| 15 | Ticks, money, work photos and insurance | The admin ticking for somebody else; a customer naming their own amount; twenty presses of Pay at once |
| 16 | Texting local trades | Anybody but the admin asking for trades to be texted; the agent's key tried on the admin's routes |
| 17 | The team's API keys | A key opening anything outside its own API; the same job sent ten times at once |

A new way in gets a new attack in this file. It is run after any change to sign-in, limits,
uploads, a route's access check or [`views.ts`](../src/server/views.ts).

## What stands in the way

### Who sees what

- **Each person only gets what `views.ts` builds for them.** Routes never return database
  rows. One module, [`src/server/views.ts`](../src/server/views.ts), builds a separate
  object for each role from types in [`src/lib/types.ts`](../src/lib/types.ts), so a field
  nobody decided to send is a field that isn't sent. A tradesman's PIN opens their own
  prices and nothing of anybody else's. A customer's link opens their own job.
- **Each role has its own address and its own check.** `/api/admin/*` needs the admin's
  session, `/api/t/<key>/*` that tradesman's PIN or account, `/api/c/<token>/*` the
  customer's link, `/api/my/*` a signed-in customer and `/api/v1/*` an API key. The checks
  are a handful of functions in [`src/server/http.ts`](../src/server/http.ts)
  (`requireAdmin`, `requireTradeAccess`, `requireLink`, `requireCustomer`,
  `requireApiKey`), and every handler is wrapped in one `handle()`.
- **A tradesman is told roughly where a job is, and nothing about whose it is**, until the
  job is theirs: a pin moved a few hundred metres, the name of the area, and one letter of
  the customer's name beside any reviews. The real coordinates, the address and the
  postcode aren't in what they are sent.
- **A customer choosing between prices is never sent a tradesman's photo or name.** They
  are sent a blurred copy made on the server and one letter. Asking for the clear photo by
  changing its address gets nothing until the price is theirs. The page never blurs
  anything itself: that would mean sending the clear photo to the customer's phone and
  asking it not to look ([`soft.ts`](../src/server/soft.ts)).
- **What a customer is asked to trust is the admin's to give.** The ID tick, the check that
  a link is really theirs, and any figure typed by hand can only come from the admin. A
  tradesman's own pick of their Google listing carries no figures: the server reads the
  stars and the count from Google itself.
- **Money and bank details need a tradesman's account, not just the PIN.** A PIN is four
  digits. Bank details are stored encrypted, the account number is masked wherever a
  tradesman is shown it, and it is sent in full only when the admin opens that one tradesman.

### Guessing

- **Guessing is counted before it is looked at.** Eight wrong passcodes from one address
  in ten minutes, five wrong PINs per tradesman link (then it locks for 15 minutes, an
  hour, six hours, a day), eight wrong passwords per account. A slot is taken first and
  given back if the guess was right ([`guard.ts`](../src/server/guard.ts)), so sending
  thousands of guesses in the same instant gets exactly as many tries as sending them one
  at a time. An IPv6 line is counted as one visitor however many addresses it uses.
- **A code is six digits, so guessing has to be pointless.** Five tries at each code,
  counted the same way, and a made-up sign-up simply reads as "run out".
- **The admin passcode has to be at least 8 characters.** The one made on first run is
  twelve digits. Changing it signs every device out.

### Signing up

- **An account is made by two codes**, one emailed and one texted, both stored as keyed
  hashes. The app makes them and checks them: a sending service only carries them.
- **Sign-up can't be used to run up a texting bill or pester somebody's phone.** Only UK
  mobiles are texted. One link (or link and PIN) can start six sign-ups an hour, one phone
  or email address is sent six codes an hour whoever asks, and 300 texts and 300 emails
  go out in a day at most. Past any of those nothing is sent: the code is left for the
  admin to pass on, so they see it happening.
- **A link and PIN in the wrong hands doesn't get an account.** The text goes to the
  mobile already on file, never to one named in the request, so whoever is asking is left
  guessing at a code they were never sent. Where there is no mobile on file, the one they
  type is never texted by a service: its code waits for the admin.
- **A new PIN, a revoked link or switching a tradesman off ends any account that was
  part-way through being made from it.**
- **Registering from the home page is open, so it is limited.** It takes the same two
  codes, and the typed mobile is texted, since there is nobody on file to be pretending
  to be. One address can start 20 sign-ups an hour, and 200 a day are allowed in all, on
  top of the per-number and daily texting ceilings above. A tradesman made this way sees
  no jobs until two things are on their profile.
- **The public map shows strangers nothing they could find a person with.** Open, real
  jobs only: kind of work, title, a cut-down description with anything like contact
  details dropped, the town, a point rounded to about a kilometre, and pictures, whose
  location notes were removed on upload. Its picture route never sends a video file,
  only its first frame, and refuses anything not on a public job.

### Consent and money

- **A box is ticked by the person it belongs to.** The admin can accept a price for a
  customer or book a job in for a tradesman, but an admin session is refused when it
  tries to tick their boxes, and so is a request from another website. Nothing is
  recorded as agreed until the person has ticked them for themselves. A request only
  says which boxes were ticked: the sentences are built again on the server and a copy is
  kept with the agreement, with the figure, when, and from where.
- **A customer accepts the figure they were looking at.** Their acceptance carries it, and
  is refused if the price has changed since. No customer's request can set a figure.
- **The customer's money is worked out here and confirmed by Stripe.** No request can
  name an amount, a currency or where to be sent back to. Twenty presses of Pay at once
  set up one payment. Turning up at the "paid" address marks nothing as paid: the app asks
  Stripe. Stripe is told the job's reference, the kind of work and the town, and nothing
  about who the customer is.
- **The purple tick comes only from Stripe.** A biometric check is started from the
  tradesman's account (a PIN alone, or the admin, can't), done on Stripe's own pages, and
  given only when the app reads it back from Stripe as verified. Arriving back at the app
  marks nothing. Stripe is told the tradesman's id and nothing else; the photos stay with
  Stripe. Starting checks is limited per tradesman and per day, counted before Stripe is asked.
- **Money goes to a tradesman through Stripe only by the rules, and once.** Linking Stripe is
  started from the tradesman's own account (never a PIN alone, never the admin), on Stripe's
  own pages (an address anywhere else is refused); they are payable only once the app reads
  their account back from Stripe as able to take transfers. A payout is claimed before Stripe
  is asked, carries an idempotency key, is looked for in Stripe before an unanswered try is
  repeated, and is never retried by itself after a failure. Nothing goes automatically until
  the customer's money has cleared, and then two days later, so the admin can stop it. While
  one is being sent, its invoice can't be paid by hand, changed or moved. The admin's buttons
  for it are behind the admin session like everything else (`payouts.ts`).
- **The search boxes can't run up a bill.** Each tradesman gets a dozen searches in ten
  minutes and forty in a day, and no more than 500 lookups go to any one service in a day
  whoever is asking. Anything that costs money per request is counted before the
  request goes out.

### Files

- **Uploads are checked by what they are, not what they are called**, stored under a name
  the server chooses, and only ever served as a photo or a video. The one exception is a
  tradesman's own invoice, which can be a PDF and is only ever served as a download.
- **Where a photo or video was taken is blanked out of the file as it arrives**
  ([`scrub.ts`](../src/server/scrub.ts)), because tradesmen are shown a job's videos while
  only being told roughly where it is. A video is gone over twice, by its structure and
  then byte by byte.
- **A tradesman's photo is served to a customer from the address of the price it goes
  with**, which says nothing about whose it is, and only while that price is theirs to
  look at.
- **A tradesman's photos of the work open for them and for the admin.** Not for the
  tradesman who lost the job, the customer, or anybody with another job's address.
- **A picture of somebody's ID has one way out, and it is the admin's.** It is never
  written to disk as it arrives: it is held in memory, checked, and encrypted (AES-256-GCM,
  tied to whose it is and which of the two pictures it is) under a random name. Its owner
  can send, swap or remove it, with their account and not with a PIN, and can't get it
  back. It is deleted the moment the admin decides, either way, and after 30 days if they
  haven't. `ID_CHECKS_DIR` puts the folder where backups don't reach, so that deleting a
  picture means it is gone.

### The browser

- **Other websites can't act for a signed-in person.** A request that changes anything is
  refused unless it came from one of the app's own pages, the sign-in cookies aren't sent
  with anything another site's page posts or loads in the background (`SameSite=Lax`),
  and no other site can show these pages inside a frame of its own.
- **Pages can only load from here and the map.** A content security policy, HTTPS that
  browsers remember, and the usual headers are set in
  [`next.config.ts`](../next.config.ts).
- **In production nothing faces the internet directly.** The app listens on `127.0.0.1`
  and is reached through a tunnel. The database and uploads are readable by the server's
  own user and nobody else.

### Secrets

- Passwords are hashed with scrypt, at one of the settings OWASP lists, and are never
  returned, logged or shown to the admin. Reset links are stored as a hash and work once.
- Sessions are signed with HMAC-SHA-256. PINs, bank details and pictures of ID are
  encrypted with AES-256-GCM, each under its own key derived from one secret
  ([`crypto.ts`](../src/server/crypto.ts)).
- API keys are kept as hashes and shown once. A key can add jobs and follow its own, and
  nothing else.

## What the test has found

Two of the holes it turned up before the app went live, both since closed and both now
permanent attacks in the suite:

- **A tradesman's PIN could be found in about half a minute.** The limit on wrong PINs
  was checked, then the guess was looked at, then the count was written. Ten thousand
  guesses sent in the same instant were all checked before any of them was counted. The
  fix is the rule above: take a slot first, give it back if the guess was right.
- **Videos went out to tradesmen with the phone's GPS position still in them.** The
  cleaner removed the position from where a video file says it keeps it, and passed its
  tests. A real iPhone video keeps a second copy loose in the picture data. Files made for
  a test only contain what the test thought of, so the cleaner is now tried on copies of
  real phone videos, and the result's bytes are searched as well as its structure.

## What it doesn't do

- **Signing out forgets the sign-in on that device; it doesn't cancel it.** If a signed-in
  phone or laptop is lost, changing `ADMIN_PASSCODE` ends every admin session everywhere.
  (Tradesmen: issue a new PIN. Accounts: switch off, or reset the password.)
- **Anyone holding a customer's link is that customer**, and anyone holding a tradesman's
  link and PIN is that tradesman. A link can be revoked and a new PIN issued.
- **Limits are kept in memory**, so restarting the app clears them, and they suit the one
  copy of the app that runs today.
- **Floods are the proxy's job.** The app caps what it will read (128 KB for a form, the
  photo and video limits for files), and leaves volume to Cloudflare in front of it.
- **The owner has one passcode.** Named staff use a separate session. Their role and
  postcode district are read from the active staff record on each request. The owner
  account is recorded as Super admin, so do not share its passcode.
- **A person looking at two photos is not an identity service.** The ID tick proves that
  somebody has a document with that face on it, not that the document is real.

## Operations and device data

- Staff endpoints check both the role and the action. Only the owner can open ID or
  insurance files, direct conversations and the full evidence for a case. Support can
  route complaints. Verification can check public listings and record registry checks.
  Finance cannot authorise a transfer or refund.
- Web Push uses a per-installation signing key and encrypted subscriptions. Only a
  digest of the endpoint is indexed. Delivery rechecks membership and skips read
  messages. Alerts contain a category and a fixed destination. The service worker
  caches no pages. Switch off alerts before handing a device to someone else.
- Pending work photos use browser storage and an encryption key derived from the
  current trade link. This protects the stored copy alone. Anyone controlling a
  signed-in browser can still act as its user. Retry IDs are scoped to the trade,
  job and phase. Case photos are re-encoded and encrypted separately on the server.
- A Stripe refund is claimed before the request. A lost response is reconciled by
  reading Stripe with the original payment intent and request ID. Only matching
  confirmed amounts enter the ledger. A background check can never send a refund.
  If confirmation stays unavailable, keep the hold and investigate in Stripe.

## Reporting a problem

If you find a way in, please don't open a public issue. Use **Report a vulnerability**
under this repository's Security tab, which reaches the maintainer privately, and say
which of the three visitors you were and what you reached.
