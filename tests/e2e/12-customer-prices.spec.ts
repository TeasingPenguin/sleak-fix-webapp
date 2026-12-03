import { request as playwrightRequest, type APIRequestContext, type Page } from "@playwright/test";
import { addPrice, AGREED, bookIn, createJob, createTradesman, enterPin, expect, mapReady, openPinGate, test, tickTerms, visitor } from "./support/fixtures";

// Customers see the prices on their own job, each with the margin already in it, and can accept
// one themselves. The admin can change any figure while they watch, or accept for them.

/** A job with a link its customer can follow it on. */
async function trackedJob(admin: APIRequestContext, title: string, extra: Record<string, unknown> = {}) {
  const job = await createJob(admin, title, extra);
  const res = await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} });
  expect(res.status(), await res.text()).toBe(200);
  return { job, token: ((await res.json()) as { token: string }).token };
}

type AdminView = { id: string; status: string; acceptedBy: string | null; customerPricePence: number | null; showPrices: boolean; quotes: { id: string; status: string; customerPricePence: number | null; customerPriceSet: boolean }[] };

async function adminJob(admin: APIRequestContext, id: string): Promise<AdminView> {
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: AdminView[] };
  return feed.jobs.find((j) => j.id === id) as AdminView;
}

/** Opens a job's window from the admin's list. */
async function openJob(page: Page, title: string) {
  await page.getByTestId("job-row").filter({ hasText: title }).click();
  await page.getByTestId("open-info").click();
  return page.getByTestId("job-detail");
}

// Other tests work out figures from the usual 40%, so whatever happens here it is put back.
test.afterEach(async ({ admin }) => {
  // Putting a setting back is safe to ask for twice. A connection the server was just closing as it was reused
  // (seen once, in a long run) is no reason to fail a test that has already passed.
  await expect(async () => expect((await admin.put("/api/admin/settings", { data: { marginPercent: 40 } })).status()).toBe(200)).toPass({ timeout: 10_000 });
});

