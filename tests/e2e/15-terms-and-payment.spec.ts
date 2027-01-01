import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { request as playwrightRequest, type APIRequestContext, type Page } from "@playwright/test";
import { addPrice, AGREED, bookIn, createLink, createTradesman, CUSTOMER_JOB, customerPhoto, enterPin, expect, mapReady, moveJob, openPinGate, SEED_MEDIA, stripeAsked, test, textsTo, tickTerms, visitor, type Tradesman } from "./support/fixtures";

// What each side ticks, the customer paying the business by card, the photos a tradesman isn't paid
// without, and the insurance tick. The customer's contract is with the business throughout.

type Agreement = { party: string; stage: string; what: string; amountPence: number | null; payingAs: string | null; earlyStart: boolean | null; via: string; ticked: { id: string; text: string }[] };
type AdminView = {
  id: string;
  ref: string;
  status: string;
  payingAs: string | null;
  agreements: Agreement[];
  customerToConfirm: boolean;
  tradesmanToConfirm: boolean;
  notBefore: string | null;
  bill: { asked: boolean; dueOn: string | null; pricePence: number | null; lateFeePence: number; paidPence: number; duePence: number; payments: { method: string; status: string; amountPence: number }[] };
  workPhotos: { phase: string; url: string }[];
  invoice: { id: string; status: string; photos: { before: number; after: number } } | null;
};

async function adminJob(admin: APIRequestContext, id: string): Promise<AdminView> {
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: AdminView[] };
  return feed.jobs.find((j) => j.id === id) as AdminView;
}

