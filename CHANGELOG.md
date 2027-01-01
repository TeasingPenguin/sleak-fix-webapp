# Changelog

What has changed in Sleak Fix, newest first. The handbook (`docs/handbook.md`) explains
each feature in full; `AGENTS.md` holds the rules the code keeps.

## 2027-01-01

- Added role-specific operations views, staff activity, qualification records, crew and
  van scheduling, leave, travel buffers and calendar durations.
- Added encrypted offline work photos, opt-in Web Push and private case evidence.
  Reviewed conduct decisions can be appealed and lifted.
- Added owner-approved Stripe refunds, automatic status checks and supplier review
  records. The dashboard covers cash, debt, margin, leads, costs and jobs at risk.

- Added Incoming, Internal and Subcontractors alongside All Jobs, with search,
  stage totals and a financial summary. New awards follow the admin's team setting.
  Team work cannot create a subcontractor invoice or payout. A fully prepaid job
  finishes without another payment request. Migration 24 preserves existing debts.

## 2026-12-11

### New

- **Who put a job in.** Each board card and job window says whether the customer posted it
  (through their link or account), you added it, or a tool added it through the API (such
  as the one posting jobs from GoHighLevel), with the tool's name.
- **A finished job the customer can't pay yet is marked.** Its board card says **No charge
  set** or **Not asked to pay**, because until there's a charge and they've been asked, their
  page has nothing to pay.
- **Put anybody on a job, at any point.** A job under way or finished with nobody on it
  (one you did yourself, as Sleak Property Services, or agreed off the app) has **Say who's
  doing it** under Prices; one with somebody on it has **Change** beside their name. Pick the
  tradesman and their price: it's accepted for the customer, the job stays in its stage, and
  what the customer is charged and asked to pay stays the same.
- **Mark as paid.** One press in **Getting paid** records everything still owed as paid
  today. **Record a payment** now works with no charge set too: what they paid becomes the
  charge.
- **A photos switch over the map**, beside the trades box: **With photos**, **No photos** or
  **All**, always on screen, one at a time, remembered on each device. For the admin,
  tradesmen and customers with an account.
- **A red calendar on each map pin**, bottom left, with how many days ago the job was posted.
- **An Internal column after Paid**, for jobs you did yourself. Drop a finished job there (or
  press **Internal job** in its window) and no tradesman's invoice is raised or can be paid,
  even with yourself down as the tradesman, so nobody is paid twice. The customer is still
  asked to pay. Paid and Internal are never both; dragging back to Completed undoes it.
- **Pay tradesmen through Stripe, by itself.** A tradesman links their own Stripe account
  once, from **Bank** in their account (Stripe asks for their bank details and ID on its own
  page). After that, a finished job's invoice is paid by a Stripe transfer **two days after
  the customer's money has cleared** (card: when Stripe says it's available; bank transfer:
  once you've recorded it), with their before and after photos in. Nothing goes if the
  customer hasn't paid in full. The job's window has a **Stripe payout** box under the
  invoice: **Stop**, **Resume**, **Pay by Stripe now** (whatever the customer has done),
  **Try again now** after a failure, and **It's been reversed**. The board card says when it
  goes. Paying by bank transfer with a note works as before, and calls off any payout
  waiting. Failures are shown and never retried by themselves; a payout is sent once
  however it is asked for. Internal jobs and invoices raised before today are never paid
  automatically.

- **Every column from Awarded to Internal adds up its jobs** in grey at the top, £0 included:
  what the tradesman is paid where somebody is on the job, otherwise what you charge.

### Fixed

- **The job window no longer runs off its right edge.** A recorded payment with a long
  reference stopped its line wrapping, which pushed the whole details column past the window.

## 2026-12-10

### New

- **A purple tick for a biometric ID check.** Tradesmen verify themselves on Stripe's own
  page (their ID and a live selfie). The shield is a purple outline until Stripe says it
  passed, then solid purple, and customers see it next to their prices. The app only keeps
  whether it passed; the photos stay with Stripe.
- **Customers can pay from acceptance.** A purple **Pay £X now** button appears as soon as
  they've accepted and agreed the terms, not only once the job is finished. Nothing is due
  until then. What they've paid shows as a green badge on the board card.
- **A nudge to build trust.** A slim bar on a tradesman's map lists what they haven't
  added yet (Google reviews, Facebook page, Companies House, photo ID, the purple tick),
  with **Add now** and a cross that puts it away on that device for a week.

## 2026-12-04

### New

- **A margin per tradesman.** The usual margin (40%) stays the default, and any tradesman
  can be given their own under **⋯ → Margin on their prices**. Sleak Property Services'
  own prices carry none.
- **Public map pins match the main map**: square photo tiles with a pointer, not circles.

- **Register from the home page.** Tradesmen and customers can make an account without a
  link. Both need a six-digit code from their email and another texted to their mobile,
  which keeps out accounts made to be nosy or to spam. Sign-ups are limited per address
  and per day.
- **New tradesmen earn their way onto the map.** A tradesman who registers themselves
  sees no jobs until they've added two of: photo ID, a profile picture, a public
  liability certificate, a Google Business Profile, a Facebook page or a Yell.com page.
  The lock is on the server, so a job can't be reached by its address either.
- **Customers can ask to cancel.** On a job with an accepted price, **Cancel this job**
  sends a request instead of cancelling outright. It waits as "Cancellation pending,
  subject to checks" until the tradesman agrees or the admin decides, with the facts to
  check (14 days, early start, visit, photos of the work) on the admin's job and a badge on
  the board. The customer can take it back; a refusal comes with a note.
- **A public map** at `/map`, from a big button on the home page. Open, real jobs as
  thumbnails, each with a short preview: kind of work, title, a sentence of description,
  the town and a rough circle. Photos open; videos stay locked until there's an account.
### Improved

- Pins that would overlap on the public map share one, with a count and a list to pick from.

### Tests

- New unit tests for cancelling, registering, the setup rule and the public map, and a
  browser test for each. The break-in test's sweep of every route covers the new ones.

## 2026-12-03: first public release

Everything before this is in the first commit. Among the last things added before it:

- **A home page for users.** `/` has **Login** for tradesmen on the
  left and customers on the right, each with reasons to join. The admin's sign-in moved to
  `/admin` (`/login` redirects there).
- **One person, two accounts.** The same email can hold a tradesman's account and a
  customer's. Anybody with both, matched by an email or mobile proved on each, gets a pill
  on the map to switch views without signing in again.
- **Shared job links open the job.** A link texted to a tradesman goes straight to that
  job after they're in, and somebody with an account is asked to sign in rather than for
  their PIN.