test("a customer sees each price with the margin already in it, and a change by the admin reaches their page", async ({ admin, adminPage, browser }) => {
  const { job, token } = await trackedJob(admin, "Prices: dripping overflow pipe");
  const dear = await createTradesman(admin, "Dora Dear", "Dear Pipes Ltd");
  const cheap = await createTradesman(admin, "Carl Cheap", "Cheap Pipes Ltd");
  await addPrice(admin, job.id, dear.id, 20000, { startDate: "2026-12-07", durationText: "Half a day", note: "Cash preferred" });
  await addPrice(admin, job.id, cheap.id, 15050, { vatMode: "plus", includesMaterials: false });

  const { page, context } = await visitor(browser);
  await page.goto(`/c/${token}`);
  await mapReady(page);
  const tracker = page.getByTestId("tracker");
  const options = tracker.getByTestId("price-option");
  await expect(options).toHaveCount(2);
  // £200 with 40% on is £280. £150.50 plus VAT is £180.60 to pay, so £252.84, shown as £253.
  await expect(options.nth(0)).toContainText("Price 1");
  await expect(options.nth(0).getByTestId("option-price")).toHaveText("£280");
  await expect(options.nth(0)).toContainText("Can start Mon 7 Dec");
  await expect(options.nth(0)).toContainText("Half a day");
  await expect(options.nth(0)).toContainText("Materials included");
  await expect(options.nth(1)).toContainText("Price 2");
  await expect(options.nth(1).getByTestId("option-price")).toHaveText("£253");
  await expect(options.nth(1)).toContainText("Materials extra");
  await expect(options.nth(1)).toContainText("Lowest");
  await expect(tracker.getByTestId("timeline")).toContainText("2 prices are in. Accept the one that suits you");
  // Nothing on the page says what a tradesman is paid, who they are, or that there is a margin.
  const body = await page.locator("body").innerText();
  for (const hidden of ["£200", "£150.50", "£180.60", "Cheap Pipes", "Dear Pipes", "Carl", "Dora", "Cash preferred", "argin", "40%"]) expect(body, hidden).not.toContain(hidden);

  // The admin's card for the dearer one shows both figures, and what is kept.
  const detail = await openJob(adminPage, "Prices: dripping overflow pipe");
  const card = detail.getByTestId("quote-card").filter({ hasText: "Dear Pipes Ltd" });
  const box = card.getByTestId("customer-price");
  await expect(box).toContainText("The customer sees · Price 1");
  await expect(box.getByTestId("customer-figure")).toContainText("£280");
  await expect(box.getByTestId("customer-margin")).toContainText("40%");
  await expect(box).toContainText("you keep £80");
  await expect(box).toContainText("On your usual margin of 40%");

  // They type a figure, and the customer's page follows without being refreshed.
  await box.getByTestId("customer-figure").click();
  await box.getByTestId("customer-figure-input").fill("265");
  await adminPage.keyboard.press("Enter");
  await expect(box).toHaveAttribute("data-state", "set");
  await expect(box.getByTestId("customer-margin")).toContainText("32.5%");
  await expect(box).toContainText("you keep £65");
  await expect(options.nth(0).getByTestId("option-price")).toHaveText("£265", { timeout: 15_000 });

  // Or they type the margin and the figure follows.
  await box.getByTestId("customer-margin").click();
  await box.getByTestId("customer-margin-input").fill("50");
  await adminPage.keyboard.press("Enter");
  await expect(box.getByTestId("customer-figure")).toContainText("£300");
  await expect(options.nth(0).getByTestId("option-price")).toHaveText("£300", { timeout: 15_000 });
  await expect(options.nth(0)).not.toContainText("Lowest");

  // Nonsense is turned away where it is typed.
  await box.getByTestId("customer-figure").click();
  await box.getByTestId("customer-figure-input").fill("0.50");
  await adminPage.keyboard.press("Enter");
  await expect(adminPage.getByText("Enter what the customer pays")).toBeVisible();
  // Escape puts the figure back as it was, and closes only the box being typed in, not the job's window.
  await adminPage.keyboard.press("Escape");
  await expect(box.getByTestId("customer-figure-input")).toHaveCount(0);
  await expect(box.getByTestId("customer-figure")).toContainText("£300");

  // And one press puts it back on the usual margin.
  await box.getByTestId("customer-reset").click();
  await expect(box).toHaveAttribute("data-state", "default");
  await expect(options.nth(0).getByTestId("option-price")).toHaveText("£280", { timeout: 15_000 });
  await context.close();
});

