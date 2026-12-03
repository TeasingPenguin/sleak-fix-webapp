import { boardCard, createJob, createTradesman, enterPin, expect, mapReady, openPinGate, PASSCODE, test } from "./support/fixtures";

// The same screens on a phone: a docked card instead of an anchored bubble, a pull-up list
// instead of a side panel.

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("nothing on the map screen is wider than the phone", async ({ adminPage: page }) => {
  await expect(page.getByTestId("mobile-sheet")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // The four-way switch, add button and menu all fit in the bar.
  for (const id of ["mode-admin", "mode-tradesman", "mode-customer", "mode-id", "add-job", "admin-menu"]) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
});

test("tapping a pin docks a card at the bottom; Open info fills the screen", async ({ adminPage: page }) => {
  await expect(page.getByTestId("job-pin").first()).toBeVisible();
  await page.getByTestId("job-pin").first().tap();
  const card = page.getByTestId("job-popup");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(700);
  expect(box.width).toBeGreaterThan(340);
  // The pull-up list steps aside while a job is selected.
  await expect(page.getByTestId("mobile-sheet")).toHaveCount(0);

  await card.getByTestId("open-info").tap();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toBeVisible();
  const sheet = (await detail.boundingBox())!;
  expect(sheet.width).toBe(390);
  await page.getByRole("button", { name: "Close" }).first().tap();
  await expect(detail).toBeHidden();
  await card.getByRole("button", { name: "Close" }).tap();
  await expect(card).toBeHidden();
  await expect(page.getByTestId("mobile-sheet")).toBeVisible();
});

test("the list pulls up, and choosing a job takes you to it on the map", async ({ adminPage: page }) => {
  const sheet = page.getByTestId("mobile-sheet");
  await expect(sheet).toHaveAttribute("data-open", "false");
  // Rows in the collapsed list can't be reached by accident.
  await expect(sheet.getByTestId("job-row").first()).not.toBeInViewport();

  await sheet.getByRole("button", { expanded: false }).tap();
  await expect(sheet).toHaveAttribute("data-open", "true");
  await expect(sheet.getByTestId("job-row").first()).toBeInViewport();
  // The list scrolls inside the sheet; the London job is further down it.
  const row = sheet.getByTestId("job-row").filter({ hasText: "Clapham, London" });
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeInViewport();
  await row.tap();
  await expect(page.getByTestId("job-popup")).toContainText("Repaint lounge and hallway");
  await expect(page.locator('[data-testid="job-pin"][data-state="selected"]')).toHaveCount(1);
});

test("the map credit stays visible above the bottom sheet", async ({ adminPage: page }) => {
  const credit = page.locator(".maplibregl-ctrl-attrib");
  await expect(credit).toBeVisible();
  await expect(credit).toContainText("Test map data");
  const creditBox = (await credit.boundingBox())!;
  const sheetBox = (await page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).boundingBox())!;
  expect(creditBox.y + creditBox.height).toBeLessThanOrEqual(sheetBox.y + 1);
});

test("a tradesman can sign in and price a job with one thumb", async ({ admin, context, page }) => {
  const trade = await createTradesman(admin, "Thea Thumb", "Thumb Cleaning", { trades: ["cleaning"] });
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);

  await page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).tap();
  await page.getByTestId("job-row").filter({ hasText: "Patio and driveway jet wash" }).tap();
  await page.getByTestId("job-popup").getByTestId("open-info").tap();
  const detail = page.getByTestId("job-detail");
  const price = detail.getByLabel("Your best price");
  await price.scrollIntoViewIfNeeded();
  // A phone gets the number pad for the price.
  await expect(price).toHaveAttribute("inputmode", "decimal");
  await price.fill("165");
  await detail.getByLabel("What's included", { exact: true }).fill("The whole patio and driveway");
  await detail.getByTestId("quote-submit").tap();
  await expect(detail.getByTestId("my-quote")).toContainText("£165");

  // Their session is theirs alone: it doesn't unlock the admin's side.
  expect((await context.request.get("/api/admin/feed")).status()).toBe(401);
});

test("the login page fits and uses a numeric keypad", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByTestId("login-form")).toHaveAttribute("data-ready", "true");
  const input = page.getByLabel("Passcode");
  await expect(input).toHaveAttribute("inputmode", "numeric");
  await input.fill(PASSCODE);
  await page.getByRole("button", { name: "Open the map" }).tap();
  await mapReady(page);
});

