# The owner's handbook

How to run a business on Sleak Fix, day to day. It is written for whoever sits in the
middle, so **"you" means the admin**: the business that takes the customer's job, finds
the tradesman and answers for the work.

For what the app is, start with the [README](../README.md). For every screen in order,
see the [tour](tour.md). How it is built, defended and tested is in
[architecture](architecture.md), [security](security.md) and [testing](testing.md), and
every setting is in [configuration](configuration.md).

**Contents:** [The three views](#the-three-views) ·
[Links](#links) ·
[On the map](#on-the-map) ·
[Map, Board, Sheet](#map-board-sheet) ·
[Finding somebody](#finding-one-tradesman-or-customer-among-many) ·
[Prices and your margin](#prices-and-your-margin) ·
[What each side agrees to](#what-each-side-agrees-to) ·
[Getting paid](#getting-paid-by-customers) ·
[Profiles](#profiles-what-a-customer-goes-on) ·
[Portfolios](#a-portfolio-of-their-work) ·
[Reviews](#reviews-both-ways) ·
[Yes or no](#saying-yes-or-no) ·
[ID checks](#id-checks) ·
[Stages](#stages) ·
[Paying tradesmen](#paying-tradesmen) ·
[Accounts](#accounts) ·
[Jobs from other tools](#adding-jobs-from-other-tools) ·
[Your data](#where-your-data-lives) ·
[Not built yet](#not-built-yet)

## The three views

| Who | How they get in | What they see |
| --- | --- | --- |
| **You (admin)** | `/admin` with the passcode | Every job, customer details, real addresses, every price. Add jobs, hand out links, accept a price. |
| **Tradesman** | `/t/<their-name>-<random>` plus a 4-digit PIN, or their account if they have made one | Open jobs at a rough location (a few hundred metres off), photos and description, their own price. Never the customer, the address, anyone else's price, or what the customer pays. The address is released only to whoever gets the job. With an account: their invoices, bank details, saved details and their profile. |
| **Customer** | `/c/<random token>`, valid until the date you chose, or their account | A short form to post one job with photos and video. Afterwards the same link shows their job on the map, how it's progressing, and each price as it comes in, as one total with your margin already in it, with a button to accept it. Next to each price: the tradesman's photo, whether their ID has been checked, their Google and Facebook reviews and how long their company has been going. Once the work is finished: what they owe, with a button to pay online and your details for a bank transfer. Never what a tradesman is paid, their name, or that there is a margin. With an account: every job of theirs, and a button to post another. |

The pill at the top of your map (**Admin · Tradesman · Customer · ID checks**) switches
to exactly what a chosen tradesman or customer sees. It loads their data through their
own endpoints, so the preview can't differ from the real thing. Its fourth setting is
your own list of [IDs to check](#id-checks).

You can also do everything on their behalf: **Add job** for a customer who rang or was
quoted in person, and **Add a price** on any job for a tradesman who texted you a figure.
That is what makes it useful with nobody else signed up: every job the business takes on
can be added, priced, given to one of your own team and followed through to paid, by you.

### Links

Open **Links & tradesmen** (top right).

- **Customer links** take one job each and stop working on the expiry date you pick
  (24 hours to 30 days). You can extend, revoke or delete one at any time. Once a job has
  been posted the link becomes that customer's tracking page. *Copy message* and
  *WhatsApp* give you a ready-written text to send.
- **Tradesman links** are made from their business name plus a random ending, so a link
  can't be guessed from the name. The PIN is the second lock: five wrong tries locks the
  link for 15 minutes, then an hour, six hours, a day. You can see a PIN, issue a new one
  (which signs them out everywhere), or switch a tradesman off.

- **Tradesmen** and **Customers** each have a **Search** button, which narrows the list
  with every letter, and an **Area** button with towns to tick. **See jobs** on anyone
  lists their jobs, and can put just those on the map. For a tradesman that is their own
  jobs, others they have priced, or open ones in their trade.
- A customer is every job with the same account, mobile or email. A name alone never
  joins two jobs, and if one customer's jobs have different names, all are shown.

### The home page and the public map

`/` is for tradesmen and customers: **Login as a…** and **Register as a…** on each side,
with reasons to join, and a big **See the public map** button. Your own sign-in is
`/admin` (a small link at the bottom; `/login` still gets there).

The public map (`/map`) needs no account. Open, real jobs are pins; each opens a preview
with the kind of work, the title, a sentence of the description (dropped if it looks like
contact details), the town and a shaded circle about a kilometre wide. Photos open;
videos show their first frame and "Video playback available with an account". Nothing
names the customer or gives the address. Pins that would overlap share one with a count.

### On the map

- A job's pin is its first photo. Hover for a preview, click for a bubble, **Open info**
  for everything.
- Jobs too close to draw separately share a stacked pin with a count. Click it to zoom in
  until they part. Jobs on exactly the same spot (two customers in one postcode) can't
  part, so their pin offers a short list to pick from instead.
- **Select trades** opens a list to tick (a tradesman starts on their own, and the last
  choice is remembered on that device). It and the search box filter the list and the map together.
- Beside it, three boxes: **With photos**, **No photos** and **All**. One is always chosen,
  and all three are always on screen, so anybody missing a job can see why. Remembered on
  that device like the trades.
- Each pin has a small red calendar on its bottom left: how many days ago the job was
  posted, so an old one stands out without opening it.
- The map updates itself every few seconds: a job a customer has just sent drops in
  without a refresh.
- On a computer with no graphics card (a remote desktop, a virtual machine, a preview
  pane inside another app) the full map can't run, so the app switches by itself to a
  simpler one drawn with ordinary image tiles. Same pins, same cards, same links; it
  moves a whole zoom level at a time and its background is OpenStreetMap's standard map.
  Add `?map=lite` or `?map=gl` to the address to try one or the other.

Links are built from whatever address the app is being viewed at. While it runs on
`localhost` the links only work on this machine; they become shareable once the app is
hosted on a real domain.

### Map, Board, Sheet

The switch beside the Admin pill shows the same jobs three ways.

- **Map**: where they are.
- **Board**: a column for each stage and a card for each job. Moving a card to another
  column is what moves the job on. There are three ways to move one: drag it; press the
  hand on a card to pick it up, then press where it goes (the easy way on a phone); or
  from the keyboard, Tab to a card, Space to pick it up, the arrow keys to choose a
  column and Space to drop it. The toast that follows has an **Undo**.
  Each column from Awarded to Internal adds up its jobs in grey beside its name: what the
  tradesman is paid where somebody is on the job, otherwise what you charge.
- **Sheet**: a row for each job, with what you pay, what you charge and the margin.
  Press a heading to sort, a stage to filter, and **Export** for a spreadsheet of what
  is showing. Click a figure under **You charge** to change it where it stands.

Pressing a card or a row opens the job, the same window the map opens.

#### Which pipeline is it in?

**All Jobs** keeps the drag-and-drop board and archive. The other three tabs group the
same jobs by what needs doing. Search works across each tab. Open the card to act on it.
The payment columns follow the actual payments, so moving a card cannot settle a balance.

- **Incoming** shows new enquiries (paused), open jobs and those with prices to review.
  Work started or finished without anyone assigned appears under **Needs assignment**.
- **Internal** is for your own work. In Tradesmen, open the person's menu, choose
  **Team and margin on their prices**, tick **Internal team member** and save. This affects
  new awards only. A zero margin alone does not make someone internal. Finishing a team
  job raises no subcontractor invoice. Ask for payment if needed. Once the work is finished
  and the customer balance is clear, the job moves to **Complete**.
- **Subcontractors** tracks both payments. After finishing, check the work photos and
  request the customer balance if needed. Once the customer has paid, check the invoice
  and payout. A manual payment to the subcontractor leaves any customer balance visible.
  **Complete** requires both the customer's balance to be clear and the invoice to be paid.

An award appears immediately. **Booked** means a confirmed job with an agreed visit
still to come. At the UK visit time it appears under **In progress**. A confirmed job
without an agreed time goes straight to **In progress**.

The summary counts matching real jobs outside the archive. Received includes early and
partial payments. Customer balance covers finished work. Scheduled Stripe transfers are
part of the amount owed to subcontractors. Estimated gross profit uses finished charges
plus late fees less supplier invoices, recorded direct costs and refunds beyond any excess
payment. It excludes unrecorded costs and work without a known charge or cost. In the pipeline tabs, grey totals show
charges, customer balances in collection columns and invoice totals in the payout column.

### Finding one tradesman or customer among many

On **Tradesman** or **Customer**, the dark box that says who you are looking as opens a
finder where the job list was. It is built for there being hundreds of them.

![The finder: every tradesman in the list and on the map, with towns and trades to tick](screenshots/admin-people.webp)

- **The top line is a search**, and the list follows every letter. Type a name, a town,
  a trade, or any mix. Every word has to fit, so `blackpool` is everybody in Blackpool,
  `electrician` is every electrician in the country, and `blackpool electrician` is only
  the ones who are both. It knows what people call a trade: `sparky`, `roofer`, `joiner`.
- **Towns and trades can be ticked**, as many of each as you like, on top of what is
  typed. The figure beside each one is how many people ticking it would show, given
  everything else that is set.
- **Tradesmen, Customers, or both.** The tradesman box starts on tradesmen and the
  customer box on customers. Tick the other to see both together: who is in a town, and
  who there wants what they do. A customer here is one job of theirs, and is found by
  the work they want as well as by who they are.
- **The map shows the same people**, as pins, in place of the jobs, and re-frames on
  them as the list changes. A tradesman goes where their Google listing says they are
  when a lookup has said, and otherwise where their postcode is. Somebody with neither
  is in the list, marked *not on map*. People too close to draw apart share a pin with
  a count, like jobs do.
- **Press somebody in the list** to see the app as them. Press a pin for a card that
  says who they are, with the same button on it. Escape, **Done** or the box itself puts
  the finder away.

### Prices and your margin

Every price a tradesman sends has two figures: what the tradesman is paid, and what the
customer sees. The customer's is the tradesman's (with any VAT they add) plus your usual
margin, to the nearest pound. With a usual margin of 25%, a tradesman's £200 is shown to
the customer as £250. Customers only ever see that one total.

- **Change one price.** On the price's card in the job window, click the figure under
  *The customer sees* and type a new one, or click the margin and type a percentage.
  The customer's page follows within a few seconds, without them refreshing. *Back to*
  your usual margin puts it on that again.
- **Change the usual margin.** **⋯ → Usual margin**. Every price you haven't given a
  figure of its own follows straight away. Prices already agreed don't move.
- **Give one tradesman a margin of their own.** On their card in **Tradesmen**,
  **⋯ → Margin on their prices**. Use 0 for your own business, so that a price you put in
  yourself reaches the customer as it stands. Leave it empty to go back to the usual margin.
- **The customer accepts.** Each price on their page has **Accept this price**. They say
  how they are paying, tick six boxes ([What each side agrees to](#what-each-side-agrees-to))
  and confirm the figure. It is agreed at the figure on their screen: if you or the
  tradesman changed it a moment before, they are told the new figure instead and nothing
  is agreed.
- **Or you accept for them**, as if you had agreed it over the phone: **Accept this
  price** on the card. You can type the figure you settled on. You can't tick their
  boxes: their page asks them to confirm the price and the terms the next time they
  open it, and your job window says it is waiting on them.
- **Then the tradesman confirms.** Accepting a price moves the job to Awarded and gives
  that tradesman the address. They press **Book it in**, tick seven boxes, and only then
  is it In progress. (You can book it in for them; they are then asked to tick the boxes
  themselves.) Two yeses: the customer's, then the tradesman's.
- **Handle a job's prices yourself.** The switch at the top of a job's prices hides them
  from that customer. They see how many are in and nothing else, and you agree the
  price with them the way you always have.
- A tradesman who changes their price keeps whatever margin you had set on it, so
  putting a price up can't quietly eat your margin.
- Once a price is accepted its figure is the record of what was agreed, and can't be
  edited. **Choose again** reopens the job and forgets the agreement.
- The numbering on the customer's page (*Price 1*, *Price 2*) is the order the prices
  came in, and your cards carry the same numbers, so "I'll take price 2" on the phone
  means the same thing at both ends.

Only the tradesman's structured answers go to the customer (start date, whether
materials are included, how long it takes). The note a tradesman writes is for you,
and a "how long" that reads like a phone number or a web address is left out.

### What each side agrees to

The app runs on one arrangement, and every sentence in it is worded for that:
**the customer's contract is with you** (Sleak Property Services). You do the work or
have a tradesman do it as your subcontractor. The customer pays you, you pay the
tradesman, and you answer to the customer for the work. Your margin is where the risk
of that is priced in.

| Who | When | What they tick |
| --- | --- | --- |
| Customer | Sending a job | That what they have said is accurate, and the work is theirs to arrange. |
| Customer | Accepting a price | That they agree to the price, when it is due and the terms. That they have read and agree to the scope of works. That their contract is with Sleak Property Services. That they will pay on time and report problems promptly, which doesn't affect their legal rights. A private customer also chooses when the work should start. |
| Tradesman | Booking a job in | That they will do it with reasonable care and skill, safely and legally. That they have read the customer's lists and agree to both scopes. That they are insured and qualified for it (Gas Safe for gas). That extras are agreed with you in writing first. That they will put their own work right and cover your reasonable losses. That they aren't paid without before and after photos or videos. That they won't take money from the customer, or arrange the job or extras privately. |

- **Nothing is ticked for anybody.** Every box starts empty, and the button behind it
  stays off until each has been pressed.
- **A customer says how they are paying**, as a private customer or as a business, and
  is told what follows from it beside the boxes. A private customer can cancel within
  14 days and is charged modest interest if they pay late; a business has no
  cooling-off and owes statutory interest and a fixed sum.
- **A private customer has to say when the work should start**: as soon as possible,
  or after their 14 days to cancel. It is never assumed. Work started inside those 14
  days without the customer asking for it is work they needn't pay for if they cancel,
  so the choice is theirs to make in so many words. If they choose to wait, your job
  window and the tradesman's both show the first day it can start, and nothing is bought before it.
  This right is the law: a box can't take it away. Asking for an early start means they
  pay a fair share for what has been done if they cancel, and can't cancel once all the work is finished.
- **Cancelling is free until the tradesman arrives for an agreed visit**, with a full
  refund of anything paid. After that the customer pays a fair share of the price for
  work done (nothing if none has been), and the full price once the job is complete.
  There is no call-out, travel or set fee for cancelling. Inside a private customer's
  14 days, work done is only charged for if they asked for an early start. Three steps
  beside every price say so, and it has a box of its own. The app doesn't work out or
  add a charge: you do, and show them how. **You** still pay a tradesman's fair costs
  if they had set off.
- **A customer can ask to cancel**, with **Cancel this job** on a job whose price was
  accepted. Asking cancels nothing: they are told "Cancellation pending, subject to
  checks" (and that it's allowed if they're inside their 14 days with nothing started).
  You get a notification, the card on the board says **Cancel asked**, and the job shows
  what to check: days since acceptance, the 14 days, an early start, the visit, photos of
  the work. The tradesman sees that the customer asked (never why) and can agree, which
  cancels it; or you cancel it, or turn it down with a note the customer reads. A
  cancelled job is archived with its agreement kept. Refunds are still yours to make.
- **Alert Local Tradesman**: on every job's card on the map, and at the top of its window.
  It texts up to 10 within 20 miles, for real, open jobs. Your own tradesmen who do that trade come
  first (they need that trade on their profile, a mobile, and a postcode or Google listing) and are told to log in. An AI
  agent (Claude), started by a webhook, finds the rest on Google, and the app adds
  them to GoHighLevel and texts them a link to a page with the kind of work, the rough
  area and all the job's photos and videos. It needs no PIN, so check the pictures first. Replies arrive in GoHighLevel.
  It needs `T3_TRADES_WEBHOOK_URL`, `OUTREACH_AGENT_KEY` (32 characters or more),
  `TRADES_FROM_NUMBER`, `PUBLIC_URL`, and the GoHighLevel and Google Places settings.
- **You pay tradesmen within 14 days** of the job being finished and the photos being
  uploaded, and aim for 1 to 7. The 14 days stand even if the customer hasn't paid.
- **Abuse isn't tolerated, either way.** The terms say anyone found, on documented
  evidence, to have been abusive is removed. Hear both sides and keep the evidence. To
  remove somebody, use **Switch off** on a tradesman or an account, and revoke a customer's link.
- **Each side says what is and isn't included.** The customer has to add at
  least one photo or video (you don't, and can add them later with **Edit**) and lists what they want
  included and left out. Each tradesman sends a scope with their price. Both see the
  other's and agree to it, and copies are kept with what they agreed. Until a price is
  accepted, the customer can change their lists, and each tradesman then has to check
  their price before it can be accepted. Contact details, and tradesmen's prices and
  names, are refused.
- **The two sides agree a day and arrival time.** Once a price is accepted, either
  suggests one and the other agrees or suggests another. It is booked once both agree and
  the tradesman has pressed **Book it in**. Suggesting another time cancels the old one.
- **Once it's booked, both can add it to a calendar** (Google, or a file for Apple, Outlook
  and others), and both are texted: when it's booked, then 1 hour and 10 minutes before.
  Texts stop if the visit is called off. The app doesn't text anyone to say so, and
  calendar entries don't update by themselves. **What they agreed** shows each text and
  any problem. A text is never sent twice, so one that fails isn't retried: ring them.
- **Both sides agree the money goes through you.** The customer ticks that they'll pay
  only you, and that money paid to the tradesman doesn't count. The tradesman ticks that
  they won't take any.
- **Only the person themselves can agree.** You can accept a price or book a job in for
  somebody, and the job moves on, but nothing is written down as agreed by them. They
  are asked to tick the boxes the next time they open the job. There is no button of
  yours that does it.
- **What they ticked is kept, word for word**, with the figure it was about, when, how
  they got in and from which address: **What they agreed** in the job's window. The
  sentences are the app's own. A request only ever says which boxes were ticked, so
  nobody can be recorded as agreeing to something they weren't shown.
- **The full terms are at `/terms` (customers) and `/terms/trades` (tradesmen)**, open to
  anybody. They quote your payment terms as they stand today. **Have a solicitor read
  both before you rely on them**: they were written to be fair and plain, not by a
  lawyer.
- **Jobs agreed before this was added are left alone.** Nobody is chased to tick
  anything for a price that was accepted before there were boxes.

### Getting paid by customers

- **Nothing is asked for until the work is finished.** When a job is completed, the
  customer's page shows what they owe and the day it is due by: the day
  it is finished, unless you give them longer (**⋯ → Payment terms**).
- **But they can pay early.** From the moment a customer has accepted a price and ticked the
  terms themselves, their page has a purple **Pay £X now** button. Nothing is due yet, so it
  shows no date and nothing can be late. Once the job is completed they're asked as above, and
  **Stop asking** still takes the button away. Whatever a customer has paid shows as a green
  **Customer paid** badge on the job's board card (*Customer paid £X* while some is still to
  pay). The **Paid** column still means you've paid the tradesman. If a paid-for job is
  cancelled, review the amount and use **Operations → Finance** for a card refund.
- **They pay online or by bank transfer.** Online means card, Apple Pay, Google Pay or,
  for private customers and up to £4,000, Klarna, which decides who it accepts. Your
  account details for a transfer are shown too, and you record a transfer yourself once it
  arrives. The button takes them to Stripe's own payment
  page and brings them back. The money goes to your Stripe account. The app never sees
  a card number, and takes no figure from anybody: what is charged is what the job
  owes, worked out on the server.
- **A job is only ever marked as paid because Stripe said so.** Arriving back at the
  "payment received" page proves nothing: the app asks Stripe each time. A customer who
  pays and closes the tab is still marked as paid the next time you or they look.
- **Money that reaches you another way is yours to write down**: **Record a payment** in
  the job's window, with the date and a reference. It can be taken back if it was a
  slip. For a card payment, use **Finance** to refund it and check the remaining charge.
- **What is asked for is what you are charging** (**You charge**, under Money), which
  starts as the price they agreed. Change it and their bill follows.
- **It only asks by itself where that is safe**: the customer was shown the price here,
  and it was agreed after there were terms to agree to. For any other job (one whose
  prices you kept hidden, one from before, a demo job) press **Ask for payment**
  yourself, or don't. **Stop asking** takes the bill off their page. A job you or a tool
  put in for a customer, with no price they accepted here, is one of these: set **You
  charge** under Money, then **Ask for payment**. Until you do, its board card says **No
  charge set** or **Not asked to pay**, and their page has no button and no bank details.
- **Anybody can be put on a job under way or finished, at any point.** With nobody on it
  (you did it yourself, or it was agreed off the app) press **Say who's doing it** under
  Prices; with somebody, **Change** beside their name. Pick the tradesman, Sleak Property
  Services included, and enter their price: it's accepted for the customer, and the job stays
  in its stage. What the customer is charged and asked to pay stays as it was. Changing who it
  is drops the last one's booking, agreed day and unpaid invoice (a finished job gets a new
  one), and a customer shown prices is asked to tick the boxes again. Once you've paid the
  tradesman on it, undo that payment first (drag the card back to Completed).
- **Mark as paid** records everything still owed as paid today, in one press. **Record a
  payment** is for part of it or another day, and works on a job with no charge set: what
  they paid becomes what you charge.
- **Who put a job in** is on its board card and in its window: **Customer posted** (through
  their link or account), **Added by you**, or **Added by API** (with the key's name in the
  window, such as the tool posting jobs from GoHighLevel).
- **Paying late.** A job past its date shows as overdue to you both. Your window works
  out what could be added: for a private customer, interest at your rate above the
  Bank of England base rate (4% above to start with), for a business the statutory 8%
  above base plus the fixed £40, £70 or £100. **Nothing is ever added by itself.** You
  press **Add late charge**, the customer's bill shows it as a line of its own, and you
  can take it off again. Don't add it to an amount somebody is disputing in good faith.
- **Keep the base rate up to date** under **⋯ → Payment terms** when the Bank changes
  it. The app keeps each change with its date, so interest is worked out at the rate
  that applied on each day, and a business's rate is frozen at the last 30 June or
  31 December as the law has it.
- **A tradesman is told none of this**: not what the customer owes, not that they paid.
  You pay the tradesman whether or not the customer has paid you.

### Profiles: what a customer goes on

The cheapest price isn't always the one a customer wants. Next to each price they are
shown who is behind it, without being told who: a blurred photo, the first letter of
the name, an **ID verified** tick, a **Public liability** tick, and up to four figures.

| On the price | Where it comes from |
| --- | --- |
| A round photo, blurred until they accept | The tradesman adds it, and you pass it. It is shrunk and redrawn on their phone before it is sent. |
| One letter, and a smudge where the rest of the name would be | The first letter of the business's name (or the person's, if they have no business name). The rest is not sent at all. |
| **ID verified**, a blue tick. Hollow and grey when it isn't | You, once you have looked at the photo of their passport or driving licence and the selfie they sent ([ID checks](#id-checks)), or seen it in person. Nobody else can give it. |
| **Public liability · £2m**, a red tick | Their insurance, once you have checked it against the certificate, and only until the day it runs out. Nothing is shown before or after. |
| **G** ★ 4.8 (127) | Their Google listing: stars and how many reviews |
| **f** ★ 4.6 (38) | Their Facebook page: stars and how many reviews |
| **Y** ★ 4.7 (12) | Their Yell.com listing: stars and how many reviews |
| **Ltd · 10 years** | Their company at Companies House: years since it was incorporated |

- **The tradesman fills it in** from their account, under **Profile**. Each of the four
  has a box and a magnifying glass: they type their business name, press it, and
  pick their own from what comes up.
- **Or you do it for them.** **Tradesmen → ⋯ → Profile and ID** is the same panel, with
  three things only you can do: give the tick, confirm a link is really theirs, and type
  figures in.
- **Nothing a tradesman adds is shown to a customer until you have checked it.** Anybody
  can point at a well-reviewed business that isn't theirs. A link they add waits, the
  way bank details do, until you press **It's theirs**. Their card under Tradesmen turns
  amber and says what there is to check. If they later point at a different listing, it
  goes back to waiting.
- **That goes for the photo too.** A picture can have a phone number or a van's
  signwriting in it, and a customer isn't told who a price is from until the job is
  theirs. A photo a tradesman adds waits until you press **It's fine**; a new one waits
  again. One you add yourself is shown straight away.
- **Yell's figures are typed in, and so are Facebook's until Facebook is connected**, by
  you or the tradesman, because nothing looks them up. Yours are approved as you save
  them. A tradesman's, and any change they make later, are hidden from customers until
  you approve them. You can add or change them with the **pencil** beside the tick and
  cross, anywhere those are. A tradesman can never type over figures a service gave.
- **Google's and Companies House's are never typed by the tradesman.** Picking a result sends back only
  which one it was; the stars, the count and the date are read from Google or Companies
  House by the server, and read again about once a week.
- **Where a search isn't connected**, nobody has to know their own link or company
  number: the box takes the name of the business, just as typed, and keeps it for you to
  find. (A link or a number works too, if they have it.) Their card says there is
  something to check; in their profile a **Look it up** button opens Google Maps,
  Facebook, Yell or Companies House with the name already searched for. Press **Change** to
  paste the link you found, then add the figures. A customer sees nothing of it until
  you have. That is how Yell always works, how Google and Companies House work until a
  key is added, and how Facebook works until Meta has approved an app for it.
  **⋯ → Connections** shows which are connected.
- A company that has been dissolved or struck off shows nothing.
- **Public liability insurance** is typed in: who it is with, how much it covers and the
  day it runs out, with a photo of the certificate. A tradesman adds it under
  **Profile**; you can add it for them with the pencil. Theirs waits for you, like
  everything else they add. **The tick goes by itself the day after the cover runs
  out**, and they are told to add the new policy. The certificate is yours to open and
  nobody else's: its owner is told it has arrived and is not sent it back.
- **While a customer is choosing, the photo is blurred and the name is one letter.** The
  blurring is done on the server, which keeps a small blurred copy beside the photo: a
  person can be seen in it, and no face, lettering or number plate can be made out.
  That copy is all a customer's phone is sent. The clear photo isn't sent and then
  hidden; it isn't sent. The same goes for the name: one letter is sent, and the smudge
  after it is drawn, the same width for everybody.
- **Once a price is accepted** the customer is told the business's name and sent the
  clear photo, with the same tick and figures beside them. Only for the price they
  accepted: the others stay as they were, and then go.
- The tradesman's own profile shows them the blurred version, so they know what a
  customer sees.

A customer with a letter, a star rating, a review count and a number of years could,
with some effort, work out who a tradesman is before accepting. The rest of the name
and every link are kept back, so it is not handed to them, but it is not impossible
either.

### A portfolio of their work

A tradesman can add up to 12 photos of work they have done, from **Profile**, and so can
you for them. A customer choosing between prices can look through them next to the price,
without being told whose they are.

- **Each lot needs a box ticking**: that there is nothing personal in the photos. No phone
  numbers, names, addresses, logos, number plates or faces. The words they ticked are kept
  with each photo.
- **Each photo waits for you.** These are shown to customers clear, not blurred, because
  they show work, so you look first. One you add yourself is passed as you add it. A cross
  needs a reason, which the tradesman is shown.
- They are never sent to another tradesman, and they go when the tradesman is deleted.

### Reviews, both ways

Once a job is completed and the tradesman has submitted their photos of the work, each
side can leave one review of the other: the customer rates the tradesman (quality,
punctuality, communication, friendliness, tidiness) and the tradesman rates the customer
(communication, friendliness, whether the job was ready, and whether it was as described).

- **Stars count straight away. Words wait for you.** Words with a phone number, an email,
  an address or either side's name in them are refused as they are typed in, and nothing
  written is shown to anybody until you press **Show the words**.
- **Nobody is named.** A customer reads a tradesman's reviews next to that tradesman's
  price. A tradesman reads a customer's on any job of theirs they can see, beside one
  letter of the customer's name.
- There is no "pays on time": a tradesman is never told whether a customer has paid.
- You can't leave a review for anybody.

### Saying yes or no

Each tradesman has seven things to check: ID, photo, public liability insurance,
Google, Facebook, Yell and Companies House. Each has a green tick and a red cross, hollow until you choose. They are the
same buttons wherever you open somebody: their card under **Tradesmen** (**Show
checks**), **Profile and ID**, their name on a price in a job's window, **Profile and
checks** on either map of people, **Checks** while you are seeing the app as them, and
the ID review window (for everything but the ID, which that window decides itself).

- **Tick**: done, and customers can see it. A link needs its figures first.
- **Cross**: customers can't see it. The tradesman gets a red alert in the app, and
  their Profile says what to do again. It isn't texted or emailed. Doing it again puts
  it back to undecided.
- Press a filled one again, or **Undo**, to go back.
- **If they have sent ID pictures**, either button opens them first. If not, the tick
  means you have seen it in person, and the cross asks them to send it.

### The purple tick: a biometric check through Stripe

Beside the blue tick there is a purple one. A tradesman with an account presses
**Verify with Stripe** in their **Profile** and is taken to Stripe's own page, where they
photograph their passport, driving licence or ID card and take a live selfie. Stripe matches
the two. When it has, the shield turns from a purple outline to solid purple, and customers
see **Biometric ID verified** next to their prices. Customers don't see an empty one.

- Stripe keeps the photos; the app only keeps whether it passed. If it didn't, the tradesman
  is told why in plain words and can try again (three times a day).
- Coming back from Stripe's page proves nothing: the app asks Stripe itself.
- You see it on their card in **Tradesmen** (*Biometric* or *No biometric*) and in their
  profile, where you can take the tick away. You can't give it: only Stripe's answer can.
- Each finished check costs a little on your Stripe account, so no more than 40 can be
  started in a day by everybody together.

A slim bar across the top of a tradesman's map nudges them to add what's missing from their profile:
Google reviews, a Facebook page, Companies House if they're limited, photo ID and the purple
tick. **Add now** opens their profile; the cross (or *Not now*) hides it on that device
for a week. Anything added and waiting for you counts as added.

### ID checks

A tradesman can get the blue tick without meeting you. In their **Profile** there are
two boxes: a photo of their passport or driving licence, and a selfie. A marker beside
the tick counts them in, grey at *0 of 2* and green from *1 of 2*.

![The two pictures side by side, with three things to tick before the tick is given](screenshots/admin-id-review.webp)

**ID checks**, the fourth setting of the pill, is your list of who has sent something
and hasn't got the tick yet. The number on it is how many have sent both and are
waiting on you. Like jobs, it can be looked at three ways:

![The list of ID checks: who has sent something, and how far each has got](screenshots/admin-id-checks.webp)

- **Map**: a pin for each of them where they are, coloured by how far they have got, and
  the list beside it.
- **Board**: four columns. **Part sent** (one picture in), **Ready to check** (both in,
  yours to look at), **Sent back** (asked to send them again) and **Verified** (ticked
  in the last two weeks, so there is something to look back at).
- **Sheet**: a row each, to sort, search and filter by stage.

Pressing somebody opens their two pictures side by side, with their profile photo to
hold against them. Press a picture to see it as big as the screen allows.

- **Verify** is greyed out until you have ticked three lines: it is a passport or a
  photocard licence and hasn't run out; the face on it is the face in the selfie; the
  name on it is the name you have for them.
- **Send back** asks why (too blurred, part cut off, the selfie doesn't match, run out,
  not a passport or licence, the name is wrong) and takes a line of your own. They are
  told, in those words, and asked to send both again.
- A card can be dragged to **Verified** or **Sent back** on the board. That opens the
  same window: the tick is only ever given with the pictures in front of whoever gives it.
- **I've seen their ID**, in a tradesman's own profile, still gives the tick straight
  away for somebody whose passport you have looked at in person. Anything they had sent
  in is deleted when you press it.

What happens to the pictures:

- **Both are deleted the moment you decide**, either way. All that is kept of a check is
  the tick, the day it was given and a line in the activity list.
- **Anything nobody has decided on is deleted after 30 days**, and the tradesman is
  shown the date. So is anything sent by somebody you delete.
- **Only you are ever sent one.** The tradesman is told a picture has arrived and is
  never shown it again; there is no address they, a customer or another tradesman can
  load it from. Sending one needs their account: a four-digit PIN is not enough.
- **They are encrypted before they touch the disk**, in a folder of their own
  (`data/id-checks/`), under names that say nothing about whose they are.

A person looking at two photos is not the same as a checking service: it proves that
somebody has a document with that face on it, not that the document is real. See
[Checking ID with a service](configuration.md#checking-id-with-a-service).

### Stages

| Stage | What it means | What moving a job here does |
| --- | --- | --- |
| **Paused** | Not shown to tradesmen | Hides it. Prices already sent are kept. |
| **Open** | On the map, collecting prices | Coming back from a later stage hands every price back as live, so you can choose again. |
| **Awarded** | A price has been accepted, by the customer or by you for them | Asks whose price the customer has agreed to, if nobody has it yet. They get the full address. |
| **In progress** | The tradesman has confirmed | They can do this themselves with **Book it in**. |
| **Completed** | The work is done | Raises the tradesman's invoice, and asks the customer to pay ([Getting paid by customers](#getting-paid-by-customers)). They can do this themselves with **Mark as finished**. |
| **Paid** | Finished and the tradesman settled | Asks for the date and reference, and marks the invoice as paid. (Whether the customer has paid you is shown in the job's window, not by a stage.) |
| **Internal** | Finished, and done by you, so there's no tradesman to pay | Takes away the tradesman's unpaid invoice and raises none, with or without somebody down on the job (yourself, say). An invoice can't be paid while it's here, so nobody is paid twice, by hand or by a Stripe payout. The customer is still asked to pay you as usual. Also **Internal job** in the job's window. A job whose tradesman has been paid can't go here; dragging it back to Completed makes it an ordinary job again. |

Archived jobs are kept but taken off the map and the board; **Archive** on the board
shows them, and bringing one back puts it where it was. A paid job can only go back to
Completed (which undoes the payment), so a settled job can't be reopened by a slip of
the hand.

A tradesman who can't do a job after all presses **I can't do it**: their price is
withdrawn, everyone else's is live again, and the job is back on the map.

### Paying tradesmen

- An invoice (`INV-1001` and up) is raised when a job that was awarded to somebody is
  completed. It is for the agreed price, with VAT worked out from how they priced it:
  none, already included, or 20% on top.
- **Two ways to pay them.** By bank transfer from your own bank, as before: **Record
  payment** writes down the date and the reference (your note), so you and the tradesman
  both have it. Or **through Stripe**, once they have linked it (below).
- **Paying through Stripe** (Stripe Connect, from 11 December 2026). A tradesman with an
  account opens **Bank** and presses **Link Stripe**. Stripe's own page asks for their bank
  details and checks who they are; none of it comes here, and Stripe is told only our id for
  them. Only they can do it, never you for them. Once Stripe says their account can take
  transfers, their card says **Linked**.
- **Automatic payouts.** For a tradesman who has linked Stripe, a finished job's invoice is
  paid by itself **two days after the customer's money has cleared**: not when they press
  pay, but when the money is really yours (a card payment once Stripe says it's available;
  a bank transfer once you have recorded it, which you only do once it's in your bank). It
  needs their before and after photos too, and the customer to have paid the whole charge.
  It is always at least two days after it was scheduled, so you always have time to look.
  The board card says **Payout** and the day. In the job's window, under the invoice, the
  **Stripe payout** box says when it goes, or what it is waiting for, with:
  - **Stop** (or **Don't pay automatically** before it is scheduled) and **Resume**;
  - **Pay by Stripe now**, whatever the customer has done: your decision. Without their
    photos you tick **Pay anyway**, as when paying by hand;
  - **Try again now**, when one failed. A failure (not enough in your Stripe balance, say)
    is shown on the card and in the box, and is **never retried by itself**;
  - **It's been reversed**, after you reverse a transfer in Stripe's dashboard: it asks
    Stripe, and only then puts the invoice back to unpaid. A Stripe payment can't otherwise
    be undone here.
- **Nobody is paid twice.** Recording a payment by hand calls off any payout still waiting.
  An internal job raises no invoice, so nothing is ever paid for it. While a payout is going
  through, the invoice can't be paid, changed or moved. Each transfer is sent once, with a
  key Stripe recognises if it is asked twice, and one whose answer was lost is looked for in
  Stripe before it is tried again. Invoices raised before 11 December 2026 are only paid by
  hand (or by **Pay by Stripe now**), in case one was paid off the app without being marked.
- **The money comes from your Stripe balance.** A card payment's own money is used where it
  covers the invoice. For a job the customer paid by bank transfer, there has to be enough
  in your Stripe balance already; if Stripe moves your balance to your bank every day, the
  payout fails and says so, and you pay that one by bank transfer instead.
- **What a tradesman is told doesn't change.** They are paid within 14 days of finishing,
  whether or not the customer has paid, and are never told whether the customer has. The
  automatic payout is only how the money usually gets there sooner: if a customer is slow
  to pay, you still pay the tradesman within the 14 days, by hand or with **Pay by Stripe now**.
- **No photos, no payment.** A tradesman is told when they book a job in that they aren't
  paid until they have uploaded before and after photos or videos of the work (choose
  them or drag them on; up to 12 each half, 7 of them videos of up to 700 MB), and press
  **Submit** when they are all in. They can then send their invoice from their account:
  **Upload your invoice**, or **Auto-generate invoice** from their saved details. You
  download it from **Invoices** or the job. They add them from
  the job. When you record their payment you are shown whether both are in; if not, you
  have to tick **Pay anyway**. The rule is yours to waive, never to forget. The photos
  are in the job's window under **Before and after photos and videos**: yours and theirs to see,
  and nobody else's.
- You can correct an invoice's amount until it has been paid.
- **Bank details** can be entered by the tradesman in their account, or by you under
  **Tradesmen → Payment details**. Details a tradesman enters or changes show as **to
  check** until you press **I've checked these with them**. Ring them first, on a
  number you already have: changing where money is sent is exactly what somebody with a
  stolen login would do. Details you type in yourself are taken as checked.
- **What you charge** is filled in with the agreed figure when a price is accepted. You
  can change it afterwards (extras, a discount) and that stays with you: the customer
  goes on seeing the figure they agreed, and no tradesman is ever sent either. The
  margin is what you charge less what you pay.
- VAT here is plain 20%. CIS deductions and the VAT reverse charge for construction are
  not worked out: change the amount by hand where they apply, and ask your accountant
  how they should be handled.

### Accounts

Nobody needs one. Links and PINs do everything they did before. An account is a second
way in, with an email and a password, that also remembers things.

- **A tradesman** makes one from their link once their PIN is in: their initials, top
  right, or the foot of the job list. Their name and business are filled in from what
  you entered. After that they can sign in at `/account` on any device and land on
  their own map. Behind the account are their invoices, bank details and the details
  they keep on file (address, VAT number, UTR). A PIN alone never opens these: it is
  four digits, and this is where the money goes.
- **A customer** makes one from their tracking page after sending a job (**Save your
  details**). From then on `/account` lists every job of theirs, and **Post a job**
  needs no link.
- **Anybody can register from the home page**, as a tradesman or a customer, with the
  same two codes as below; a code is texted to the mobile they type, which is what proves
  it's theirs. Links you hand out still work as before.
- **A tradesman who registers themselves sees no jobs at first.** They have to add at
  least two of: photo ID, a profile picture, a public liability certificate, or their
  Google, Facebook or Yell page. An amber banner on their map says what's left. Adding is
  enough to see jobs; you still check each thing before a customer is shown it.
- **One email can have both kinds of account**, a tradesman's and a customer's, each with
  its own password. Somebody with both gets a pill at the top of the map to switch.
- **Two codes, one to the email and one to the mobile.** Sending the form doesn't make
  the account. A six-digit code goes to the email address and a different one is texted
  to the mobile, and the account exists once both have been typed in. Each code gets
  five tries, and a new one can be asked for three times. Only UK mobiles are texted.
- **The text goes to the mobile you already have for them.** For a tradesman that is
  the number on their card under Tradesmen. For a customer it is the one they gave with
  their job. The form shows it with most of it hidden (`07••• •••123`) and there is
  nowhere to type another: holding a tradesman's link and PIN is all it takes to ask
  for an account, and a code that went wherever the asker said would prove nothing. If
  their number has changed, change it on their card first.
- **If you have no mobile for them, they can type one, and its code comes to you.** It
  is never sent by itself, even when a sending service is connected. You are shown the
  number in red, with the one you do have (a landline, say) beside it, so you can ring
  them before you pass anything on.
- **The app makes the codes and checks them. A service only carries them.** Each code
  is made here, kept here as a scrambled copy that can't be read back, and compared
  here with what the person types. Nothing is asked of GoHighLevel, Twilio or anybody
  else about whether a code is right.
- **GoHighLevel sends them, to people who are already in your contacts there.** For a
  text, the mobile on file has to be a contact's own number; for an email, the address
  has to be a contact's own. The message then shows in that contact's conversation
  like any other. Unless `GHL_ADD_CONTACTS=1` is set (see [Settings](configuration.md)), the app adds nobody: a
  contact added from outside can set off the automations that run on a new lead, and a
  tradesman making an account is not a lead. Anybody who isn't a
  contact gets their code from you, as below. To have somebody's codes sent for you,
  add them in GoHighLevel yourself, with the same mobile and email.
- **A code GoHighLevel couldn't send comes to you instead.** GoHighLevel takes a message
  and only says afterwards whether it went, so the app asks after each one a couple of
  seconds later. One it has given up on (an account has a daily limit on texts, and
  somebody may have asked not to be texted) is treated as not sent. A text that fails
  later than that, because a phone is off for days, isn't caught: the person can ask for
  a new code, and that contact's conversation in GoHighLevel shows what happened to it.
- **Whatever nothing could send, you pass on.** An amber marker with
  a key appears at the top of your screen when somebody is waiting, and takes you to
  **Accounts → Waiting for their codes**. Each code has **Email it**, **Text it** and
  **WhatsApp** buttons that open a message to the address it belongs to. Use the
  buttons: a code only proves the address is theirs if that is where it went. Never
  read one out to somebody who rings. Each one says whose link it came through. The
  **×** removes a sign-up, for somebody you don't know or who has given up; they can
  start again from their link.
- **Codes you pass on last a day; codes a service sends last 15 minutes.** You may not
  see a sign-up for hours, so the person is told they needn't wait: they can close the
  page, and the boxes are there when they open the same link again on the same device.
  A code a service sent is never shown to you here. (One sent through GoHighLevel can
  be read in that contact's conversation there, by anybody who can sign in to it.)
  See [Settings](configuration.md).
- Passwords are stored as one-way hashes. You never see or set one. For a forgotten
  password, **Accounts → Make a password reset link** and send it to them yourself; it
  works once, for a day.
- Eight wrong passwords in a row pause sign-in on that account for fifteen minutes.
- Under **Accounts** you can switch one off (it is signed out everywhere; their link
  still works) or remove it (only the sign-in goes; jobs, prices, invoices and bank
  details stay).

## Adding jobs from other tools

Developers and tools (including Claude) can add jobs, with photos and videos, through an API.

1. Go to **⋯ → API keys** and make a key for each person or tool. It's shown once. **Copy the
   developer guide** copies everything they need to send with it. Never put a key in Git.
2. They follow the guide, or use [`scripts/post-job.mjs`](../scripts/post-job.mjs). It's one file
   that only needs Node:

   ```bash
   SLEAKFIX_API_KEY=sfk_... node scripts/post-job.mjs job.json photo.jpg video.mp4
   ```

3. The job arrives **paused**, so tradesmen can't see it until you've checked it and put it
   live. A request can send `"status": "open"` to skip that.

Each job needs an `externalId` saying where it came from, like `ghl:<message id>`. The same one
never makes a second job. A key can add jobs and check the ones it added, and nothing else. Each
can add 50 jobs a day. Turning one off stops it straight away and leaves its jobs alone.

The API doesn't connect to GoHighLevel itself. Whoever is posting the job (a developer's
automation, or Claude when asked) reads the message there, downloads its files, and sends them here.

## Where your data lives

Everything the app stores is in the `data/` folder (not in git), apart from videos once
Cloudflare R2 is connected:

- `data/sleakfix.db`: the database (SQLite)
- `data/uploads/`: photos and videos
- `data/id-checks/`: the pictures of ID that are waiting for you to look at them,
  encrypted. Usually empty: a picture is deleted when you decide, and after 30 days if
  you haven't. (`ID_CHECKS_DIR` moves it, and where `data/` is backed up it should: see below.)
- `data/secret.key`: the key that signs sessions and encrypts PINs, bank details and
  those pictures

Back up that folder and you have backed up the app. Delete it and the app starts fresh
with the demo data. Keep the key with the database: without it, stored PINs and bank
details can't be read back and would have to be entered again.

Videos move out once Cloudflare R2 is connected (the `R2_*` settings in
[configuration](configuration.md)). Each real job's videos are copied to a private bucket
and to a second, locked one that is their backup, and a video is deleted from this server
only when both copies have been checked against it. Every before and after photo and
video is copied there as well, and kept for six months after the job is finished, or
longer while its invoice is unpaid. `scripts/get-backup.mjs` gets files back out of the
backup. Without R2, videos stay in `data/uploads/`, and are only as safe as your backup
of that folder.

Pictures of ID are the one thing that should *not* be in a backup: deleting one means
nothing if a copy from ten minutes ago is kept for a month. Left inside `data/`, a
backup of the folder would hold whatever was waiting when it was taken, encrypted, with
the key beside it. So where `data/` is backed up, set `ID_CHECKS_DIR` to somewhere that
isn't. Nothing is lost by leaving it out: a picture that goes missing is one a tradesman
is asked to send again.

## Messages, notifications and visits

![The booked job conversation with both agreements and the confirmed visit](screenshots/admin-inbox.webp)

When you open a job as admin, **Customer and trade chat** previews the latest exchange.
Select **View history** for every direct conversation, newest first, including earlier
bidders, withdrawn prices, survey requests and archived jobs. **Load older messages**
goes back another 50 entries. Blocked messages are labelled so you know they were never
delivered. Customer and trade support threads stay separate in the inbox.

![Admin viewing the customer and tradesperson conversation inside a job](screenshots/admin-history.webp)

Sign in and press the bell. Search for a job title or reference, or open **Job messages**
inside a job. A customer can also choose **Ask about this price** beside a specific offer.
An account is needed for conversations. The existing link and PIN routes still work for
posting, quoting, booking and completing work.

- Each visible offer has a separate conversation. Another bidder cannot read it.
  Once awarded, the direct conversation stays with the winner. A trade can request a
  survey before quoting. The request opens a separate conversation while the job is open.
- Select **Visits on** to see agreed appointments for a day in time order. Two visits for
  the same trade cannot be agreed for the same time. A trade can post **On my way**,
  **Delayed**, **On site**, **No access** or **Return visit needed**. These are updates.
  Changing the booking still requires agreement on the new day and time.
- The bell counts unread messages. A popup takes you to the conversation. Proposals,
  agreements, price updates, the work and payment requests appear in the relevant
  conversations. Payment notices go to the customer desk only. The inbox displays the
  latest 100 entries in each conversation. Background browser alerts are optional for
  this tab and depend on browser support. Use **Device alerts** for notifications after closing the app.
- If a real job has no submitted price after a day, the desk gets one reminder. This
  does not text nearby tradespeople. Use **Alert Local Tradesman** separately.
- The quote form saves drafts and a reusable scope template in that tab. A valid-until
  date is optional. Once it passes in the UK, the trade must send a fresh price.
- If taking a photo is unsafe, a customer can request a callback by text where a business
  number is configured. They still have to send the text. Staff can enter a job without
  media and add the pictures later.

### Moderating direct conversations

Keep contact and payment on Sleak Fix. A suspected phone number, outside contact request,
private price or payment arrangement is held before delivery. The sender can rewrite it.
An ordinary message can also be reported. Use **Report message** with a reason. A report
goes to support and leaves the original conversation intact.

From the admin inbox choose **Review blocked or reported messages**. Check the evidence,
hear both sides in their separate support conversations and record the reason for any
decision. **Pause chat for 24 hours** applies to direct conversations across that account.
**Restore chat** lifts it early. The person can still reach support to appeal and use the
job and payment controls. A chat pause never deducts a fee or withholds an invoice.
The filter can make mistakes and cannot observe what people do outside the app.

Under **Manage staff**, give each support worker a separate name and password
of at least 14 characters. They sign in at `/staff`. They can read and reply to customer
support conversations. The admin retains access to direct chat moderation, trade support,
price changes, documents, bank details and payment decisions. Disable a staff account to
end access. Support replies appear under the staff member's name in the activity log.

### Extras, problems and payment records

Use the customer support conversation for changes to the job. **Propose extra** records
the scope and additional amount. A signed-in customer sees the new total and can decline
or accept with an obligation to pay. A changed base price invalidates a pending offer.
An admin cannot accept an extra on the customer's behalf.

On completion, **Looks good** acknowledges the work. It moves no money. **Report a problem**
opens a case under the job reference. Requests for payment and automatic transfers pause
for review. Check any in-flight checkout or transfer before taking another action.
**Resolve case** records the outcome for the customer. Keep watching the supplier deadline
even while a case is open. Customers with a visible paid or part-paid bill can download
a text record of the scope, approved extras, receipts and recorded refunds.

### Daily admin checks

1. Open **Needs attention** on the board. Check cancellations, cases, failed transfers,
   overpayments, missing evidence, approaching supplier deadlines, old offers and visits
   without an agreed time. Use **Follow-up** in the customer desk to record the source,
   owner, next action, review day or reason lost. Those fields are private to admin.
2. Enter wages, parts and other direct costs under **Job costs**. The board shows cash
   received after refunds, balances, subcontractor debt and estimated gross profit.
   **Export CSV** downloads the filtered real jobs. Only recorded costs count.
3. Confirm the switch when assigning an internal job to an outside trade. A completed
   subcontracted job raises an invoice. A team job has no supplier payout.
4. Review a bill against the agreement, the chosen start and the visit. Identical files
   cannot serve as both before and after evidence. Check the content yourself too.
   Automatic transfers require submitted evidence and cleared funds. A stop follows
   the job if its invoice changes. Review a reversed transfer before resuming. Where
   Stripe's response is unclear, reconcile it in Stripe before any manual payment.
5. Use **Operations → Finance** for card refunds. Log an external refund only
   after confirming it was sent. Review supplier balances separately.
   A customer paying late does not extend the 14-day commitment to the tradesperson.

Stripe Identity can verify an account holder's document and selfie. Only Stripe can
provide that verification tick. The admin's own ID review remains a separate check.

## Running the business

Use the chart button **Operations** next to the inbox. The owner sees every tab.
Other people sign in at `/staff` with a separate account from **Staff & activity → Manage staff**.
Choose their role before creating the account. Disable an account to end its access.

| Role | Work available |
| --- | --- |
| Dispatch | Award a submitted price, suggest a visit on behalf of the trade, accept a customer's suggestion, add crews, vans and leave |
| Regional | Assign and schedule within one postcode district, using existing crews |
| Support | Read and reply at the customer desk, assign open complaints and set deadlines |
| Verification | Check public listings and record qualification checks, including register references and expiry dates |
| Finance | View business figures and balances, enter advertising spend, request refunds and check their progress |
| Super admin | All of the above, private documents, direct conversation history, conduct and case decisions, staff management and final refund approval |

The activity list shows the last 150 entries. Staff changes, dispatch, verification,
finance and review decisions are recorded. A support reply records the job reference.
Private messages stay in their own conversations. ID and insurance photos remain
restricted to the owner. Verify qualifications with the issuing body and record the
result in **Checks**. This private register never grants a public badge.

### Dashboard

![Business dashboard with cash, costs, jobs at risk and performance by source](screenshots/admin-operations.webp)

Today, week from Monday and month use UK calendar dates for receipts less refunds.
Earned revenue covers completed jobs. Estimated gross profit uses completed jobs
with known figures, deducting subcontractor invoices, direct costs and refunds
other than returned overpayments. The combined estimate also deducts recorded
advertising. Missing costs can overstate the estimate. Example jobs are excluded.

Use the breakdown to compare sources, trades, tradespeople, areas and months.
Enquiries won counts jobs with a current award. First price measures time to the
earliest quote among jobs with prices. Spending replaces the previous figure for
that source and day. Use consistent source names. Acquisition cost divides spend by
distinct customers attributed to their earliest retained award. Account, mobile or
email matches group repeat jobs, so shared details affect the estimate. Check **Jobs at risk** for
overdue bills, open problems, cancellations, failed transfers and day-old enquiries
still waiting for a price. Review supplier deadlines even when no transfer is planned.

### Schedule

![Weekly planner and controls for jobs, crews and leave](screenshots/admin-schedule.webp)

Choose day, week or month. Drag a job onto a date or select it from the list.
Review the time, minutes on site, travel before arrival and crew before saving.
A suggestion still needs the other side to agree. A blank crew reserves the
whole business. Different crews can work at once unless they share a van.
Keep the same van label each time. Leave covers the first and last day.
The calendar defaults to one hour on site and no travel. The assigned trade
sees the crew and travel allowance. Use the job conversation for arrival and
delay updates. These are estimates sent by the tradesperson, with no GPS tracking.

### Work photos with a poor connection

Open the job before losing signal. Choose before or after photos as usual.
Wait for the saved message before closing the page. An encrypted copy stays in
this browser until the server confirms receipt. The queue retries on reconnect
and when you reopen the same trade link. Check the count, retry or discard a
failed item, then check both sets on the job before submitting. Keep the originals
until the photos appear on the job. Clearing site data, changing the trade link
or losing the device can make an unsent photo unavailable. Videos need a connection.

### Alerts and case reviews

Under the bell, open **Device alerts when the app is closed** and allow notifications.
Choose messages, bookings, prices and support or billing updates. Tradespeople can
also opt into matching jobs within 20 miles of their saved base. On iPhone use
the Home Screen app. Delivery depends on browser support, connectivity and device
settings. A device receives generic reminders, with the details inside the app.
Turn alerts off before signing out on shared equipment.

In **Reviews**, open a dispute by job reference. The default deadline is seven days.
Support can assign a handler and update the deadline. Each party can submit
a private account and up to eight photos. The owner can inspect both accounts,
job conversations and recorded agreements. Record remedial work, a refund decision,
dismissal or an agreed resolution with a reason. Closing resumes normal collection
rules. Process any refund in Finance separately and confirm the remaining charge.

Choose conduct measures only after reading the evidence and hearing both sides.
Options include a written warning, a 24-hour chat pause, a seven-day suspension
from new work, an investigation hold or permanent exclusion from new work.
Existing commitments, support and money remain available. People can appeal from
their private history. The owner can uphold a decision or lift the restriction.
No fee or removal is applied automatically by the message filter.

### Card refunds

In **Finance**, choose the job and original receipt. Request the full remaining
amount or a smaller amount with a reason. Check whether a subcontractor has
already been paid. Only the owner can approve sending the refund to Stripe.
A request puts automatic payout on hold. Rejection does not send money.

The app checks pending replies in the background. **Check status** looks up the
same request. If a reply is unclear, do not send another refund. Reconcile with
Stripe. Only a confirmed success changes the refund ledger. Customer refunds
never take money back from a tradesperson. Record the supplier review against a
paid invoice and settle any amount still owed separately. Use **Log refund** only
for refunds already made outside the app. Never log an in-app refund twice.

## Still manual or limited

- Sending a customer their link, password reset, agreement or reminder by email.
- Reading Facebook ratings automatically, until Meta has approved an app for it.
- Showing the customer approved handover images. Work evidence stays private.
- CIS deductions and the VAT reverse charge on an invoice.
- Videos over 700 MB. Bigger ones than 8 MB are sent in parts, because Cloudflare turns away
  any request over 100 MB. Uploads stop when the server is down to its last 5 GB of space.
- Restoring a deleted job with one button. `scripts/get-backup.mjs` gets its videos, and its before and after photos, out of the backup.
- Uploading trade qualification documents. Record external register checks in Operations. An insurance certificate has to be a photo or a screenshot: a PDF isn't taken.