test("the customer accepts a price on their phone, then the tradesman books it in", async ({ admin, browser }) => {
  const { job, token } = await trackedJob(admin, "Prices: fence panel blown down");
  const fran = await createTradesman(admin, "Fran Fencer", "Fencer & Co");
  const gus = await createTradesman(admin, "Gus Gates", "Gates Brothers");
  await addPrice(admin, job.id, fran.id, 10000);
  await addPrice(admin, job.id, gus.id, 9000);

  const customer = await visitor(browser, { mobile: true });
  await customer.page.goto(`/c/${token}`);
  await mapReady(customer.page);
  // On a phone the panel is tucked away at the foot of the map, so waiting prices get a strip of their own.
  const banner = customer.page.getByTestId("prices-banner");
  await expect(banner).toContainText("2 prices are in, from £126");
  await expect(customer.page.getByTestId("job-pin")).toContainText("2");
  await banner.tap();
  const detail = customer.page.getByTestId("job-detail");
  const footer = detail.getByTestId("prices-footer");
  await expect(footer).toContainText("2 prices are in");
  await footer.getByRole("button", { name: "See them" }).tap();
  const second = detail.getByTestId("price-option").filter({ hasText: "Price 2" });
  await expect(second).toBeInViewport();
  // Only the list scrolls. The window around it must never move, or its foot is left blank.
  const moved = await detail.evaluate((el) => {
    let most = 0;
    for (let at: Element | null = el; at; at = at.parentElement) most = Math.max(most, at.scrollTop, at.scrollHeight - at.clientHeight);
    return most;
  });
  expect(moved).toBeLessThanOrEqual(1);
  const overflow = await customer.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await second.getByTestId("accept-option").tap();
  await expect(customer.page.getByRole("heading", { name: "Go ahead at £126?" }).last()).toBeVisible();
  await expect(customer.page.getByText("You're accepting Price 2 at £126")).toBeVisible();
  // Nothing is agreed until they have said how they are paying and ticked each box themselves.
  const accepting = customer.page.getByTestId("accept-dialog");
  await expect(accepting.getByTestId("accept-confirm")).toBeDisabled();
  await tickTerms(accepting, { tap: true });
  await customer.page.getByRole("button", { name: "Book with obligation to pay £126" }).tap();
  const agreed = detail.getByTestId("price-agreed");
  await expect(agreed).toContainText("You accepted £126");
  await expect(agreed).toContainText("We've asked Gates Brothers to confirm");
  await expect(detail.getByTestId("price-option")).toHaveCount(0);
  await expect(footer).toHaveCount(0);

  // The admin's record says who pressed the button and what the job now brings in.
  expect(await adminJob(admin, job.id)).toMatchObject({ status: "awarded", acceptedBy: "customer", customerPricePence: 12600 });
  const activity = (await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[] };
  expect(activity.events.map((e) => e.summary)).toContain("Edith accepted £126 for " + job.ref + " Prices: fence panel blown down. It's with Gates Brothers at £90 to confirm");

  // That is the first yes. The tradesman gives the second, and never sees what the customer is paying.
  const trade = await visitor(browser);
  await openPinGate(trade.page, gus.urlKey);
  await enterPin(trade.page, gus.pin);
  await mapReady(trade.page);
  await trade.page.getByRole("radio", { name: /My work/ }).click();
  await trade.page.getByTestId("job-row").filter({ hasText: "fence panel blown down" }).click();
  await trade.page.getByTestId("open-info").click();
  const won = trade.page.getByTestId("won-card");
  await expect(won).toContainText("Your price of £90 was accepted");
  await expect(won).toContainText("The customer has said yes");
  await expect(trade.page.getByTestId("job-detail")).toContainText("9 Secret Lane");
  await expect(trade.page.getByTestId("job-detail")).not.toContainText("£126");
  await bookIn(trade.page);
  await expect(won).toHaveAttribute("data-status", "in_progress");

  // The customer is told it is booked in, and the tradesman who wasn't chosen that it went elsewhere.
  await expect(agreed).toContainText("Gates Brothers has confirmed and is booked in", { timeout: 15_000 });
  const lost = (await (await admin.get(`/api/t/${fran.urlKey}/feed`)).json()) as { jobs: { id: string; myQuote: { status: string } | null; award: unknown }[] };
  expect(lost.jobs.find((j) => j.id === job.id)).toMatchObject({ myQuote: { status: "declined" }, award: null });
  await customer.context.close();
  await trade.context.close();
});