test("the board and the sheet fit a phone: one column at a time, and a card is moved from the dock", async ({ admin, adminPage: page }) => {
  const job = await createJob(admin, "Phone: move me with a thumb");
  // On a phone the Map / Board / Sheet switch has its own strip under the top bar, and there is only one of it.
  for (const id of ["view-map", "view-board", "view-sheet"]) {
    await expect(page.getByTestId(id)).toHaveCount(1);
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThan(56);
  }

  await page.getByTestId("view-board").tap();
  await expect(page.getByTestId("board")).toHaveAttribute("data-ready", "true");
  // The page itself never scrolls sideways; the columns scroll inside the board.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const scroller = page.getByTestId("board-scroll");
  expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const column = (await page.locator('[data-testid="board-column"][data-stage="open"]').boundingBox())!;
  expect(column.width).toBeLessThanOrEqual(330);

  // Pick the card up with its hand (always showing on a touchscreen) and choose where it goes.
  const card = boardCard(page, job.id);
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByTestId("card-carry")).toBeVisible();
  await card.getByTestId("card-carry").tap();
  const dock = page.getByTestId("carry-dock");
  await expect(dock).toBeVisible();
  const dockBox = (await dock.boundingBox())!;
  expect(dockBox.x).toBeGreaterThanOrEqual(0);
  expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(390);
  await dock.locator('[data-stage="paused"]').tap();
  await expect(card).toHaveAttribute("data-stage", "paused");

  // A tap on a card opens the job, full width.
  await card.tap();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toBeVisible();
  expect((await detail.boundingBox())!.width).toBe(390);
  await page.getByRole("button", { name: "Close" }).first().tap();

  await page.getByTestId("view-sheet").tap();
  await expect(page.getByTestId("sheet")).toHaveAttribute("data-ready", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // The table is wider than the phone and scrolls inside its own box, with the job's name pinned.
  expect(await page.getByTestId("sheet-scroll").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByTestId("sheet-scroll").evaluate((el) => el.scrollTo({ left: 600 }));
  const first = (await page.locator('[data-testid="sheet-row"] [role="cell"]').first().boundingBox())!;
  expect(first.x).toBeGreaterThanOrEqual(0);
  expect(first.x).toBeLessThan(40);
});

test("the button is on every job, says why a demo one can't be sent, and shares a phone's card equally", async ({ admin, adminPage: page }) => {
  const paused = await createJob(admin, "Phone: paused, not for alerting", { status: "paused" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).click();
  await page.getByTestId("job-row").filter({ hasText: "Roof moss removal" }).click();
  const popup = page.getByTestId("job-popup");
  await expect(popup.getByTestId("text-trades-open")).toBeVisible();
  const [info, alert] = [(await popup.getByTestId("open-info").boundingBox())!, (await popup.getByTestId("text-trades-open").boundingBox())!];
  expect(Math.abs(info.width - alert.width)).toBeLessThan(2);
  expect(alert.x).toBeGreaterThan(info.x + info.width);
  await page.waitForTimeout(600);
  await page.screenshot({ path: ".playwright/shots/popup-phone.png" });
  await popup.getByTestId("text-trades-open").click();
  await expect(page.getByTestId("cant-alert")).toContainText("demo job");
  await expect(page.getByTestId("trades-send")).toBeDisabled();
  // One of the admin's own that isn't open says so too.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("text-trades")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).click();
  await page.getByTestId("job-row").filter({ hasText: "not for alerting" }).click();
  await popup.getByTestId("text-trades-open").click();
  await expect(page.getByTestId("cant-alert")).toContainText("Only open jobs");
  expect((await admin.post(`/api/admin/jobs/${paused.id}/outreach`)).status()).toBe(409);
  expect((await admin.delete(`/api/admin/jobs/${paused.id}`)).ok()).toBe(true);
});

for (const [way, width, height] of [["upright", 390, 664], ["sideways", 740, 340]] as const) {
  test(`a customer can always get past the photos to their prices (${way})`, async ({ adminPage: page }) => {
    await page.setViewportSize({ width, height });
    await page.getByTestId("mode-customer").click();
    await page.getByTestId("preview-who").click();
    await page.getByTestId("finder-search").fill("priya");
    await page.getByTestId("finder-row").first().click();
    await expect(page.getByTestId("finder")).toHaveCount(0);
    const detail = page.getByTestId("job-detail");
    const photo = detail.getByRole("img", { name: /, photo 1$/ });
    const openInfo = async () => {
      if (!(await page.getByTestId("open-info").isVisible())) await page.getByTestId("job-pin").first().tap();
      await page.getByTestId("open-info").tap();
      await expect(photo).toBeVisible();
    };
    await openInfo();

    // A photo filling the window can be put away again: the button isn't under the one that closes the window.
    await photo.tap({ position: { x: 60, y: 60 } });
    const shrink = detail.getByRole("button", { name: "Back to details" });
    await expect(shrink).toBeVisible();
    await page.screenshot({ path: `.playwright/shots/photo-full-${way}.png` });
    await shrink.tap({ timeout: 3000 });
    await expect(shrink).toHaveCount(0);

    // Closing the window with a photo that big doesn't bring it back like that.
    await photo.tap({ position: { x: 60, y: 60 } });
    await expect(shrink).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).last().tap();
    await expect(detail).toHaveCount(0);
    await openInfo();
    await expect(shrink).toHaveCount(0);

    // A real swipe up that starts on the photo moves down to the details.
    const box = (await photo.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const x = box.x + 60;
    const y = box.y + Math.min(box.height, height - box.y) - 20;
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - i * 15 }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await photo.boundingBox())!.y).toBeLessThan(box.y - 40);
    await page.screenshot({ path: `.playwright/shots/photo-scrolled-${way}.png` });

    // And the accept button can be reached, with nothing over it.
    const accept = detail.getByTestId("accept-option").first();
    await accept.scrollIntoViewIfNeeded();
    await accept.tap({ trial: true, timeout: 3000 });
    await page.screenshot({ path: `.playwright/shots/photo-accept-${way}.png` });
  });
}
