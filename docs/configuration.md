# Configuration

Every setting is an environment variable, read from `.env.local`.
[`.env.example`](../.env.example) lists every one a deployment would set, with notes. Only
one is needed: the admin's passcode, and `npm install` makes that for you the first time.
Everything else switches something on. A handful more exist for the tests and the
scripts: they are [further down](#settings-for-the-tests-and-the-scripts). A test fails if
the code reads a setting that this page doesn't explain.

**Contents:** [Settings](#settings) · [The outside services](#the-outside-services) ·
[Settings for the tests and the scripts](#settings-for-the-tests-and-the-scripts) ·
[Checking ID with a service](#checking-id-with-a-service)

## Settings

| Setting | What it does |
| --- | --- |
| `ADMIN_PASSCODE` | The passcode for `/admin`. No default: without it nobody can sign in. It has to be at least 8 characters, or sign-in is refused, because everything behind it is on the public internet. |
| `NEXT_PUBLIC_CONTACT_PHONE` | The number customers and tradesmen are told to ring or WhatsApp. Blank hides the buttons. |
| `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_COMPANY` | Names shown in the app and in drafted messages. |
| `SESSION_SECRET` | Signs sessions, encrypts PINs and bank details. At least 16 characters. If it is unset or shorter, a key is generated into `data/secret.key` and used instead. |
| `DATA_DIR` | Where the database and uploads go. Default `./data`. |
| `ID_CHECKS_DIR` | Where pictures of ID wait until you have looked at them. Default: a folder inside `DATA_DIR`. If `DATA_DIR` is backed up, set this to a full path the backups don't reach, so a picture you have deleted isn't still sitting in a backup. |
| `SEED_DEMO_DATA` | `false` starts with an empty map. |
| `NEXT_PUBLIC_MAP_STYLE_URL` | Swap the basemap for any MapLibre style. |
| `NEXT_PUBLIC_MAP_RASTER_URL` | Image tiles for the simple map, written `https://…/{z}/{x}/{y}.png`. Defaults to OpenStreetMap's own servers. |
| `NEXT_PUBLIC_MAP_RASTER_CREDIT` | The credit shown on the simple map when you change its tiles. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Texts the sign-up code through Twilio. Optional extras: `TWILIO_FROM` (a number, or a sender name of up to 11 letters; the default is the brand name) or `TWILIO_MESSAGING_SERVICE_SID`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Emails the sign-up code through Resend. `EMAIL_FROM` is written `Sleak Fix <codes@your-domain>` and the domain has to be verified with Resend first. |
| `GHL_API_TOKEN`, `GHL_LOCATION_ID` | Texts and emails the sign-up code through GoHighLevel, to people who are already contacts in that sub-account and to nobody else. The token is a Private Integration token; it only needs to view contacts and send conversation messages. `GHL_EMAIL_FROM` (written `Name <address>`) is who the email comes from, and without it only texts go this way. `GHL_ADD_CONTACTS=1` also adds people who aren't contacts, tagged `sleakfix sign up` as they are created (and `sleakfix verified` once both codes are in); the token then needs to edit contacts too. Only turn it on once every "contact created" workflow leaves that tag out. `GHL_FROM_NUMBER` picks which of your numbers texts come from; the default is the sub-account's own. |
| `CODES_WEBHOOK_URL`, `CODES_WEBHOOK_SECRET` | A sender of your own, for either channel that has no service above: each code is posted to this https address as JSON (`channel`, `to`, `code`, and the text or email to send), with the secret in an `x-sleakfix-secret` header. |
| `GOOGLE_PLACES_API_KEY` | Lets tradesmen search for their Google listing, and reads its stars, its review count and where it is (which is where they go on your map). |
| `COMPANIES_HOUSE_API_KEY` | Lets tradesmen search Companies House, and reads the date of incorporation. Free. |
| `FACEBOOK_APP_TOKEN` | Lets tradesmen search for their Facebook page, and reads its rating. Needs a Meta app that has passed review (see below). |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_BACKUP_BUCKET` | Keeps videos in Cloudflare R2, with a backup in a second bucket. All five, or videos stay on this server with no backup. Once videos have moved, taking these away stops them playing. `R2_ENDPOINT` is written into the build, so build again after changing it. |
| `STRIPE_SECRET_KEY` | Lets customers pay online. A **restricted** key is enough and is the one to use: it needs to read and write Checkout Sessions, and, for the purple biometric ID tick, Identity verification sessions too (write, and verification results read). To pay tradesmen through Stripe Connect (`payouts.ts`) it also needs Connect: Accounts and Account Links (write), Transfers (write) and PaymentIntents (read, to learn when a card payment's money clears). Connect has to be switched on in the Stripe dashboard first. Without those, tradesmen are simply paid by hand, as before. Without it, a finished job's page shows your bank details for a transfer (`PAY_BANK_*`, below) or, with none set, asks the customer to get in touch to pay. |
| `PUBLIC_URL` | The site's own address, written `https://your-domain`. It is the only place Stripe is ever told to send a customer back to, and what the links in texts to local trades start with. Set it wherever card payments are on. |
| `PAY_BANK_NAME`, `PAY_BANK_ACCOUNT`, `PAY_BANK_SORT_CODE`, `PAY_BANK_REFERENCE` | Your bank account, shown to a customer who owes for a finished job. All four, with the account number as eight digits and the sort code written `12-34-56`, or none is shown. |
| `COMPANY_LEGAL_NAME`, `COMPANY_NUMBER`, `COMPANY_REGISTERED_OFFICE`, `CONTACT_EMAIL` | Who the business is, for the top of the terms pages. A company has to say these wherever it trades online. |
| `T3_TRADES_WEBHOOK_URL`, `OUTREACH_AGENT_KEY`, `TRADES_FROM_NUMBER` | **Alert Local Tradesman.** A webhook that starts the AI agent which finds local trades, a key of 32 characters or more that lets that agent back in to its own routes (from the same machine only), and the number the texts come from. It also needs `PUBLIC_URL`, GoHighLevel and Google Places. |
| `DEV_ORIGINS` | Extra hostnames allowed to use `npm run dev`, for a tunnel or a preview proxy. Comma-separated. |

### The outside services

None of these is needed. With none of them the app still works: you pass the codes on,
tradesmen type the name of their business, and you find it and type the figures in. Each
one you connect takes a job off you, and turns that tradesman's box into a real search
with a list to pick from. **⋯ → Connections** shows which are on. After adding a key, restart the app.

Where more than one can send a code, they are tried in order and the first that sends
it wins: Twilio (texts) or Resend (email), then GoHighLevel, then a sender of your own.
If none of them can, the code comes to you.

| Service | What it takes over | What it needs | What it costs |
| --- | --- | --- | --- |
| **GoHighLevel** | Texting and emailing the code, to people already in your contacts | A Private Integration token for the sub-account, and its location ID | What GoHighLevel already charges you for a text or an email |
| **Twilio** | Texting the code, to anybody | An account, its SID and auth token. A UK sender name needs no number. | A few pence a text |
| **Resend** | Emailing the code, to anybody | An API key, and DNS records on your domain so mail from it is trusted | Free for a few thousand emails a month |
| **Stripe** | Taking the customer's payment by card | A restricted key for your Stripe account that can read and write Checkout Sessions | Stripe's usual fee on each card payment |
| **Companies House** | Finding a company and its date | A free API key from developer.company-information.service.gov.uk | Nothing |
| **Google Places** | Finding a listing, its stars and review count | A Google Cloud project with *Places API (New)* switched on, billing set up, and a key restricted to that API | Ratings are in Google's dearest tier: a monthly free allowance, then a few pence a lookup. Each tradesman costs one lookup when they pick, and one a week after |
| **Facebook** | Finding a page and its rating | A Meta developer app approved for *Page Public Content Access*, which means business verification and a review by Meta | Nothing, but the approval can take weeks and isn't certain |

### Settings for the tests and the scripts

These aren't in `.env.example`, because a deployment has no reason to set them.

| Setting | What it does |
| --- | --- |
| `TWILIO_API_URL`, `RESEND_API_URL`, `GHL_API_URL`, `STRIPE_API_URL`, `STRIPE_CHECKOUT_ORIGIN`, `STRIPE_VERIFY_ORIGIN`, `STRIPE_CONNECT_ORIGIN`, `GOOGLE_PLACES_API_URL`, `COMPANIES_HOUSE_API_URL`, `FACEBOOK_API_URL`, `POSTCODES_API_URL` | Where each outside service is. Each defaults to the real one. The tests point them at stand-ins on the same machine, which is how no test ever reaches a real service. |
| `FACEBOOK_API_VERSION` | Which version of Meta's Graph API is asked. |
| `GHL_CHECK_AFTER_MS` | How long after sending a message GoHighLevel is asked what became of it. Two and a half seconds unless set. |
| `VISIT_TEXTS_EVERY_MS`, `KEEP_FILES_EVERY_MS` | How often the two timers look: for visit texts that are due (every 15 seconds), and for files to copy to R2 (every 30). |
| `NEXT_DIST_DIR` | The folder a build goes into. The tests build into `.next-e2e`, so a test build never lands on a copy that is running from `.next`, and the script that starts a test copy refuses any folder that isn't named `.next-` something. It is `next.config.ts` that reads this setting, so the script also refuses to start while a `next.config.js` or `next.config.mjs` is beside it: Next would use that one in its place. |
| `E2E_SKIP_BUILD` | `1` makes the browser tests, the break-in test and the screenshots reuse the last test build ([testing](testing.md)). |
| `E2E_SETTINGS` | Set by the tests themselves: the names of the settings they give a test copy. Every other setting the app reads is blanked before the copy is built and again before it starts, so it never picks up a real key from `.env.local` or from your shell. Four are decided by the script itself, whatever anything else says: `DATA_DIR` and `NEXT_DIST_DIR` (the two folders it has checked), `ID_CHECKS_DIR` (inside that data folder) and `NODE_ENV`. |
| `SHOTS_SCALE`, `SHOTS_ONLY` | For `npm run screenshots`: how sharp the pictures are, and a pattern for retaking only some of them. |
| `SLEAKFIX_API_KEY`, `SLEAKFIX_URL` | Read by `scripts/post-job.mjs`: the key it posts a job with, and the copy of the app it posts to. |

### Checking ID with a service

The tick is given by you today, by looking at two photos ([ID checks](handbook.md#id-checks)) or at
the real thing. A checking service can give it instead: the tradesman photographs their
passport or driving licence and takes a live selfie on their own phone, the service
checks the document is genuine and matches the two, and its answer sets the tick.
`tradesmen.id_verified_by` already records who did the checking, so nothing about the
tick has to change, and the app would never hold the document or the selfie.

That is a stronger check than a person's eye: a service can tell a doctored document
and a photo of a photo. It costs money per check, and needs an account with the service
and a signed message back to the app when a check is done. None is built yet. The ones
worth looking at:

- **Stripe Identity**: a hosted page, about £1.25 a check, on a Stripe account the
  business already has.
- **Yoti**: a UK company, certified under the government's digital identity framework.
  It doesn't publish a price for a small business; its public-sector price list is
  £1.80 to £2.50 a check, and anything else is a conversation with its sales team.
- **Others that charge by the check with no monthly minimum** exist (Didit, for one,
  advertises about 30p). Check what a service keeps, and where, before choosing on price.

The two can sit side by side: a service for the people who want the tick in a minute,
your own eye for the ones you know.