test("the admin can accept a price for the customer, at the figure they settled on over the phone", async ({ admin, adminPage: page, browser }) => {
  const { job, token } = await trackedJob(admin, "Prices: agreed over the phone");
  const trade = await createTradesman(admin, "Paula Phone", "Phone & Daughters");
  await addPrice(admin, job.id, trade.id, 10000);

  const detail = await openJob(page, "Prices: agreed over the phone");
  await detail.getByTestId("quote-card").getByTestId("accept-quote").click();
  const dialog = page.getByTestId("accept-dialog");
  await expect(dialog).toContainText("Accept the price from Phone & Daughters?");
  // It starts on the figure the customer was being shown, and says what that leaves.
  await expect(dialog.getByTestId("agreed-input")).toHaveValue("140");
  await expect(dialog).toContainText("Phone & Daughters is paid £100. You keep £40 (40%).");
  await dialog.getByTestId("agreed-input").fill("lots");
  await dialog.getByTestId("confirm-accept").click();
  await expect(dialog).toContainText("Enter what they've agreed to pay");
  await dialog.getByTestId("agreed-input").fill("135");
  await expect(dialog).toContainText("You keep £35 (35%).");
  await dialog.getByTestId("confirm-accept").click();

  const card = detail.getByTestId("quote-card");
  await expect(card).toHaveAttribute("data-status", "accepted");
  await expect(detail.getByTestId("winner")).toContainText("Awarded to");
  await expect(detail.getByTestId("winner-agreed")).toContainText("£135 to the customer, accepted by you");
  await expect(card.getByTestId("customer-price")).toHaveAttribute("data-state", "agreed");
  await expect(card.getByTestId("agreed-price")).toHaveText("£135");
  // What was agreed is the record now: there is nothing to type into.
  await expect(card.getByTestId("customer-figure")).toHaveCount(0);
  await expect(detail.getByTestId("charge")).toContainText("£135");
  await expect(detail.getByTestId("margin")).toHaveText("£35");
  expect(await adminJob(admin, job.id)).toMatchObject({ status: "awarded", acceptedBy: "admin", customerPricePence: 13500 });

  // The customer's page shows what was agreed, and says it was agreed rather than that they pressed anything.
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  await mapReady(customer.page);
  const agreed = customer.page.getByTestId("tracker").getByTestId("price-agreed");
  await expect(agreed).toContainText("Price agreed: £135");
  await expect(agreed).not.toContainText("You accepted");

  // Choosing again forgets the agreement. The price keeps the figure that was agreed, as one set by hand.
  await detail.getByRole("button", { name: "Choose again" }).click();
  await expect(card).toHaveAttribute("data-status", "submitted");
  await expect(card.getByTestId("customer-price")).toHaveAttribute("data-state", "set");
  await expect(card.getByTestId("customer-figure")).toContainText("£135");
  await expect(detail.getByTestId("charge")).toContainText("Add");
  await expect(customer.page.getByTestId("tracker").getByTestId("price-option")).toHaveCount(1, { timeout: 15_000 });
  await customer.context.close();
});

test("a job's prices can be hidden from its customer, who then only hears how many are in", async ({ admin, adminPage: page, browser, baseURL }) => {
  const { job, token } = await trackedJob(admin, "Prices: quoted in person");
  const trade = await createTradesman(admin, "Hattie Hidden", "Hidden Heating");
  const quoteId = await addPrice(admin, job.id, trade.id, 10000);

  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  await mapReady(customer.page);
  const tracker = customer.page.getByTestId("tracker");
  await expect(tracker.getByTestId("price-option")).toHaveCount(1);

  const detail = await openJob(page, "Prices: quoted in person");
  const row = detail.getByTestId("show-prices-row");
  await expect(row).toContainText("The customer can see prices");
  await detail.getByTestId("show-prices").click();
  await expect(row).toContainText("Prices are hidden from the customer");
  await expect(detail.getByTestId("customer-price")).toContainText("hidden from them");

  await expect(tracker.getByTestId("price-option")).toHaveCount(0, { timeout: 15_000 });
  await expect(tracker.getByTestId("timeline")).toContainText("1 price is in so far. We'll be in touch once we've compared them.");
  expect(await tracker.innerText()).not.toContain("£140");
  // The button being gone isn't the only thing stopping them: the server refuses too.
  const outsider = await playwrightRequest.newContext({ baseURL });
  const refused = await outsider.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 14000, ...AGREED } });
  expect(refused.status()).toBe(409);
  expect((await adminJob(admin, job.id)).status).toBe("open");
  await outsider.dispose();

  // Switched back on, the price is there to accept again.
  await detail.getByTestId("show-prices").click();
  await expect(row).toContainText("The customer can see prices");
  await expect(tracker.getByTestId("price-option")).toHaveCount(1, { timeout: 15_000 });
  await customer.context.close();
});

