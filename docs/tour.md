# A tour in pictures

Every screen in the app, by who is looking at it. For what each button does, see the
[handbook](handbook.md).

**The pictures are made up.** A script fills a throwaway copy of the app with invented
customers, tradesmen and jobs and photographs each screen
([how](testing.md#the-pictures-npm-run-screenshots)). The business's name is real. Every
person, phone number, address, price, bank account and company number is not, and the
driving licence is a drawing.

**Contents:** [The business](#the-business) · [The customer](#the-customer) ·
[The tradesman](#the-tradesman) · [The pages anybody can open](#the-pages-anybody-can-open)

## The business

The admin's view is one screen with three ways of looking at the same jobs: a map, a
board and a sheet.

### The map

![The admin's map, with the list of jobs down the left](screenshots/admin-map.webp)

Every job is a pin where the work is. Pins that are close together gather into one with a
count. The list on the left is the same jobs, with a search box, a filter by trade, and
tabs for open jobs, awarded ones and the archive. The dot at the top left of a pin is the
job's stage, and a red dot marks an urgent one. The switch in the top bar turns the screen
into what a tradesman or a customer sees.

![A job's bubble over its pin](screenshots/admin-map-job.webp)

Press a job and its bubble opens over the pin: the photos, the trade, the budget and how
many prices are in. **Open info** opens the whole job. **Alert Local Tradesman** sends it
out.

### One job

![A job's window: photos on the left, details and prices on the right](screenshots/admin-job.webp)

The job's window has the customer's photos and videos on one side and everything else on
the other: what they wrote, the budget, how soon, and the prices so far. One switch
decides whether the customer can see prices yet.

![The prices on a job, each with the figure the customer is shown](screenshots/admin-job-prices.webp)

A price has two figures. The tradesman's own (£110 here) is what they will be paid. Under
it is what the customer sees (£132), with the margin and what the business keeps (£22).
The usual margin is a setting, and the pencil sets a different figure for one price. Each
price says what is included and what isn't, in the tradesman's own words. The customer
agrees to those words exactly, so the server refuses any that carry a phone number, a
price or a name.

### Sending a job out

![The window for alerting tradesmen about a job](screenshots/admin-alert.webp)

A job can go to one person, by text or WhatsApp, or to up to ten at once. For ten, the
app picks its own tradesmen who do that work nearby, and an AI agent finds the rest on
Google. The agent chooses who. It can't choose the words or the numbers: the text is
fixed when the button is pressed, and the limits are held by the server (ten people,
twenty miles, five requests a day, no number twice).

### The board

![The board: one column for each stage a job goes through](screenshots/admin-board.webp)

The same jobs as cards, in a column for each stage: paused, open, awarded, in progress,
completed, paid. Dragging a card moves the job on, and the rules for which moves are
allowed are the same ones the server uses. The figure at the top of a column adds up its
jobs, and the green figure on a card is the margin.

### The sheet

![The sheet: every job as a row, with what is paid, charged and kept](screenshots/admin-sheet.webp)

Every job as a row: who it's for, who is doing it, what the business pays, what it
charges, the margin, and whether money has come in or gone out. The totals are at the
bottom, and **Export** saves what is showing as a CSV file.

### Money

![A finished job: the tradesman's invoice, what the customer owes, and what each side agreed](screenshots/admin-getting-paid.webp)

A finished job shows both sides of the money: the invoice owed to the tradesman (£180) and
what the customer still has to pay (£216). Below is a record of what each side agreed:
the figure, the boxes they ticked, when, and how they got in. The admin can't tick those
boxes for anybody.

![Before and after photos on a finished job, and the customer's details](screenshots/admin-work-photos.webp)

The tradesman's before and after photos are kept with the job, apart from the customer's
own. Only the admin sees the customer's full name, phone number and address here.

![A job in progress, with the visit both sides agreed](screenshots/admin-visit.webp)

A visit is a day and a time that both sides have agreed. Each is texted when it is booked,
an hour before and ten minutes before, and the job says whether each text went.

![Reviews from both sides on a finished job](screenshots/admin-reviews.webp)

When a job is finished the customer rates the tradesman and the tradesman rates the
customer. The stars count at once. The words are shown only after the admin has read them.

![Every invoice, with what is still to pay](screenshots/admin-invoices.webp)

Invoices, across every job: what is still to pay and what has been paid. An invoice is
raised by itself when a job is completed.

### People

![The list of tradesmen, each with a link and a PIN](screenshots/admin-tradesmen.webp)

Each tradesman has a link of their own and a four-digit PIN. That is all they need to see
jobs and send prices. An account is optional.

![A tradesman's card saying what is waiting to be checked](screenshots/admin-checks.webp)

A photo, an ID or a link that a tradesman adds is unchecked until the admin has looked.
The card says what is waiting.

![The checks on one tradesman, and what a customer will be shown](screenshots/admin-profile.webp)

Everything a customer is asked to trust gets a yes or a no from the admin: the photo, the
ID, the insurance, and each reviews page. Google's stars and a company's record are read
from Google and Companies House by the server. Figures a tradesman types, for Facebook or
Yell, wait for the admin like everything else. The dark panel is exactly
what a customer will see beside this tradesman's price: one letter of the name and a
blurred photo, until the price is accepted.

![The list of tradesmen who have sent their ID, with everybody on the map](screenshots/admin-id-checks.webp)

Tradesmen who want the ID tick send a photo of their passport or driving licence and a
selfie.

![The window for checking a tradesman's ID against their selfie](screenshots/admin-id-review.webp)

The admin compares the two and decides. Both pictures are encrypted while they wait, can
only be opened here, and are deleted the moment a decision is made, either way.

![Finding a person: the list narrows and the map shows who is left](screenshots/admin-people.webp)

Finding somebody among many. Tick a town or a trade and the list narrows, with everybody
who matches as a pin on the map.

![The same finder after typing a word](screenshots/admin-people-search.webp)

It follows every letter typed, because it searches what the admin's browser already has.
There is no search request to wait for.

![Customers, with their jobs kept together](screenshots/admin-customers.webp)

Customers, with all of one person's jobs kept together by account, mobile or email.

![Accounts, and the codes that are waiting to be passed on](screenshots/admin-accounts.webp)

An account is made by two codes, one emailed and one texted. When nothing is connected to
send them, they wait here for the admin to pass on.

### Settings and the API

<p>
  <img src="screenshots/admin-menu.webp" alt="The admin's menu" width="49%">
  <img src="screenshots/admin-api-keys.webp" alt="The window for making API keys" width="49%">
</p>

The menu holds the settings: the usual margin, payment terms, and which outside services
are connected. Other tools can add jobs through a small API, each with a key of its own
that can add jobs and follow them, and nothing else. The guide for developers is
[`api.html`](api.html).

## The customer

A customer needs no account and no app: the business sends them a link. Everything below
happens on that one page.

![A customer's four steps: describe the job, compare prices, agree the terms, pay](screenshots/journey-customer.webp)

1. **Describe the job**, with photos or a video. ([bigger](screenshots/customer-form.webp))
2. **Compare prices.** Each tradesman is a blurred photo, one letter of their name, and
   what the business has checked about them. ([bigger](screenshots/customer-prices-phone.webp))
3. **Agree the terms.** Every box is theirs to tick, and none is ticked for them. A
   private customer also chooses whether work starts now or after their 14 days to
   cancel. ([bigger](screenshots/customer-accept-phone.webp))
4. **Pay when it's done**, by card, Klarna or bank transfer. ([bigger](screenshots/customer-bill.webp))

![What happens next for the customer: prices arrive, a day is agreed, they rate the work, it is paid](screenshots/journey-customer-after.webp)

1. **Prices arrive** on the same page as the job. ([bigger](screenshots/customer-map-phone.webp))
2. **A day is agreed**, with a link for their calendar. ([bigger](screenshots/customer-booked.webp))
3. **They rate the work.** ([bigger](screenshots/customer-review.webp))
4. **Paid**, and the page says so from then on. ([bigger](screenshots/customer-paid.webp))

On a bigger screen it is the same page, with the job on a map beside it:

![A customer's prices on a desktop screen](screenshots/customer-prices.webp)

The price a customer sees is the business's price to them. They are never sent what the
tradesman is paid, or the margin.

![The boxes a customer ticks to accept a price](screenshots/customer-accept.webp)

The button says what pressing it means: **Book with obligation to pay**. The sentences
are built on the server, and a copy is kept with the agreement.

![A customer's bill, with a button to pay online and the details for a bank transfer](screenshots/customer-bill-desktop.webp)

Nothing is asked for until the work is finished. The amount is worked out by the app,
never taken from the request, and a card payment counts as paid only when Stripe confirms
it.

<p>
  <img src="screenshots/customer-job-phone.webp" alt="A customer's job on a phone, with three prices in" width="300">
</p>

Their own job, on a phone, with three prices waiting.

## The tradesman

A tradesman gets a link and a PIN. Until a job is theirs, they are told what the work is
and roughly where, and nothing about whose it is.

![A tradesman's four steps: enter a PIN, see jobs nearby, open a job, send a price](screenshots/journey-tradesman.webp)

1. **A link and a PIN.** ([bigger](screenshots/tradesman-pin.webp))
2. **Jobs nearby**, in their own trades. ([bigger](screenshots/tradesman-list.webp))
3. **Open a job:** the photos and what is wanted. No name, no address, and a pin moved a
   few hundred metres from the real place. ([bigger](screenshots/tradesman-job.webp))
4. **Send a price**, with what is included and what isn't. ([bigger](screenshots/tradesman-price.webp))

![Once a tradesman wins a job: the address appears, they book it in, agree a day, and add before and after photos](screenshots/journey-tradesman-work.webp)

1. **The job is theirs**, and now the address and the customer's first name appear. ([bigger](screenshots/tradesman-won.webp))
2. **Book it in**, with boxes of their own to tick. ([bigger](screenshots/tradesman-book.webp))
3. **Agree the day.** Nobody can agree to their own suggestion. ([bigger](screenshots/tradesman-work.webp))
4. **Before and after photos**, and then the invoice. ([bigger](screenshots/tradesman-work-photos.webp))

<p>
  <img src="screenshots/tradesman-map.webp" alt="A tradesman's map on a phone" width="300">
</p>

The same jobs on a map, on a phone.

![A tradesman's map on a desktop screen](screenshots/tradesman-map-desktop.webp)

On a bigger screen: the jobs in their trades, how far away each is, and the prices they
have sent.

![A tradesman's own profile, showing what a customer will see](screenshots/tradesman-profile.webp)

With an account a tradesman also gets their invoices, their bank details (stored
encrypted) and a profile. The profile shows them exactly what a customer will see beside
their price, and says what is still waiting to be checked.

## The pages anybody can open

![The front page, with a way in for tradesmen and one for customers](screenshots/home.webp)

The front page: two ways in, and why somebody might want one.

<p>
  <img src="screenshots/home-phone.webp" alt="The front page on a phone" width="300">
  &nbsp;&nbsp;
  <img src="screenshots/public-job-phone.webp" alt="The public page for one job, on a phone" width="300">
</p>

![The public page for one job](screenshots/public-job.webp)

The page a text about a job leads to. It has the kind of work, the town, the pictures,
and a shaded area that the job is somewhere inside. Nothing else.

![The terms for customers](screenshots/terms.webp)

The terms, in plain words. There is a second page for tradesmen. The company number and
address in this picture are stand-ins, like every person in these pictures.
