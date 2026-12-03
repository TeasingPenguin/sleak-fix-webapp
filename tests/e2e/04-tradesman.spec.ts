import { createJob, createTradesman, enterPin, expect, mapReady, openPinGate, test, visitor } from "./support/fixtures";

// Tradesmen have no account either: a personal link, guarded by a 4-digit PIN.

const wrongPin = (pin: string) => (pin === "0001" ? "0002" : "0001");

test("from link and PIN to a won job: price, accept, address released", async ({ admin, adminPage, browser }) => {
  const trade = await createTradesman(admin, "Gus Gable", "Gable Plumbing");
  const job = await createJob(admin, "Bath tap won't turn off");

  // The tradesman opens their link: nothing but a PIN screen.
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);
  const gate = page.getByTestId("pin-gate");
  await expect(gate).toContainText("Hi Gus");
  await expect(page.getByTestId("map")).toHaveCount(0);

  await enterPin(page, wrongPin(trade.pin));
  await expect(page.getByTestId("pin-error")).toContainText("4 tries left");

  await enterPin(page, trade.pin);
  await mapReady(page);
  await expect(page.getByTestId("trade-name")).toHaveText("Gable Plumbing");

  // They find the job and send a price.
  const row = page.getByTestId("job-row").filter({ hasText: "Bath tap won't turn off" });
  await expect(row).toContainText("Not priced yet");
  await row.click();
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toContainText("Piccadilly, Manchester");
  await expect(detail).not.toContainText("9 Secret Lane");
  await expect(detail).not.toContainText("Edith");

  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByText("Enter your price")).toBeVisible();
  await detail.getByLabel("Your best price").fill("abc");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByText("Enter the price as a number")).toBeVisible();

  await detail.getByLabel("Your best price").fill("185.50");
  await detail.getByRole("radio", { name: "Plus VAT" }).click();
  await detail.getByLabel("How long").fill("Two hours");
  await detail.getByLabel("Anything to add").fill("New cartridge fitted, parts included.");
  // A price needs a scope, and nothing in it that would tell the customer who it's from or what it costs.
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByText("Say what your price includes")).toBeVisible();
  await detail.getByLabel("What's included", { exact: true }).fill("Fit a new cartridge. Ring me on 07700 900123");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByText("Take out any phone numbers")).toBeVisible();
  await detail.getByLabel("What's included", { exact: true }).fill("Fit a new cartridge");
  await detail.getByLabel("What's not included").fill("Tiling");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByTestId("my-quote")).toContainText("£185.50");
  await expect(detail.getByTestId("my-quote")).toContainText("Plus VAT");

  // They think better of it and sharpen the price.
  await detail.getByTestId("edit-quote").click();
  await detail.getByLabel("Your best price").fill("170");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByTestId("my-quote")).toContainText("£170");
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: /My prices/ }).click();
  await expect(page.getByTestId("job-row")).toHaveCount(1);
  await expect(page.getByTestId("job-row")).toContainText("Your price · £170");

  // The admin sees it arrive and accepts it.
  const adminRow = adminPage.getByTestId("job-row").filter({ hasText: "Bath tap won't turn off" });
  await expect(adminRow).toContainText("1 price · from £170", { timeout: 15_000 });
  await adminRow.click();
  await adminPage.getByTestId("open-info").click();
  const card = adminPage.getByTestId("quote-card").filter({ hasText: "Gable Plumbing" });
  await expect(card).toContainText("£170");
  await expect(card).toContainText("Revised");
  await card.getByTestId("accept-quote").click();
  await adminPage.getByTestId("confirm-accept").click();
  await expect(card).toHaveAttribute("data-status", "accepted");
  await expect(adminPage.getByTestId("job-detail")).toContainText("Awarded to");

  // The tradesman is told, and only now gets the address.
  await expect(page.getByTestId("job-row")).toContainText("You won this · £170", { timeout: 15_000 });
  await page.getByTestId("job-row").click();
  // A won job's pin moves to the real spot; it opens straight from the list or the bubble.
  const open = page.getByTestId("open-info");
  await open.click();
  const won = page.getByTestId("job-detail");
  await expect(won).toContainText("This job is yours");
  await expect(won).toContainText("9 Secret Lane, M1 1AE");
  await expect(won).toContainText("Side gate code ZEBRA");
  await expect(won).toContainText("Edith");
  // The admin stays the point of contact: no phone number, no surname, no private notes.
  await expect(won).not.toContainText("07700 900444");
  await expect(won).not.toContainText("Testcase");
  await expect(won).not.toContainText("Private note");

  // The price is frozen once the job is awarded.
  const frozen = await context.request.put(`/api/t/${trade.urlKey}/jobs/${job.id}/quote`, {
    data: { amountPence: 100, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 },
  });
  expect(frozen.status()).toBe(409);
  await context.close();
});