test("changing the usual margin moves every price that hasn't a figure of its own", async ({ admin, adminPage: page }) => {
  const { job } = await trackedJob(admin, "Prices: the usual margin");
  const follows = await createTradesman(admin, "Fay Follows", "Follows Flooring");
  const fixed = await createTradesman(admin, "Fred Fixed", "Fixed Flooring");
  await addPrice(admin, job.id, follows.id, 10000);
  const set = await addPrice(admin, job.id, fixed.id, 20000);
  expect((await admin.patch(`/api/admin/quotes/${set}`, { data: { customerPricePence: 25000 } })).status()).toBe(200);

  await page.getByTestId("admin-menu").click();
  await expect(page.getByTestId("menu-margin")).toContainText("Usual margin · 40%");
  await page.getByTestId("menu-margin").click();
  const dialog = page.getByTestId("margin-dialog");
  await expect(dialog).toContainText("A tradesman's £100 is shown to the customer as £140.");
  await dialog.getByTestId("margin-input").fill("lots");
  await dialog.getByTestId("save-margin").click();
  await expect(dialog).toContainText("Enter a percentage, like 40 or 37.5");
  await dialog.getByTestId("margin-input").fill("55");
  await expect(dialog).toContainText("A tradesman's £100 is shown to the customer as £155.");
  await dialog.getByTestId("save-margin").click();
  await expect(dialog).toHaveCount(0);

  const detail = await openJob(page, "Prices: the usual margin");
  await expect(detail.getByTestId("quote-card").filter({ hasText: "Follows Flooring" }).getByTestId("customer-figure")).toContainText("£155");
  await expect(detail.getByTestId("quote-card").filter({ hasText: "Follows Flooring" }).getByTestId("customer-price")).toContainText("On your usual margin of 55%");
  await expect(detail.getByTestId("quote-card").filter({ hasText: "Fixed Flooring" }).getByTestId("customer-figure")).toContainText("£250");
  await page.keyboard.press("Escape");
  await page.getByTestId("admin-menu").click();
  await expect(page.getByTestId("menu-margin")).toContainText("Usual margin · 55%");
});

test("a price that changed while the customer was looking is not agreed by a stale press", async ({ admin, baseURL }) => {
  const { job, token } = await trackedJob(admin, "Prices: moved under their finger");
  const trade = await createTradesman(admin, "Stella Stale", "Stale & Sons");
  const quoteId = await addPrice(admin, job.id, trade.id, 10000);
  const customer = await playwrightRequest.newContext({ baseURL });

  const state = (await (await customer.get(`/api/c/${token}`)).json()) as { job: { options: { id: string; pricePence: number }[] } };
  expect(state.job.options).toEqual([expect.objectContaining({ id: quoteId, number: 1, pricePence: 14000 })]);

  // The admin puts the price up after the page was loaded.
  expect((await admin.patch(`/api/admin/quotes/${quoteId}`, { data: { customerPricePence: 16000 } })).status()).toBe(200);
  const stale = await customer.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 14000, ...AGREED } });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({ error: "price_changed", pricePence: 16000, message: "That price has just changed to £160. Have another look before you accept it." });
  expect((await adminJob(admin, job.id)).status).toBe("open");

  // Made-up figures and made-up prices get nowhere either.
  for (const data of [{ optionId: quoteId, pricePence: 100 }, { optionId: quoteId, pricePence: 15999.5 }, { optionId: quoteId }, { optionId: "nothing-like-a-price", pricePence: 16000 }]) {
    const res = await customer.post(`/api/c/${token}/accept`, { data: { ...data, ...AGREED } });
    expect([400, 404, 409], JSON.stringify(data)).toContain(res.status());
  }
  // The right figure with a box left unticked, or without saying how they are paying, is no acceptance either.
  const all = ["options", "terms", "scope", "contract", "pay", "direct"];
  for (const short of [{ payingAs: "household", agree: [...all.slice(1), "wait"] }, { payingAs: "household", agree: all.filter((id) => id !== "scope").concat("wait") }, { payingAs: "household", agree: [] }, { agree: [...all, "wait"] }, { payingAs: "nobody", agree: all }, { payingAs: "household", agree: all }, { payingAs: "household", agree: [...all, "early", "wait"] }, { ...AGREED, scopeSeen: undefined }]) {
    const res = await customer.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 16000, scopeSeen: 1, ...short } });
    expect(res.status(), JSON.stringify(short)).toBe(400);
  }
  expect((await adminJob(admin, job.id)).status).toBe("open");

  const fresh = await customer.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 16000, ...AGREED } });
  expect(fresh.status()).toBe(200);
  expect(await adminJob(admin, job.id)).toMatchObject({ status: "awarded", acceptedBy: "customer", customerPricePence: 16000 });
  // Once is all it takes, and all it allows.
  expect((await customer.post(`/api/c/${token}/accept`, { data: { optionId: quoteId, pricePence: 16000, ...AGREED } })).status()).toBe(409);
  // And the agreed figure can't be edited from under the customer afterwards.
  expect((await admin.patch(`/api/admin/quotes/${quoteId}`, { data: { customerPricePence: 99900 } })).status()).toBe(409);
  await customer.dispose();
});