/** A job its customer sent through a link (box ticked), with one price on it: £100 from the tradesman, £140 to the customer. */
async function pricedJob(admin: APIRequestContext, baseURL: string, title: string, tradesman: [string, string]) {
  const link = await createLink(admin, "Terms Customer");
  const customer = await playwrightRequest.newContext({ baseURL });
  const sent = await customer.post(`/api/c/${link.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(customer, link.token)], title, customerName: "Terms Customer" } });
  expect(sent.status(), await sent.text()).toBe(201);
  const job = (await sent.json()) as { id: string; ref: string };
  const trade = await createTradesman(admin, tradesman[0], tradesman[1]);
  const quoteId = await addPrice(admin, job.id, trade.id, 10000);
  return { token: link.token, job, trade, quoteId, customer };
}

async function openWonJob(page: Page, trade: Tradesman, title: string) {
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  await page.getByRole("radio", { name: /My work/ }).click();
  await page.getByTestId("job-row").filter({ hasText: title }).click();
  await page.getByTestId("open-info").click();
  return page.getByTestId("won-card");
}

/** Opens a job that somebody has, from the admin's list: those are under Awarded, not Open. */
async function openAwarded(page: Page, title: string) {
  await page.getByRole("radio", { name: /Awarded/ }).click();
  await page.getByTestId("job-row").filter({ hasText: title }).click();
  await page.getByTestId("open-info").click();
  return page.getByTestId("job-detail");
}

// These tests give seven days to pay, so the dates have room to move. Whatever one sets is put back.
test.beforeEach(async ({ admin }) => {
  expect((await admin.put("/api/admin/settings", { data: { paymentDays: 7, householdPercent: 4 } })).status()).toBe(200);
});
test.afterEach(async ({ admin }) => {
  await expect(async () => expect((await admin.put("/api/admin/settings", { data: { paymentDays: 7, householdPercent: 4 } })).status()).toBe(200)).toPass({ timeout: 10_000 });
});

test("from the first tick to paid by card: both sides agree, the photos go in, and the customer pays the business", async ({ admin, adminPage, browser, baseURL }) => {
  test.setTimeout(150_000);
  const title = "Terms: radiator leaking at the valve";
  const { token, job, trade } = await pricedJob(admin, baseURL as string, title, ["Tessa Terms", "Terms Heating"]);
  // Sending the job was their first tick.
  expect((await adminJob(admin, job.id)).agreements.map((a) => [a.party, a.stage])).toEqual([["customer", "post"]]);

  /* The customer accepts: how they are paying, six boxes, and what they are told beside them. */
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  const tracker = customer.page.getByTestId("tracker");
  await tracker.getByTestId("accept-option").click();
  const accepting = customer.page.getByTestId("accept-dialog");
  await expect(accepting).toContainText("Go ahead at £140?");
  // Nothing to tick until they have said how they are paying, and nothing ticked for them.
  await expect(accepting.getByTestId("accept-confirm")).toBeDisabled();
  await expect(accepting.locator('[data-testid^="tick-"]')).toHaveCount(0);
  await accepting.getByTestId("paying-household").click();
  await expect(accepting.locator('[data-testid^="tick-"][data-checked="true"]')).toHaveCount(0);
  await expect(accepting.getByTestId("tick-terms")).toContainText("I'm booking this work at £140, due within 7 days of the work being finished, and I agree to the terms.");
  await expect(accepting.getByTestId("tick-terms").getByRole("link", { name: "Read the terms" })).toHaveAttribute("href", "/terms");
  await expect(accepting.getByTestId("tick-contract")).toContainText("my contract is with Sleak Property Services");
  await expect(accepting.getByTestId("tick-pay")).toContainText("This doesn't affect my legal rights.");
  await expect(accepting.getByTestId("cancel-steps")).toContainText("Cancel for free");
  await expect(accepting.getByTestId("tick-options")).toContainText("I understand my cancellation options");
  await customer.page.screenshot({ path: ".playwright/shots/cancel.png" });
  await accepting.getByTestId("tick-options").scrollIntoViewIfNeeded();
  await customer.page.screenshot({ path: ".playwright/shots/cancel-box.png" });
  const notes = accepting.getByTestId("agree-notes");
  await expect(notes).toContainText("Payment is due within 7 days of the work being finished.");
  await expect(notes).toContainText("4% a year above the Bank of England base rate");
  await expect(notes).toContainText("You can cancel within 14 days of accepting");
  // The six boxes alone aren't enough for a private customer: they have to say when the work should start.
  for (const id of ["options", "terms", "scope", "contract", "pay", "direct"]) await accepting.getByTestId(`tick-${id}`).click({ position: { x: 22, y: 22 } });
  await expect(accepting.getByTestId("accept-confirm")).toBeDisabled();
  await expect(accepting.getByTestId("start-early")).toContainText("Start as soon as you can. I'm asking for the work to begin within my 14 days to cancel.");
  await expect(accepting.getByTestId("start-wait")).toContainText("Wait until my 14 days to cancel are up. Nobody is sent out, and no materials are bought, before");
  await accepting.getByTestId("start-early").click();
  await accepting.getByTestId("start-wait").click();
  await expect(accepting.getByTestId("start-early")).toHaveAttribute("aria-checked", "false");
  await expect(accepting.getByTestId("start-wait")).toHaveAttribute("aria-checked", "true");
  await expect(accepting.getByTestId("accept-confirm")).toBeEnabled();
  // Two of three isn't agreement.
  await accepting.getByTestId("tick-pay").click({ position: { x: 22, y: 22 } });
  await expect(accepting.getByTestId("accept-confirm")).toBeDisabled();
  await accepting.getByTestId("tick-pay").click({ position: { x: 22, y: 22 } });
  // This scenario finishes today. The wait option must prevent immediate completion.
  await accepting.getByTestId("start-early").click();
  await accepting.getByTestId("accept-confirm").click();

  const agreed = tracker.getByTestId("price-agreed");
  await expect(agreed).toContainText("You accepted £140");
  await expect(agreed.getByTestId("cancel-by")).toContainText("Your 14-day right to cancel lasts until");
  await expect(tracker.getByTestId("confirm-terms")).toHaveCount(0);
  // From acceptance they can pay at any time (Jordan, 10 December 2026): nothing is due yet, so no date and nothing late.
  const early = tracker.getByTestId("bill");
  await expect(early).toContainText("Pay now, or when it's done");
  await expect(early.getByTestId("bill-when")).toContainText("Nothing is due until the work is finished");
  await expect(early.getByTestId("pay-card")).toHaveText("Pay £140 now");

  let seen = await adminJob(admin, job.id);
  expect(seen).toMatchObject({ status: "awarded", payingAs: "household", customerToConfirm: false });
  expect(seen.notBefore).toBeNull();
  expect(seen.agreements[1]).toMatchObject({ party: "customer", stage: "accept", amountPence: 14000, payingAs: "Private customer", earlyStart: true, via: "link" });
  expect(seen.agreements[1].ticked.map((t) => t.id)).toEqual(["options", "terms", "scope", "contract", "pay", "direct", "early"]);

  /* The tradesman books it in: seven boxes, and no payment without photos. */
  const trader = await visitor(browser);
  const won = await openWonJob(trader.page, trade, title);
  await expect(won).toContainText("Your price of £100 was accepted");
  const detail = trader.page.getByTestId("job-detail");
  await expect(detail.getByTestId("not-before")).toHaveCount(0);
  await expect(detail).not.toContainText("£140");
  await won.getByTestId("confirm-job").click();
  const booking = trader.page.getByTestId("book-dialog");
  await expect(booking.locator('[data-testid^="tick-"]')).toHaveCount(7);
  await expect(booking.locator('[data-testid^="tick-"][data-checked="true"]')).toHaveCount(0);
  await expect(booking.getByTestId("tick-photos")).toContainText("I won't be paid for this job until they are uploaded");
  await expect(booking.getByRole("link", { name: "the terms for tradesmen" })).toHaveAttribute("href", "/terms/trades");
  await expect(booking.getByTestId("book-confirm")).toBeDisabled();
  await booking.getByRole("button", { name: "Cancel" }).click();
  await expect(won).toHaveAttribute("data-status", "awarded");
  await bookIn(trader.page);
  await expect(won).toHaveAttribute("data-status", "in_progress");

  /* Before and after photos: asked for plainly, and theirs to add. */
  const photos = detail.getByTestId("work-photos");
  await expect(photos).toHaveAttribute("data-in", "false");
  await expect(photos.getByTestId("photos-rule")).toContainText("To be paid for this job, upload before and after photos or videos of the work here.");
  await trader.context.setOffline(true);
  await photos.getByTestId("add-before-file").setInputFiles(path.join(SEED_MEDIA, "gutter.jpg"));
  await expect(trader.page.getByTestId("photo-queue")).toContainText("waiting to send");
  await expect(photos.getByTestId("work-before")).toHaveAttribute("data-count","0");
  // Lose the acknowledgement after storage. The next upload must return the original photo.
  await trader.page.route(/photos\?.*uploadId=/,async route=>{await route.fetch();await route.abort()},{times:1});
  const interrupted=trader.page.waitForEvent("requestfailed",r=>r.url().includes("uploadId="));
  await trader.context.setOffline(false);
  await interrupted;
  await trader.page.evaluate(()=>globalThis.dispatchEvent(new Event("online")));
  await expect(trader.page.getByTestId("photo-queue")).toHaveCount(0,{timeout:35000});
  await expect(photos.getByTestId("work-before")).toHaveAttribute("data-count", "1", { timeout: 20_000 });
  await expect(photos).toHaveAttribute("data-in", "false");
  await photos.getByTestId("add-after-file").setInputFiles([path.join(SEED_MEDIA, "fence-front.jpg"), path.join(SEED_MEDIA, "fence-panels.jpg")]);
  await expect(photos.getByTestId("work-after")).toHaveAttribute("data-count", "2", { timeout: 30_000 });
  await expect(photos).toHaveAttribute("data-in", "true");
  await expect(photos.getByTestId("photos-rule")).toContainText("Both are in. Press Submit");
  // They load for the tradesman who took them, and for nobody without a way in.
  const mine = await photos.getByTestId("work-photo").first().locator("img").getAttribute("src");
  expect((await trader.context.request.get(mine as string)).status()).toBe(200);
  const stranger = await playwrightRequest.newContext({ baseURL });
  expect((await stranger.get(mine as string)).status()).toBe(401);

  await won.getByTestId("finish-job").click();
  await trader.page.getByRole("button", { name: "Yes, it's finished" }).click();
  await expect(won).toHaveAttribute("data-status", "completed");
  await expect(won).toContainText("Add and submit your before and after evidence");

  /* The work is finished, so the customer is asked to pay, and pays by card. */
  const bill = tracker.getByTestId("bill");
  await expect(bill).toHaveAttribute("data-state", "due", { timeout: 15_000 });
  await expect(bill.getByTestId("bill-due")).toHaveText("£140");
  await expect(bill.getByTestId("bill-when")).toContainText("The work is finished. Please pay by");
  await expect(agreed.getByTestId("cancel-by")).toHaveCount(0);
  await expect(bill.getByTestId("pay-ways")).toContainText("Klarna");
  for (const words of ["Test Company LTD", "12345678", "00-11-22", "Your Name or Address"]) await expect(bill.getByTestId("pay-transfer")).toContainText(words);
  await expect(bill.getByTestId("pay-only")).toContainText("Only pay Sleak Property Services");
  await bill.getByTestId("pay-card").click();

  // They are on the payment service's page now (a stand-in for it here), for exactly what they owe.
  const checkout = customer.page.getByTestId("stub-checkout");
  await expect(checkout).toBeVisible({ timeout: 20_000 });
  expect(customer.page.url()).toContain("/stripe-checkout/cs_test_e2e");
  await expect(checkout.getByTestId("stub-amount")).toHaveText("£140.00");
  await expect(checkout.getByTestId("stub-name")).toHaveText(`Sleak Fix job ${job.ref}`);
  const asked = await stripeAsked();
  const made = asked.checkouts.find((c) => c.name === `Sleak Fix job ${job.ref}`);
  expect(made).toMatchObject({ amount_total: 14000, currency: "gbp", description: "Plumbing, Manchester" });
  expect(made?.sent["payment_method_types[0]"]).toBe("card");
  expect(made?.sent["payment_method_types[1]"]).toBe("klarna");
  expect(made?.success_url).toMatch(/\/paid\/[A-Za-z0-9]{32}$/);
  // Nothing sent to it says who they are or where they live, and never the link that opens their job.
  const everything = JSON.stringify(made?.sent);
  for (const never of ["Terms Customer", "07700", "3 Test Row", "M1 1AE", token, "radiator"]) expect(everything, never).not.toContain(never);

  await checkout.getByTestId("stub-pay").click();
  const back = customer.page.getByTestId("paid-page");
  await expect(back).toHaveAttribute("data-state", "paid", { timeout: 20_000 });
  await expect(back).toContainText("Payment received");
  await expect(back.getByTestId("paid-amount")).toContainText("£140 has been paid to Sleak Property Services");
  await back.getByTestId("paid-back").click();
  await expect(customer.page).toHaveURL(new RegExp(`/c/${token}$`));
  await expect(customer.page.getByTestId("tracker").getByTestId("bill")).toHaveAttribute("data-state", "paid", { timeout: 15_000 });
  await expect(customer.page.getByTestId("tracker").getByTestId("bill")).toContainText("Paid: £140");

  /* The admin sees all of it: who ticked what, the photos, and the money in. */
  seen = await adminJob(admin, job.id);
  expect(seen.bill).toMatchObject({ asked: true, pricePence: 14000, paidPence: 14000, duePence: 0, payments: [{ method: "card", status: "paid", amountPence: 14000 }] });
  expect(seen.agreements.map((a) => [a.party, a.stage])).toEqual([["customer", "post"], ["customer", "accept"], ["tradesman", "book"]]);
  expect(seen.invoice?.photos).toEqual({ before: 1, after: 2 });

  const a = adminPage;
  const window = await openAwarded(a, title);
  await expect(window.getByTestId("bill-admin")).toHaveAttribute("data-state", "paid");
  await expect(window.getByTestId("bill-payments")).toContainText("£140 online");
  const agreements = window.getByTestId("agreement");
  await expect(agreements).toHaveCount(3);
  await expect(agreements.nth(1)).toContainText("Customer: accepted the price");
  await expect(agreements.nth(1)).toContainText("£140 · private customer · asked for it to start as soon as possible");
  await agreements.nth(1).getByText("What they ticked").click();
  await expect(agreements.nth(1)).toContainText("I'm booking this work at £140, due within 7 days of the work being finished, and I agree to the terms.");
  await expect(agreements.nth(2)).toContainText("Tradesman: booked it in");
  await expect(window.getByTestId("admin-work-before")).toHaveAttribute("data-count", "1");
  await expect(window.getByTestId("admin-work-after")).toHaveAttribute("data-count", "2");
  expect((await a.context().request.get(seen.workPhotos[0].url)).status()).toBe(200);
  expect((await stranger.get(seen.workPhotos[0].url)).status()).toBe(401);

  // Paying the tradesman: the photos are in, so there is nothing to tick.
  await window.getByTestId("record-payment").click();
  const pay = a.getByTestId("payment-dialog");
  await expect(pay.getByTestId("photos-check")).toHaveAttribute("data-in", "true");
  await expect(pay.getByTestId("pay-anyway")).toHaveCount(0);
  await pay.getByTestId("confirm-payment").click();
  await expect(window.getByTestId("invoice")).toHaveAttribute("data-status", "paid");

  // The tradesman was never told what the customer paid, or that they had.
  const feed = JSON.stringify(await (await trader.context.request.get(`/api/t/${trade.urlKey}/feed`)).json());
  // (Field names, not figures: a figure could turn up inside a timestamp by chance.)
  for (const hidden of ["bill", "duePence", "paidPence", "payingAs", "agreements", "cs_test", "pi_e2e"]) expect(feed, hidden).not.toContain(hidden);
  await stranger.dispose();
  await customer.context.close();
  await trader.context.close();
});

test("a price accepted for somebody, or a job booked in for them, waits for their own ticks: the admin can't tick for anybody", async ({ admin, adminPage, browser, baseURL }) => {
  const title = "Terms: accepted over the phone";
  const { token, job, trade, quoteId } = await pricedJob(admin, baseURL as string, title, ["Bea Booked", "Booked Building"]);
  expect((await admin.post(`/api/admin/jobs/${job.id}/award`, { data: { quoteId, customerPricePence: 15000 } })).status()).toBe(200);
  expect(await adminJob(admin, job.id)).toMatchObject({ status: "awarded", customerToConfirm: true, payingAs: null });

  // The admin, signed in, can't confirm it for them, whichever door is tried.
  expect((await admin.post(`/api/c/${token}/confirm`, { data: { pricePence: 15000, ...AGREED } })).status()).toBe(403);
  expect((await adminJob(admin, job.id)).customerToConfirm).toBe(true);
  // And their own job window says who it is waiting on.
  await expect((await openAwarded(adminPage, title)).getByTestId("customer-to-confirm")).toContainText("The customer hasn't ticked the terms");

  // The customer opens their link and is asked.
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  const card = customer.page.getByTestId("tracker").getByTestId("confirm-terms");
  await expect(card).toContainText("Please confirm £150");
  await expect(card.getByTestId("confirm-terms-button")).toBeDisabled();
  // A business is told about statutory interest and gets no cooling-off box.
  await card.getByTestId("paying-business").click();
  await expect(card.getByTestId("agree-notes")).toContainText("8% a year above the Bank of England base rate, plus a fixed sum of £40, £70 or £100");
  await expect(card.getByTestId("agree-notes")).toContainText("no 14-day cancellation period");
  await expect(card.getByTestId("start-early")).toHaveCount(0);
  // A private customer is asked when the work should start, and can ask for it straight away.
  await card.getByTestId("paying-household").click();
  await expect(card.getByTestId("start-early")).toContainText("Start as soon as you can");
  // Ticking moves nothing but the panel's own scroll. (The hidden checkbox once sat far below its row, and pressing it
  // dragged the whole panel up to find it, leaving it cut off with blank space underneath.)
  for (const id of ["options", "terms", "scope", "contract", "pay", "direct"]) await card.getByTestId(`tick-${id}`).click({ position: { x: 22, y: 22 } });
  const shifted = await card.evaluate((el) => {
    const out: string[] = [];
    for (let up = el.parentElement; up; up = up.parentElement) if (up.scrollTop > 0 && !/auto|scroll/.test(getComputedStyle(up).overflowY)) out.push(`${up.className} by ${up.scrollTop}`);
    return out;
  });
  expect(shifted).toEqual([]);
  for (const id of ["options", "terms", "scope", "contract", "pay", "direct"]) {
    const apart = await card.getByTestId(`tick-${id}`).evaluate((row) => {
      const r = row.getBoundingClientRect();
      const b = (row.querySelector("input") as HTMLInputElement).getBoundingClientRect();
      return b.top >= r.top - 2 && b.bottom <= r.bottom + 2;
    });
    expect(apart, id).toBe(true);
    await card.getByTestId(`tick-${id}`).click({ position: { x: 22, y: 22 } });
  }
  // A figure that isn't the agreed one confirms nothing.
  expect((await customer.context.request.post(`/api/c/${token}/confirm`, { data: { pricePence: 14000, ...AGREED } })).status()).toBe(409);
  await tickTerms(card, { early: true });
  await card.getByTestId("confirm-terms-button").click();
  await expect(customer.page.getByTestId("tracker").getByTestId("confirm-terms")).toHaveCount(0, { timeout: 15_000 });
  await expect(customer.page.getByTestId("tracker").getByTestId("price-agreed")).toContainText("Price agreed: £150");

  let seen = await adminJob(admin, job.id);
  expect(seen).toMatchObject({ customerToConfirm: false, payingAs: "household", notBefore: null });
  expect(seen.agreements.at(-1)).toMatchObject({ party: "customer", stage: "accept", amountPence: 15000, earlyStart: true });
  await expect(adminPage.getByTestId("job-detail").getByTestId("customer-to-confirm")).toHaveCount(0, { timeout: 15_000 });

  // The same on the tradesman's side: booked in for them, the job moves and the boxes wait.
  await moveJob(admin, job.id, "in_progress");
  expect(await adminJob(admin, job.id)).toMatchObject({ status: "in_progress", tradesmanToConfirm: true });
  expect((await admin.post(`/api/t/${trade.urlKey}/jobs/${job.id}/progress`, { data: { action: "agree", agree: ["care", "scope", "cover", "extras", "right", "photos", "direct"] } })).status()).toBe(403);
  await expect(adminPage.getByTestId("job-detail").getByTestId("tradesman-to-confirm")).toContainText("The tradesman hasn't ticked the terms", { timeout: 15_000 });

  const trader = await visitor(browser);
  const won = await openWonJob(trader.page, trade, title);
  await expect(won).toHaveAttribute("data-status", "in_progress");
  const asked = trader.page.getByTestId("trade-to-agree");
  await expect(asked).toContainText("Please confirm the terms for this job");
  // With a box missing they haven't agreed.
  expect((await trader.context.request.post(`/api/t/${trade.urlKey}/jobs/${job.id}/progress`, { data: { action: "agree", agree: ["care", "scope", "cover", "extras", "right"] } })).status()).toBe(400);
  await asked.getByTestId("agree-job").click();
  const dialog = trader.page.getByTestId("book-dialog");
  await expect(dialog).toContainText("Confirm the terms for this job");
  for (const id of ["care", "scope", "cover", "extras", "right", "photos", "direct"]) await dialog.getByTestId(`tick-${id}`).click({ position: { x: 22, y: 22 } });
  await dialog.getByTestId("book-confirm").click();
  await expect(trader.page.getByTestId("trade-to-agree")).toHaveCount(0, { timeout: 15_000 });

  seen = await adminJob(admin, job.id);
  expect(seen.tradesmanToConfirm).toBe(false);
  expect(seen.agreements.at(-1)).toMatchObject({ party: "tradesman", stage: "book", amountPence: 10000, via: "pin" });
  await customer.context.close();
  await trader.context.close();
});

test("the admin asks, stops asking, records money that came another way and adds a late charge: the customer's bill follows", async ({ admin, adminPage, browser, baseURL }) => {
  const title = "Terms: bill kept by hand";
  const { token, job, quoteId, customer: api } = await pricedJob(admin, baseURL as string, title, ["Liam Late", "Late Lintels"]);
  expect((await api.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 14000, payingAs: "business", agree: AGREED.agree, scopeSeen: 1 } })).status()).toBe(200);
  // Nothing is asked for until the work is done, though they could pay early: no date, nothing late.
  const before = ((await (await api.get(`/api/c/${token}`)).json()) as { job: { bill: { early: boolean; dueOn: string | null; duePence: number } } }).job.bill;
  expect(before).toMatchObject({ early: true, dueOn: null, duePence: 14000 });
  await moveJob(admin, job.id, "completed");
  expect((await adminJob(admin, job.id)).bill).toMatchObject({ asked: true, pricePence: 14000, duePence: 14000 });

  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  const bill = customer.page.getByTestId("tracker").getByTestId("bill");
  await expect(bill.getByTestId("bill-due")).toHaveText("£140");

  // The admin's side of the same job.
  const a = adminPage;
  const panel = (await openAwarded(a, title)).getByTestId("bill-admin");
  await expect(panel).toHaveAttribute("data-state", "due");
  await expect(panel.getByTestId("bill-admin-due")).toHaveText("£140");
  await expect(panel.getByTestId("paying-as")).toHaveAttribute("data-value", "business");

  // £40 arrives by bank transfer and is written down.
  await panel.getByTestId("bill-record").click();
  const form = panel.getByTestId("bill-record-form");
  await form.getByLabel("Amount").fill("40");
  await form.getByLabel("Reference").fill("BACS TERMS");
  await form.getByTestId("bill-record-save").click();
  await expect(panel.getByTestId("bill-admin-due")).toHaveText("£100");
  await expect(panel.getByTestId("bill-payments")).toContainText("£40 recorded by you");
  await expect(bill.getByTestId("bill-due")).toHaveText("£100", { timeout: 15_000 });
  await expect(bill.getByTestId("bill-lines")).toContainText("Paid so far");

  // A charge for paying late only ever goes on because the admin put it there, and the customer is shown it as what it is.
  expect((await admin.post(`/api/admin/jobs/${job.id}/bill`, { data: { action: "late_fee", amountPence: 4350, note: "30 days late" } })).status()).toBe(200);
  await expect(bill.getByTestId("bill-due")).toHaveText("£143.50", { timeout: 15_000 });
  await expect(bill.getByTestId("bill-lines")).toContainText("Charge for paying late");
  await expect(panel.getByTestId("bill-admin-lines")).toContainText("Late charge");
  // The card payment they start now is for the new figure, worked out by the server.
  const started = await customer.context.request.post(`/api/c/${token}/pay`, { data: { amountPence: 1, pricePence: 1 } });
  expect(started.status()).toBe(200);
  const { url } = (await started.json()) as { url: string };
  expect((await stripeAsked()).checkouts.find((c) => url.endsWith(c.id))).toMatchObject({ amount_total: 14350, status: "open" });
  await panel.getByTestId("late-remove").click();
  await expect(bill.getByTestId("bill-due")).toHaveText("£100", { timeout: 15_000 });

  // Stop asking: the bill comes off their page, the half-started card payment is closed, and nothing more can be started.
  await panel.getByTestId("bill-stop").click();
  await expect(panel).toHaveAttribute("data-state", "part");
  await expect(customer.page.getByTestId("tracker").getByTestId("bill")).toHaveAttribute("data-state", "paid", { timeout: 15_000 });
  await expect.poll(async () => (await stripeAsked()).checkouts.find((c) => url.endsWith(c.id))?.status).toBe("expired");
  expect((await customer.context.request.post(`/api/c/${token}/pay`, { data: {} })).status()).toBe(409);
  expect((await adminJob(admin, job.id)).bill).toMatchObject({ asked: false, paidPence: 4000 });

  // Asked again, with the days to pay as they now stand.
  expect((await admin.put("/api/admin/settings", { data: { paymentDays: 10 } })).status()).toBe(200);
  await panel.getByTestId("bill-ask").click();
  await expect(panel).toHaveAttribute("data-state", "due");
  await expect(panel.getByTestId("bill-undo")).toHaveCount(1);
  await panel.getByTestId("bill-undo").click();
  await expect(panel.getByTestId("bill-admin-due")).toHaveText("£140");

  // None of the admin's doors open for anybody else.
  const stranger = await playwrightRequest.newContext({ baseURL });
  for (const data of [{ action: "ask" }, { action: "record", amountPence: 100, ref: "" }, { action: "late_fee", amountPence: 100 }, { action: "paying_as", payingAs: "household" }]) {
    expect((await stranger.post(`/api/admin/jobs/${job.id}/bill`, { data })).status(), JSON.stringify(data)).toBe(401);
  }
  expect((await stranger.put("/api/admin/settings", { data: { paymentDays: 0 } })).status()).toBe(401);
  expect((await stranger.get("/api/pay/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).status()).toBe(404);
  await stranger.dispose();
  await api.dispose();
  await customer.context.close();
});

test("public liability insurance: the admin checks it, a customer sees a red tick beside the price, and nobody but the admin opens the certificate", async ({ admin, adminPage, browser, baseURL }) => {
  const title = "Terms: who is insured";
  const { token, trade, customer: api } = await pricedJob(admin, baseURL as string, title, ["Ina Insured", "Insured Interiors"]);
  type State = { job: { options: { trust: { insured: { coverPounds: number | null } | null } }[] } };
  const insured = async () => ((await (await api.get(`/api/c/${token}`)).json()) as State).job.options[0].trust.insured;
  expect(await insured()).toBeNull();

  // A tradesman with only their PIN in can't add it: like the rest of their profile, it needs their account.
  const pinOnly = await playwrightRequest.newContext({ baseURL });
  expect((await pinOnly.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } })).status()).toBe(200);
  expect((await pinOnly.put(`/api/t/${trade.urlKey}/profile/insurance`, { data: { insurer: "Made Up Mutual", coverPounds: 5000000, expiresOn: "2027-12-31" } })).status()).toBe(403);
  expect(await insured()).toBeNull();

  // The admin adds it for them from their profile, with a photo of the certificate. Saving it approves it.
  const a = adminPage;
  await a.getByTestId("open-links").click();
  await a.getByTestId("tab-tradesmen").click();
  const card = a.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  await card.getByTestId("profile-details").click();
  const panel = a.getByTestId("profile-dialog").getByTestId("profile-panel");
  const cover = panel.getByTestId("profile-insurance");
  await expect(cover).toHaveAttribute("data-state", "none");
  await expect(panel.getByTestId("profile-shown").getByTestId("trust-insured")).toHaveCount(0);
  await cover.getByTestId("insurance-edit").click();
  const form = cover.getByTestId("insurance-form");
  // A policy that has already run out isn't taken.
  await form.getByTestId("insurance-insurer").fill("Northern Mutual");
  await form.getByTestId("insurance-expires").fill("2020-01-01");
  await form.getByTestId("insurance-save").click();
  await expect(form.getByRole("alert")).toContainText("already run out");
  await form.getByRole("button", { name: "£2m" }).click();
  await form.getByTestId("insurance-expires").fill("2027-12-31");
  await form.getByTestId("insurance-file").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(cover.getByTestId("insurance-doc")).toHaveAttribute("data-sent", "true", { timeout: 20_000 });
  await cover.getByTestId("insurance-save").click();
  await expect(cover).toHaveAttribute("data-state", "yes");
  await expect(cover.getByTestId("insurance-note")).toContainText("Checked. Customers see the tick until Fri 31 Dec");
  // What a customer will see is shown to the admin there and then: the red tick, and how much it covers.
  const chip = panel.getByTestId("profile-shown").getByTestId("trust-insured");
  await expect(chip).toContainText("Public liability");
  await expect(chip).toContainText("£2m");

  // The customer sees the tick beside the price, and nothing of whose policy it is.
  expect(await insured()).toEqual({ coverPounds: 2000000 });
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  const option = customer.page.getByTestId("tracker").getByTestId("price-option");
  await expect(option.getByTestId("trust-insured")).toContainText("Public liability");
  // The same rosette as the ID tick, in red.
  expect(await option.getByTestId("trust-insured").locator("svg path").first().evaluate((path) => path.closest("svg")?.getAttribute("fill"))).toBe("#dc2626");
  const sent = JSON.stringify(await (await api.get(`/api/c/${token}`)).json());
  for (const never of ["Northern Mutual", "2027-12-31", "cover.jpg", "docUrl"]) expect(sent, never).not.toContain(never);

  // The certificate opens for the admin and for nobody else, the tradesman included.
  const list = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; insurance: { docUrl: string | null } }[] };
  const docUrl = list.tradesmen.find((t) => t.id === trade.id)?.insurance.docUrl as string;
  expect(docUrl).toContain(`/api/admin/tradesmen/${trade.id}/insurance`);
  const opened = await admin.get(docUrl);
  expect(opened.status()).toBe(200);
  expect(opened.headers()["content-type"]).toContain("image/");
  expect(opened.headers()["content-security-policy"]).toContain("sandbox");
  expect((await pinOnly.get(docUrl)).status()).toBe(401);
  expect((await api.get(docUrl)).status()).toBe(401);

  // The cross takes the tick away from customers and tells the tradesman to do it again.
  await a.keyboard.press("Escape");
  await card.getByRole("button", { name: "Show checks" }).click();
  const row = card.getByTestId("check-insurance");
  await expect(row).toHaveAttribute("data-state", "yes");
  await expect(row).toContainText("Northern Mutual · £2m · until Fri 31 Dec");
  await expect(row.getByTestId("check-certificate")).toHaveAttribute("href", docUrl);
  await row.getByTestId("check-no").click();
  await expect(row).toHaveAttribute("data-state", "no");
  await expect.poll(insured).toBeNull();
  await expect(option.getByTestId("trust-insured")).toHaveCount(0, { timeout: 15_000 });
  await row.getByTestId("check-yes").click();
  await expect(row).toHaveAttribute("data-state", "yes");
  await expect.poll(insured).toEqual({ coverPounds: 2000000 });

  await pinOnly.dispose();
  await api.dispose();
  await customer.context.close();
});

test("the terms are there for anybody to read, with who the business is and the figures as they stand", async ({ admin, browser }) => {
  expect((await admin.put("/api/admin/settings", { data: { paymentDays: 10, householdPercent: 3 } })).status()).toBe(200);
  const reader = await visitor(browser);
  await reader.page.goto("/terms");
  const terms = reader.page.getByTestId("terms-customer");
  await expect(terms.getByRole("heading", { name: "Terms for customers" })).toBeVisible();
  await expect(terms).toContainText("Sleak Fix is run by Sleak Property Services LTD (company number 00000000), registered in England and Wales at 1 Test Street, Testtown, TE5 7ST");
  await expect(terms).toContainText("Your contract is with us, and nobody else.");
  await expect(terms).toContainText("Payment is due within 10 days of the work being finished");
  await expect(terms).toContainText("3% a year above the Bank of England base rate");
  await expect(terms).toContainText("you can cancel within 14 days of accepting");
  await expect(terms).toContainText("Nothing in these terms takes away your legal rights.");
  await expect(terms).toContainText("£40, £70 or £100");
  await terms.getByRole("link", { name: "Terms for tradesmen" }).click();
  const trades = reader.page.getByTestId("terms-tradesman");
  await expect(trades.getByRole("heading", { name: "Terms for tradesmen" })).toBeVisible();
  await expect(trades).toContainText("The customer's contract is with us, not with you.");
  await expect(trades).toContainText("We don't pay for a job until both are uploaded.");
  await expect(trades).toContainText("We pay within 14 days of the later of two things");
  await expect(trades).toContainText("We aim to pay in 1 to 7 days.");
  await expect(trades).toContainText("If they pay late or not at all, we still pay you within those 14 days.");
  await expect(trades).toContainText("Abuse isn't tolerated");
  await expect(trades).toContainText("We price jobs too");
  await reader.context.close();
});

test("a start date needs both sides, and the work goes in as photos or video, by choosing or dragging, then as the tradesman's own invoice or one made for them", async ({ admin, browser, baseURL }) => {
  test.setTimeout(150_000);
  const title = "Terms: date, video and invoice";
  const { token, job, trade, quoteId, customer: api } = await pricedJob(admin, baseURL as string, title, ["Vic Video", "Video Valves"]);
  expect((await api.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 14000, payingAs: "household", agree: [...AGREED.agree.filter((id) => id !== "wait"), "early"], scopeSeen: 1 } })).status()).toBe(200);
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10);

  /* The customer suggests a day, the tradesman suggests another, and the customer agrees. */
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  const theirs = customer.page.getByTestId("tracker").getByTestId("start-date");
  await theirs.getByTestId("start-day").fill(day);
  await theirs.getByTestId("start-time").fill("09:00");
  await theirs.getByTestId("start-suggest").click();
  await expect(theirs).toHaveAttribute("data-state", "waiting");
  const trader = await visitor(browser);
  const won = await openWonJob(trader.page, trade, title);
  const detail = trader.page.getByTestId("job-detail");
  const mine = detail.getByTestId("start-date");
  await expect(mine).toHaveAttribute("data-state", "answer");
  await mine.getByTestId("start-change").click();
  await mine.getByTestId("start-day").fill(later);
  await mine.getByTestId("start-time").fill("14:30");
  await mine.getByTestId("start-suggest").click();
  await expect(mine).toHaveAttribute("data-state", "waiting");
  await expect(theirs).toHaveAttribute("data-state", "answer", { timeout: 15_000 });
  // The admin can't agree it for the customer, and nobody agrees to a day that has changed.
  expect((await admin.post(`/api/c/${token}/start`, { data: { action: "agree", startOn: later, startTime: "14:30" } })).status()).toBe(403);
  expect((await api.post(`/api/c/${token}/start`, { data: { action: "agree", startOn: day, startTime: "09:00" } })).status()).toBe(409);
  await theirs.getByTestId("start-agree").click();
  await expect(theirs).toHaveAttribute("data-state", "agreed");
  await expect(mine).toHaveAttribute("data-state", "agreed", { timeout: 15_000 });
  // Agreed, but not booked until the tradesman takes the job on: no calendar, and nobody has been texted.
  await expect(mine.getByTestId("add-to-calendar")).toHaveCount(0);
  const before = (await textsTo("07700 900555")).filter((t) => t.body.includes(job.ref)).length;
  expect(before).toBe(0);
  await bookIn(trader.page);

  /* Booked: each side can save it, and the texts go by themselves, once. */
  for (const card of [mine, theirs]) {
    await expect(card.getByTestId("calendar-google")).toHaveAttribute("href", /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&/, { timeout: 15_000 });
  }
  for (const [who, card] of [[trader, mine], [customer, theirs]] as const) {
    const file = await who.context.request.get((await card.getByTestId("calendar-file").getAttribute("href")) as string);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toContain("text/calendar");
    expect(await file.text()).toMatch(/BEGIN:VEVENT[\s\S]*DTSTART:\d{8}T\d{6}Z/);
  }
  const bookedTexts = async () => (await textsTo("07700 900555")).filter((t) => t.body.startsWith("Booked") && t.body.includes(job.ref));
  await expect.poll(async () => (await bookedTexts()).length, { timeout: 15_000 }).toBe(1);
  expect((await bookedTexts())[0].body).toContain("at 14:30");
  await trader.page.waitForTimeout(3000);
  expect(await bookedTexts()).toHaveLength(1);

  /* A photo is dragged on, and a video chosen. Once submitted, neither can be taken off. */
  const photos = detail.getByTestId("work-photos");
  await expect(photos.getByTestId("submit-work")).toBeDisabled();
  const dropped = await trader.page.evaluateHandle(
    async (bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], "before.jpg", { type: "image/jpeg" }));
      return data;
    },
    [...readFileSync(path.join(SEED_MEDIA, "gutter.jpg"))],
  );
  await photos.getByTestId("add-before-drop").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(photos.getByTestId("work-before")).toHaveAttribute("data-count", "1", { timeout: 20_000 });
  const clip = readdirSync(SEED_MEDIA).find((name) => /\.(mp4|webm|mov)$/.test(name)) as string;
  await photos.getByTestId("add-after-file").setInputFiles(path.join(SEED_MEDIA, clip));
  await expect(photos.getByTestId("work-after")).toHaveAttribute("data-count", "1", { timeout: 30_000 });
  const video = (await photos.getByTestId("work-video").getAttribute("src")) as string;
  const ranged = await trader.context.request.get(video, { headers: { range: "bytes=0-99" } });
  expect(ranged.status()).toBe(206);
  expect(ranged.headers()["content-type"]).toMatch(/^video\//);
  await photos.getByTestId("submit-work").click();
  await expect(photos).toHaveAttribute("data-submitted", "true");
  expect((await trader.context.request.delete(video)).status()).toBe(409);

  /* The invoice. A PIN doesn't open it; here the admin stands in for the tradesman's account. */
  await won.getByTestId("finish-job").click();
  await trader.page.getByRole("button", { name: "Yes, it's finished" }).click();
  await expect(won).toHaveAttribute("data-status", "completed");
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; invoice: { id: string } | null }[] };
  const invoiceId = feed.jobs.find((j) => j.id === job.id)?.invoice?.id as string;
  const url = `/api/t/${trade.urlKey}/invoices/${invoiceId}/file`;
  expect((await trader.context.request.post(`${url}?make=1`)).status()).toBe(403);
  // No address on file: it says what is missing rather than making half an invoice.
  const short = await admin.post(`${url}?make=1`);
  expect(short.status()).toBe(400);
  expect(((await short.json()) as { message: string }).message).toContain("business address");
  expect((await admin.post(url, { data: Buffer.from("<html><script>1</script></html>"), headers: { "content-type": "application/pdf" } })).status()).toBe(415);

  const saved = await admin.get(`/api/t/${trade.urlKey}/account`);
  const { profile } = (await saved.json()) as { profile: Record<string, string> };
  expect((await admin.put(`/api/t/${trade.urlKey}/account/profile`, { data: { ...profile, address: "1 Valve Street, Testtown" } })).status()).toBe(200);

  expect((await admin.post(`${url}?make=1`)).status()).toBe(201);
  const made = await admin.get(`/api/admin/invoices/${invoiceId}/file`);
  expect(made.status()).toBe(200);
  expect(made.headers()["content-disposition"]).toContain("attachment");
  expect((await made.body()).subarray(0, 5).toString()).toBe("%PDF-");
  // Their own file replaces it.
  expect((await admin.post(url, { data: Buffer.from("%PDF-1.4 my own invoice"), headers: { "content-type": "application/pdf" } })).status()).toBe(201);
  expect((await (await admin.get(`/api/admin/invoices/${invoiceId}/file`)).body()).toString()).toBe("%PDF-1.4 my own invoice");
  const stranger = await playwrightRequest.newContext({ baseURL });
  for (const door of [url, `/api/admin/invoices/${invoiceId}/file`]) expect((await stranger.get(door)).status()).toBe(401);
  await stranger.dispose();
  await customer.context.close();
  await trader.context.close();
});