test("five wrong PINs lock the link, and the right PIN no longer opens it", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Lola Lockett", "Lockett Electrical");
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);

  for (const left of [4, 3, 2, 1]) {
    await enterPin(page, wrongPin(trade.pin));
    await expect(page.getByTestId("pin-error")).toContainText(left === 1 ? "One more try" : `${left} tries left`);
  }
  await enterPin(page, wrongPin(trade.pin));
  const gate = page.getByTestId("pin-gate");
  await expect(gate).toHaveAttribute("data-locked", "true");
  await expect(gate).toContainText("This link is locked");
  await expect(page.getByTestId("lock-countdown")).toHaveText(/^1[45]:\d\d$/);
  await expect(page.getByTestId("pin-0")).toHaveCount(0);

  // Still locked after a reload, and the correct PIN is refused by the API too.
  await page.reload();
  await expect(page.getByTestId("pin-gate")).toHaveAttribute("data-locked", "true");
  const attempt = await context.request.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } });
  expect(attempt.status()).toBe(423);
  expect((await context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(401);

  // The admin lifts the lock; the same PIN now works.
  expect((await admin.post(`/api/admin/tradesmen/${trade.id}/unlock`)).status()).toBe(200);
  await page.reload();
  await enterPin(page, trade.pin);
  await mapReady(page);
  await context.close();
});

test("a new PIN signs the tradesman out everywhere and the old one stops working", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Ned Newpin", "Newpin Roofing");
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  expect((await context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(200);

  const reissued = (await (await admin.post(`/api/admin/tradesmen/${trade.id}/pin`)).json()).tradesman as { pin: string };
  expect(reissued.pin).not.toBe(trade.pin);

  // Their open session is dead straight away.
  expect((await context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(401);
  await page.reload();
  await expect(page.getByTestId("pin-gate")).toBeVisible();
  await enterPin(page, trade.pin);
  await expect(page.getByTestId("pin-error")).toBeVisible();
  await enterPin(page, reissued.pin);
  await mapReady(page);
  await context.close();
});

test("locking signs this device out", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Sam Shared", "Shared Van Ltd");
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  await page.getByTestId("trade-lock").click();
  await expect(page.getByTestId("pin-gate")).toBeVisible();
  expect((await context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(401);
  await context.close();
});

test("a switched-off tradesman's link looks like it never existed", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Olly Offboard", "Offboard Joinery");
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);

  expect((await admin.patch(`/api/admin/tradesmen/${trade.id}`, { data: { active: false } })).status()).toBe(200);
  await page.goto(`/t/${trade.urlKey}`);
  await expect(page.getByRole("heading", { name: "This link isn't valid" })).toBeVisible();
  expect((await context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(403);
  expect((await context.request.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } })).status()).toBe(403);
  await context.close();
});

test("a paused job disappears from tradesmen who haven't priced it", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Pia Paused", "Paused Tiling");
  const job = await createJob(admin, "Job that gets paused");
  const { page, context } = await visitor(browser);
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  const row = page.getByTestId("job-row").filter({ hasText: "Job that gets paused" });
  await expect(row).toHaveCount(1);

  expect((await admin.patch(`/api/admin/jobs/${job.id}`, { data: { status: "paused" } })).status()).toBe(200);
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  const quote = await context.request.put(`/api/t/${trade.urlKey}/jobs/${job.id}/quote`, {
    data: { amountPence: 5000, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 },
  });
  expect(quote.status()).toBe(404);
  await context.close();
});

test("adding a tradesman in the drawer gives a link and a PIN to pass on", async ({ adminPage: page, browser }) => {
  await page.getByTestId("open-links").click();
  await page.getByTestId("tab-tradesmen").click();
  await page.getByTestId("new-tradesman").click();
  await page.getByLabel("Their name").fill("Dee Drawer");
  await page.getByLabel("Business name").fill("Drawer & Sons Decorating");
  await page.getByTestId("tradesman-form").getByRole("button", { name: "Decorating", pressed: false }).click();
  await page.getByTestId("create-tradesman").click();

  const card = page.getByTestId("tradesman-card").filter({ hasText: "Drawer & Sons Decorating" });
  await expect(card).toBeVisible();
  const urlKey = (await card.getAttribute("data-key")) as string;
  const pin = (await card.getAttribute("data-pin")) as string;
  expect(urlKey).toMatch(/^drawer-and-sons-decorating-[a-z0-9]{6}$/);
  expect(pin).toMatch(/^\d{4}$/);
  // A freshly made card shows its PIN so it can be read out; it can be hidden again.
  await expect(card.getByTestId("tradesman-pin")).toHaveText(pin);
  await card.getByTestId("toggle-pin").click();
  await expect(card.getByTestId("tradesman-pin")).toHaveText("••••");

  const trade = await visitor(browser);
  await openPinGate(trade.page, urlKey);
  await enterPin(trade.page, pin);
  await mapReady(trade.page);
  await expect(trade.page.getByTestId("trade-name")).toHaveText("Drawer & Sons Decorating");
  await trade.context.close();
});
