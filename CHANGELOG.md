# Changelog

What has changed in Sleak Fix, newest first. The handbook (`docs/handbook.md`) explains
each feature in full; `AGENTS.md` holds the rules the code keeps.

## 2026-12-04

### New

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