test("nobody can accept a price on a job that isn't theirs, or change one without being the admin", async ({ admin, baseURL }) => {
  const mine = await trackedJob(admin, "Prices: my own job");
  const theirs = await trackedJob(admin, "Prices: somebody else's job");
  const trade = await createTradesman(admin, "Olga Other", "Other Roofing");
  const myQuote = await addPrice(admin, mine.job.id, trade.id, 10000);
  const theirQuote = await addPrice(admin, theirs.job.id, trade.id, 20000);
  const stranger = await playwrightRequest.newContext({ baseURL });

  // My link can only ever accept a price on my job.
  const crossed = await stranger.post(`/api/c/${mine.token}/accept`, { data: { optionId: theirQuote, pricePence: 28000, ...AGREED } });
  expect(crossed.status()).toBe(404);
  // A link that doesn't exist says nothing about what does.
  expect((await stranger.post("/api/c/AAAAAAAAAAAAAAAAAAAAAAAA/accept", { data: { optionId: myQuote, pricePence: 14000, ...AGREED } })).status()).toBe(404);
  // The account route needs a signed-in customer, and the admin's routes an admin.
  expect((await stranger.post(`/api/my/jobs/${mine.job.id}/accept`, { data: { optionId: myQuote, pricePence: 14000, ...AGREED } })).status()).toBe(401);
  expect((await stranger.patch(`/api/admin/quotes/${myQuote}`, { data: { customerPricePence: 100 } })).status()).toBe(401);
  expect((await stranger.post(`/api/admin/jobs/${mine.job.id}/award`, { data: { quoteId: myQuote, customerPricePence: 100 } })).status()).toBe(401);
  expect((await stranger.get("/api/admin/settings")).status()).toBe(401);
  expect((await stranger.put("/api/admin/settings", { data: { marginPercent: 0 } })).status()).toBe(401);
  expect((await stranger.patch(`/api/admin/jobs/${mine.job.id}`, { data: { showPrices: false } })).status()).toBe(401);
  // A tradesman's PIN opens their own prices, never what customers are shown.
  expect((await stranger.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } })).status()).toBe(200);
  const feed = JSON.stringify(await (await stranger.get(`/api/t/${trade.urlKey}/feed`)).json());
  // (Other tests' job titles mention margins, so it is the figures and the field names that are looked for.)
  for (const hidden of ["14000", "28000", "customerPrice", "costPence", "optionNumber", "showPrices", "marginPercent", "acceptedBy"]) expect(feed, hidden).not.toContain(hidden);
  expect((await stranger.patch(`/api/admin/quotes/${myQuote}`, { data: { customerPricePence: 100 } })).status()).toBe(401);
  expect((await stranger.post(`/api/c/${mine.token}/accept`, { data: { optionId: theirQuote, pricePence: 28000, ...AGREED } })).status()).toBe(404);

  expect((await adminJob(admin, mine.job.id)).status).toBe("open");
  expect((await adminJob(admin, theirs.job.id)).status).toBe("open");
  expect((await (await admin.get("/api/admin/settings")).json()) as { marginPercent: number }).toMatchObject({ marginPercent: 40 });
  await stranger.dispose();
});
