import { readFileSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { addPrice, createJob, createTradeAccount, createTradesman, dragCard, enterPin, expect, mapReady, openPinGate, SEED_MEDIA, test, visitor } from "./support/fixtures";

// Checking somebody's ID by eye, and finding somebody among many.
//
// A tradesman sends a photo of their passport or driving licence and a selfie. The admin has a
// list of who is waiting (as a map, a board or a sheet), looks at the two pictures side by side,
// and gives the blue tick or sends them back. Either way both pictures are deleted there and then.
//
// The second half is the box that says which tradesman or customer the app is being shown as:
// it opens a search, with towns and trades to tick, and puts whoever it finds on the map.

/** Any real photo will do for both pictures: the app can't tell a passport from a tap, which is why a person looks. */
const PHOTO = path.join(SEED_MEDIA, "leak-tap.jpg");
const OTHER_PHOTO = path.join(SEED_MEDIA, "fuse-board.jpg");

/** Sends one of the two pictures for a tradesman without a browser. The admin can act for anybody, so this is the admin doing it. */
async function sendPicture(admin: APIRequestContext, urlKey: string, part: "document" | "face", file = PHOTO) {
  const res = await admin.put(`/api/t/${urlKey}/profile/id/${part}`, { data: readFileSync(file), headers: { "content-type": "image/jpeg" } });
  expect(res.status(), await res.text()).toBe(200);
}

const row = (page: Page, id: string) => page.locator(`[data-testid="id-row"][data-tradesman="${id}"]`);
const card = (page: Page, id: string) => page.locator(`[data-testid="id-card"][data-tradesman="${id}"]`);
const column = (page: Page, stage: string) => page.locator(`[data-testid="id-column"][data-stage="${stage}"]`);
const waiting = async (admin: APIRequestContext) => ((await (await admin.get("/api/admin/activity")).json()) as { idChecksWaiting: number }).idChecksWaiting;

async function openIdChecks(page: Page) {
  await page.getByTestId("mode-id").click();
  await expect(page.getByTestId("id-panel")).toHaveAttribute("data-ready", "true");
}

test("a tradesman sends their ID and a selfie; the admin looks, sends it back once, then verifies; nothing of either picture is kept", async ({ admin, adminPage, browser }) => {
  test.setTimeout(150_000);
  const trade = await createTradesman(admin, "Ivy Dent", "Dent & Daughter Decorating", { phone: "07700 900330", trades: ["painting"], basePostcode: "M1 1AE" });
  const job = await createJob(admin, "Paint the hall, please");
  await addPrice(admin, job.id, trade.id, 30000);
  const tracking = ((await (await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} })).json()) as { token: string }).token;
  const before = await waiting(admin);

  const { page, context } = await visitor(browser, { mobile: true });
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  // Four digits are not enough to send in somebody's passport.
  const picture = { data: readFileSync(PHOTO), headers: { "content-type": "image/jpeg" } };
  expect((await context.request.put(`/api/t/${trade.urlKey}/profile/id/document`, picture)).status()).toBe(403);

  await createTradeAccount(page, admin, "ivy@dent.example", "07700 900330");
  const drawer = page.getByTestId("account-drawer");
  await drawer.getByTestId("account-tab-profile").click();
  const idCard = drawer.getByTestId("profile-id");
  await expect(idCard).toHaveAttribute("data-state", "none");
  await expect(idCard.getByTestId("id-badge")).toHaveText("ID not verified");
  await expect(idCard.getByTestId("id-progress")).toHaveAttribute("data-sent", "0");
  await expect(idCard.getByTestId("id-progress")).toHaveText("0 of 2");
  await expect(idCard.getByTestId("id-note")).toContainText("Only staff at Sleak Property Services see these");
  await expect(idCard.getByTestId("id-note")).toContainText("deleted as soon as they've been checked");

  // One of two: its box turns green, and it is never shown back.
  await idCard.getByTestId("id-input-document").setInputFiles(PHOTO);
  await expect(idCard.getByTestId("id-progress")).toHaveText("1 of 2");
  await expect(idCard).toHaveAttribute("data-state", "part");
  await expect(idCard.getByTestId("id-part-document")).toHaveAttribute("data-sent", "true");
  await expect(idCard.getByTestId("id-part-document")).toContainText("Nobody but Sleak Property Services can open it");
  await expect(idCard.getByTestId("id-part-face")).toHaveAttribute("data-sent", "false");
  await expect(idCard.locator("img")).toHaveCount(0);
  // Half an ID isn't something for the admin to do yet.
  expect(await waiting(admin)).toBe(before);

  // They can take it back and send a different one.
  await idCard.getByTestId("id-remove-document").click();
  await expect(idCard.getByTestId("id-progress")).toHaveText("0 of 2");
  await idCard.getByTestId("id-input-document").setInputFiles(PHOTO);
  await expect(idCard.getByTestId("id-progress")).toHaveText("1 of 2");
  await idCard.getByTestId("id-input-face").setInputFiles(OTHER_PHOTO);
  await expect(idCard.getByTestId("id-progress")).toHaveText("2 of 2");
  await expect(idCard).toHaveAttribute("data-state", "ready");
  await expect(idCard.getByTestId("id-note")).toContainText("Both sent. Waiting for Sleak Property Services to check them");

  // Nothing they are sent says where the pictures are, and the admin's doors are shut to them.
  const told = await (await context.request.get(`/api/t/${trade.urlKey}/profile`)).text();
  expect(told).not.toMatch(/id-checks|\.bin|documentUrl|faceUrl/);
  for (const url of ["/api/admin/id-checks", `/api/admin/id-checks/${trade.id}`, `/api/admin/id-checks/${trade.id}/document`, `/api/admin/id-checks/${trade.id}/face`]) {
    expect((await context.request.get(url)).status(), url).toBe(401);
  }
  expect((await context.request.post(`/api/admin/id-checks/${trade.id}`, { data: { decision: "verify" } })).status()).toBe(401);

  // The admin: a number on the pill, and the person in the list.
  const adminView = adminPage;
  await expect(adminView.getByTestId("id-count")).toHaveText(String(before + 1), { timeout: 15_000 });
  await openIdChecks(adminView);
  await expect(row(adminView, trade.id)).toHaveAttribute("data-stage", "ready");
  await expect(row(adminView, trade.id)).toContainText("Dent & Daughter Decorating");
  await expect(row(adminView, trade.id)).toContainText("Manchester");
  await adminView.locator(`[data-testid="id-row"][data-tradesman="${trade.id}"] + span`).getByTestId("id-check").click();

  const review = adminView.getByTestId("id-review");
  await expect(review).toHaveAttribute("data-stage", "ready");
  await expect(review).toContainText("Ivy Dent");
  for (const part of ["document", "face"]) {
    await expect(review.getByTestId(`review-${part}`)).toHaveAttribute("data-there", "true");
    // The picture really arrives, as a picture.
    await expect.poll(() => review.getByTestId(`review-${part}`).locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(300);
  }
  await expect(review.getByTestId("review-delete-note")).toContainText("Both pictures are deleted the moment you choose");
  // The tick can't be given without saying each of the three things is so.
  await expect(review.getByTestId("review-verify")).toBeDisabled();
  await expect(review.getByTestId("review-checklist")).toContainText("The name on it is Ivy Dent.");
  const sent = await adminView.context().request.get(`/api/admin/id-checks/${trade.id}/document`);
  expect(sent.status()).toBe(200);
  expect(sent.headers()["content-type"]).toBe("image/jpeg");
  expect(sent.headers()["cache-control"]).toContain("no-store");
  expect(sent.headers()["content-security-policy"]).toContain("sandbox");

  // Pressing a picture makes it bigger; Escape puts it away without closing the window.
  await review.getByTestId("review-document").getByRole("button").click();
  await expect(review.getByTestId("review-zoom")).toBeVisible();
  await adminView.keyboard.press("Escape");
  await expect(review.getByTestId("review-zoom")).toHaveCount(0);
  await expect(review).toBeVisible();

  // Sent back, with why.
  await review.getByTestId("review-send-back-open").click();
  await expect(review.getByTestId("review-send-back-confirm")).toBeDisabled();
  await review.getByTestId("review-reason-blurry").click();
  await review.getByTestId("review-note").fill("Try it by a window.");
  await expect(review.getByTestId("review-told")).toContainText("The photo of your ID was too blurred or too dark to read. Try it by a window.");
  await review.getByTestId("review-send-back-confirm").click();
  await expect(review).toBeHidden();
  await expect(row(adminView, trade.id)).toHaveAttribute("data-stage", "sent_back");
  await expect(adminView.getByTestId("id-count")).toHaveCount(before === 0 ? 0 : 1);
  // Gone, for the admin as for everybody.
  expect((await adminView.context().request.get(`/api/admin/id-checks/${trade.id}/document`)).status()).toBe(404);
  expect((await adminView.context().request.get(`/api/admin/id-checks/${trade.id}/face`)).status()).toBe(404);

  // The tradesman is told why, and starts again from nothing.
  await page.reload();
  await mapReady(page);
  await page.getByTestId("trade-account").click();
  await drawer.getByTestId("account-tab-profile").click();
  await expect(idCard).toHaveAttribute("data-state", "sent_back");
  await expect(idCard.getByTestId("id-sent-back")).toContainText("Please send both again. The photo of your ID was too blurred or too dark to read. Try it by a window.");
  await expect(idCard.getByTestId("id-progress")).toHaveText("0 of 2");
  await idCard.getByTestId("id-input-document").setInputFiles(PHOTO);
  await expect(idCard.getByTestId("id-progress")).toHaveText("1 of 2");
  await expect(idCard.getByTestId("id-sent-back")).toHaveCount(0);
  await idCard.getByTestId("id-input-face").setInputFiles(OTHER_PHOTO);
  await expect(idCard.getByTestId("id-progress")).toHaveText("2 of 2");

  // Second time: three ticks, then the tick.
  await expect(row(adminView, trade.id)).toHaveAttribute("data-stage", "ready", { timeout: 15_000 });
  await row(adminView, trade.id).click();
  // They have a postcode, so pressing them in the list finds them on the map, with a card over their pin
  // (or over the pin they share, if somebody else's ID is at the same spot).
  await expect(adminView.getByTestId("id-map-card")).toContainText("Dent & Daughter Decorating");
  await expect(adminView.getByTestId("id-map-card")).toContainText("Ready to check");
  await adminView.getByTestId("id-map-check").click();
  await expect(review.getByTestId("review-face")).toHaveAttribute("data-there", "true");
  for (const id of ["document", "face"]) await review.getByTestId(`review-check-${id}`).click();
  await expect(review.getByTestId("review-verify")).toBeDisabled();
  await review.getByTestId("review-check-name").click();
  await review.getByTestId("review-verify").click();
  await expect(review).toBeHidden();
  await expect(row(adminView, trade.id)).toHaveAttribute("data-stage", "verified");
  expect((await adminView.context().request.get(`/api/admin/id-checks/${trade.id}/document`)).status()).toBe(404);
  expect((await adminView.context().request.get(`/api/admin/id-checks/${trade.id}/face`)).status()).toBe(404);
  expect(await waiting(admin)).toBe(before);
  const events = ((await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[] }).events.map((e) => e.summary);
  expect(events).toContain("Dent & Daughter Decorating's ID was checked and they are marked as ID verified. Both pictures have been deleted");

  // The tradesman has the blue tick, nothing more to send, and their customer sees it on the price.
  await page.reload();
  await mapReady(page);
  await page.getByTestId("trade-account").click();
  await drawer.getByTestId("account-tab-profile").click();
  await expect(idCard).toHaveAttribute("data-state", "verified");
  await expect(idCard.getByTestId("id-badge")).toHaveText("ID verified");
  await expect(idCard).toContainText("The pictures you sent have been deleted");
  await expect(idCard.getByTestId("id-input-document")).toHaveCount(0);
  expect((await context.request.put(`/api/t/${trade.urlKey}/profile/id/document`, picture)).status()).toBe(409);
  const seen = (await (await context.request.get(`/api/c/${tracking}`)).json()) as { job: { options: { trust: { idVerified: boolean } }[] } };
  expect(seen.job.options[0].trust.idVerified).toBe(true);
  await context.close();
});

test("the ID checks as a map, a board and a sheet: who is part-way, who is ready, who was sent back and who was ticked lately", async ({ admin, adminPage: page }) => {
  test.setTimeout(120_000);
  const ready = await createTradesman(admin, "Rhea Ready", "Ready Roofing", { trades: ["roofing"], basePostcode: "LS1 4AP", phone: "07700 900331" });
  const part = await createTradesman(admin, "Paul Part", "Part-Way Plastering", { trades: ["plastering"], basePostcode: "FY4 1EZ", phone: "07700 900332" });
  const back = await createTradesman(admin, "Bea Back", "", { trades: ["tiling"], phone: "07700 900333" });
  const done = await createTradesman(admin, "Dom Done", "Done Decorating", { trades: ["painting"], basePostcode: "M1 1AE", phone: "07700 900334" });
  const before = await waiting(admin);
  for (const who of [ready, back, done]) for (const p of ["document", "face"] as const) await sendPicture(admin, who.urlKey, p);
  await sendPicture(admin, part.urlKey, "face");
  expect(await waiting(admin)).toBe(before + 3);
  expect((await admin.post(`/api/admin/id-checks/${back.id}`, { data: { decision: "send_back", reason: "expired" } })).status()).toBe(200);
  expect((await admin.post(`/api/admin/id-checks/${done.id}`, { data: { decision: "verify" } })).status()).toBe(200);
  // One picture isn't enough to say yes to.
  expect((await admin.post(`/api/admin/id-checks/${part.id}`, { data: { decision: "verify" } })).status()).toBe(409);

  // The map: a list beside it, and a pin for everybody with a postcode.
  await page.reload();
  await mapReady(page);
  await expect(page.getByTestId("id-count")).toHaveText(String(before + 1));
  await openIdChecks(page);
  await expect(page.getByTestId("stage")).toHaveAttribute("data-view", "map");
  await expect(row(page, ready.id)).toHaveAttribute("data-stage", "ready");
  await expect(row(page, part.id)).toHaveAttribute("data-stage", "part");
  await expect(row(page, back.id)).toHaveAttribute("data-stage", "sent_back");
  await expect(row(page, done.id)).toHaveAttribute("data-stage", "verified");
  await expect(page.getByTestId("id-waiting")).toHaveText(`${before + 1} to check`);
  // Jobs step aside: this is a map of people.
  await expect(page.getByTestId("job-pin")).toHaveCount(0);
  await page.getByTestId("id-search").fill("ready roofing");
  await expect(page.getByTestId("id-row")).toHaveCount(1);
  await expect(page.getByTestId("person-pin")).toHaveCount(1);
  await page.getByTestId("person-pin").click();
  await expect(page.getByTestId("id-map-card")).toContainText("Ready Roofing");
  await expect(page.getByTestId("id-map-card")).toContainText("Leeds");
  await page.getByTestId("id-map-check").click();
  await expect(page.getByTestId("id-review")).toHaveAttribute("data-stage", "ready");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("id-review")).toBeHidden();
  // Somebody with no postcode has no pin: pressing them opens what they sent (here, the note that it went back).
  await page.getByTestId("id-search").fill("bea back");
  await expect(page.getByTestId("person-pin")).toHaveCount(0);
  await row(page, back.id).click();
  await expect(page.getByTestId("id-review")).toHaveAttribute("data-stage", "sent_back");
  await expect(page.getByTestId("id-review")).toContainText("The ID you sent has run out");
  await page.keyboard.press("Escape");
  await page.getByTestId("id-search").fill("");

  // The board: a column for each stage.
  await page.getByTestId("view-board").click();
  await expect(page.getByTestId("id-board")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("stage")).toHaveAttribute("data-view", "id-board");
  await expect(column(page, "ready").locator(card(page, ready.id))).toHaveCount(1);
  await expect(column(page, "part").locator(card(page, part.id))).toHaveCount(1);
  await expect(column(page, "sent_back").locator(card(page, back.id))).toHaveCount(1);
  await expect(column(page, "verified").locator(card(page, done.id))).toHaveCount(1);
  await expect(card(page, part.id).getByTestId("id-progress")).toHaveText("1 of 2");
  // Half an ID can't be dragged to Verified. Nothing opens, nothing changes.
  await dragCard(page, card(page, part.id), column(page, "verified"));
  await expect(page.getByTestId("id-review")).toHaveCount(0);
  await expect(column(page, "part").locator(card(page, part.id))).toHaveCount(1);
  // A ready one can, and what that does is open the two pictures: the tick is only ever given from there.
  await dragCard(page, card(page, ready.id), column(page, "verified"));
  await expect(page.getByTestId("id-review")).toHaveAttribute("data-stage", "ready");
  await expect(page.getByTestId("review-verify")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(column(page, "ready").locator(card(page, ready.id))).toHaveCount(1);
  // Dragged to Sent back, it opens on the reasons.
  await dragCard(page, card(page, part.id), column(page, "sent_back"));
  await expect(page.getByTestId("review-send-back")).toBeVisible();
  await page.getByTestId("review-reason-wrong_document").click();
  await page.getByTestId("review-send-back-confirm").click();
  await expect(column(page, "sent_back").locator(card(page, part.id))).toHaveCount(1);
  await page.getByTestId("id-board-search").fill("done decorating");
  await expect(page.getByTestId("id-card")).toHaveCount(1);

  // The sheet: rows to sort and filter.
  await page.getByTestId("view-sheet").click();
  await expect(page.getByTestId("id-sheet")).toHaveAttribute("data-ready", "true");
  const sheetRow = (id: string) => page.locator(`[data-testid="id-sheet-row"][data-tradesman="${id}"]`);
  await expect(sheetRow(ready.id)).toContainText("Leeds");
  // Whoever is waiting on the admin comes first.
  await expect(page.getByTestId("id-sheet-row").first()).toHaveAttribute("data-stage", "ready");
  await page.getByTestId("id-filter-sent_back").click();
  await expect(sheetRow(back.id)).toHaveCount(1);
  await expect(sheetRow(part.id)).toHaveCount(1);
  await expect(sheetRow(ready.id)).toHaveCount(0);
  await page.getByTestId("id-filter-all").click();
  await page.getByTestId("id-sheet-search").fill("leeds");
  await expect(page.getByTestId("id-sheet-row")).toHaveCount(1);
  await sheetRow(ready.id).getByTestId("id-sheet-check").click();
  const review = page.getByTestId("id-review");
  for (const id of ["document", "face", "name"]) await review.getByTestId(`review-check-${id}`).click();
  await review.getByTestId("review-verify").click();
  await expect(review).toBeHidden();
  await expect(sheetRow(ready.id)).toHaveAttribute("data-stage", "verified");

  // A verified one can have its tick taken away again from here.
  await page.getByTestId("id-sheet-search").fill("done decorating");
  await sheetRow(done.id).click();
  await expect(review).toHaveAttribute("data-stage", "verified");
  await expect(review).toContainText("Nothing they sent has been kept");
  await review.getByTestId("review-untick").click();
  await expect(review).toBeHidden();
  await expect(sheetRow(done.id)).toHaveCount(0);
  expect(await waiting(admin)).toBe(before);
});

test("ticking that the admin has seen somebody's ID in person throws away anything they had sent in", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Mel Met", "Met In Person Ltd", { phone: "07700 900335" });
  await sendPicture(admin, trade.urlKey, "document");
  await sendPicture(admin, trade.urlKey, "face");
  await page.getByTestId("open-links").click();
  await page.getByTestId("tab-tradesmen").click();
  const theirs = page.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  // Their card says there is an ID to look at, within a few seconds of it arriving.
  await expect(theirs.getByTestId("links-to-check")).toContainText("ID to check", { timeout: 20_000 });
  await theirs.getByTestId("profile-details").click();
  const profile = page.getByTestId("profile-dialog");
  await expect(profile.getByTestId("profile-id")).toHaveAttribute("data-state", "ready");
  // From their profile the two pictures open over the top of it.
  await profile.getByTestId("id-review-open").click();
  await expect(page.getByTestId("id-review")).toHaveAttribute("data-stage", "ready");
  // Escape puts the pictures away and leaves the profile underneath where it was.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("id-review")).toBeHidden();
  await expect(profile).toBeVisible();
  await profile.getByTestId("id-toggle").click();
  await expect(profile.getByTestId("profile-id")).toHaveAttribute("data-state", "verified");
  expect((await admin.get(`/api/admin/id-checks/${trade.id}/document`)).status()).toBe(404);
  expect((await admin.get(`/api/admin/id-checks/${trade.id}/face`)).status()).toBe(404);
});

test("finding a tradesman among many: the box opens a search, every letter narrows it, towns and trades can be ticked, and the map follows", async ({ admin, adminPage: page }) => {
  test.setTimeout(120_000);
  // Lancaster is nobody's but this test's.
  const sparks = await createTradesman(admin, "Lara Sparks", "Lancaster Sparks", { trades: ["electrical"], basePostcode: "LA1 1AA", phone: "07700 900341" });
  await createTradesman(admin, "Len Volt", "Lune Valley Electrics", { trades: ["electrical", "heating"], basePostcode: "LA1 1AA", phone: "07700 900342" });
  await createTradesman(admin, "Lou Pipe", "Castle Plumbing", { trades: ["plumbing"], basePostcode: "LA1 1AA", phone: "07700 900343" });
  await createTradesman(admin, "Lee Slate", "Morecambe Bay Roofing", { trades: ["roofing"], basePostcode: "LA1 1AA", phone: "07700 900344" });
  await createTradesman(admin, "Nell Nowhere", "Lancaster Lass Handywoman", { trades: ["handyman"], basePostcode: "", phone: "07700 900345" });
  // And an electrician somewhere else altogether.
  await createTradesman(admin, "Lee Leeds", "Aire Light & Power", { trades: ["electrical"], basePostcode: "LS1 4AP", phone: "07700 900349" });
  await createJob(admin, "Rewire the workshop", { category: "electrical", customerName: "Lana Lancaster", town: "Lancaster", areaLabel: "Castle, Lancaster", postcode: "LA1 1AA", lat: 54.0501, lng: -2.7999 });
  await createJob(admin, "Leak under the bath", { category: "plumbing", customerName: "Lance Leak", town: "Lancaster", areaLabel: "Castle, Lancaster", postcode: "LA1 1AA", lat: 54.0452, lng: -2.8031 });
  await page.reload();
  await mapReady(page);

  await page.getByTestId("mode-tradesman").click();
  await expect(page.getByTestId("preview-banner")).toBeVisible();
  await page.getByTestId("preview-who").click();
  const finder = page.getByTestId("finder");
  await expect(finder).toBeVisible();
  // The top line is the search, with the cursor already in it.
  const search = finder.getByTestId("finder-search");
  await expect(search).toBeFocused();
  await expect(page.getByTestId("finding-banner")).toBeVisible();
  const rows = finder.getByTestId("finder-row");
  const everybody = await rows.count();
  expect(everybody).toBeGreaterThanOrEqual(6);
  // People take the jobs' place on the map.
  await expect(page.getByTestId("job-pin")).toHaveCount(0);
  await expect(page.locator('[data-testid="person-pin"], [data-testid="people-stack"]').first()).toBeVisible();

  // Every letter narrows it, in the list and on the map.
  let last = everybody;
  for (const typed of ["l", "la", "lan", "lanc", "lancaster"]) {
    await search.fill(typed);
    await expect.poll(async () => rows.count()).toBeLessThanOrEqual(last);
    last = await rows.count();
  }
  // Four are in Lancaster, and a fifth has it in her name but no postcode, so she is listed and not on the map.
  await expect(rows).toHaveCount(5);
  await expect(finder.getByTestId("finder-count")).toHaveText("5 tradesmen");
  await expect(rows.filter({ hasText: "Lancaster Lass Handywoman" })).toContainText("not on map");
  // The four share a postcode, so they share a pin, which says how many it holds.
  await expect(page.getByTestId("people-stack")).toHaveAttribute("data-count", "4");
  await expect(page.getByTestId("person-pin")).toHaveCount(0);

  // Town and trade together.
  await search.fill("lancaster electrician");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Lancaster Sparks");
  await expect(rows.nth(1)).toContainText("Lune Valley Electrics");
  await expect(page.getByTestId("people-stack")).toHaveAttribute("data-count", "2");
  // The trade on its own finds them wherever they are.
  await search.fill("electrician");
  await expect.poll(async () => rows.count()).toBeGreaterThan(2);
  await expect(rows.filter({ hasText: "Aire Light & Power" })).toContainText("Leeds");
  await search.fill("zzzz nobody");
  await expect(finder.getByTestId("finder-count")).toHaveText("Nobody fits");
  await expect(page.locator('[data-testid="person-pin"], [data-testid="people-stack"]')).toHaveCount(0);
  await finder.getByTestId("finder-clear").click();
  await expect(rows).toHaveCount(everybody);

  // The same by ticking: a town, then a trade as well.
  const lancaster = finder.locator('[data-testid="finder-town"][data-town="lancaster"]');
  await expect(lancaster).toContainText("4");
  await lancaster.click();
  await expect(lancaster).toHaveAttribute("aria-checked", "true");
  await expect(rows).toHaveCount(4);
  await finder.getByTestId("finder-trades").getByRole("button", { expanded: false }).click();
  const electrical = finder.locator('[data-testid="finder-trade"][data-trade="electrical"]');
  // The figure beside it is how many it would leave: Lancaster's electricians, not the country's.
  await expect(electrical).toContainText("2");
  await electrical.click();
  await expect(rows).toHaveCount(2);
  // More than one of each can be ticked: plumbers as well.
  await finder.locator('[data-testid="finder-trade"][data-trade="plumbing"]').click();
  await expect(rows).toHaveCount(3);
  await finder.locator('[data-testid="finder-trade"][data-trade="plumbing"]').click();
  // A name on top of the ticks.
  await search.fill("lune");
  await expect(rows).toHaveCount(1);
  await search.fill("");

  // And the customers there who want that trade, on the same map.
  await expect(finder.getByTestId("finder-kind-customer")).toContainText("1");
  await finder.getByTestId("finder-kind-customer").click();
  await expect(finder.getByTestId("finder-count")).toHaveText("2 tradesmen · 1 customer");
  await expect(rows.filter({ hasText: "Lana Lancaster" })).toContainText("Rewire the workshop");
  // She is a few streets from the two electricians, so from this far out all three share a pin. Pressing it goes in
  // until they stand apart: the two who share a postcode still together, and her on her own.
  await expect(page.getByTestId("people-stack")).toHaveAttribute("data-count", "3");
  await page.getByTestId("people-stack").click();
  await expect(page.locator('[data-testid="person-pin"][data-person^="c:"]')).toHaveCount(1);
  await expect(page.getByTestId("people-stack")).toHaveAttribute("data-count", "2");

  // A pin says who it is, and offers to show the app as them.
  await page.locator('[data-testid="person-pin"][data-person^="c:"]').click();
  await expect(page.getByTestId("person-card")).toContainText("Lana Lancaster");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("person-card")).toHaveCount(0);
  await expect(finder).toBeVisible();

  // Choosing somebody from the list shows the app as them, and puts the finder away.
  await rows.filter({ hasText: "Lancaster Sparks" }).click();
  await expect(finder).toHaveCount(0);
  await expect(page.getByTestId("preview-who")).toContainText("Lancaster Sparks");
  await expect(page.getByTestId("preview-banner")).toContainText("This is exactly what Lara sees");
  await expect(page.getByTestId("job-row").filter({ hasText: "Rewire the workshop" })).toBeVisible();
  // Opening it again starts from everybody, with whoever is being looked at marked.
  await page.getByTestId("preview-who").click();
  await expect(rows).toHaveCount(everybody);
  await expect(finder.locator(`[data-testid="finder-row"][data-person="t:${sparks.id}"]`)).toHaveAttribute("aria-current", "true");
  // Escape clears what was typed first, and shuts the finder on the next press.
  await search.fill("morecambe");
  await expect(rows).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(finder).toHaveCount(0);

  // The customer box opens the same thing, looking among customers.
  await page.getByTestId("mode-customer").click();
  await page.getByTestId("preview-who").click();
  await expect(finder.getByTestId("finder-kind-customer")).toHaveAttribute("aria-checked", "true");
  await expect(finder.getByTestId("finder-kind-tradesman")).toHaveAttribute("aria-checked", "false");
  await search.fill("lancaster plumber");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Lance Leak");
  await search.press("Enter");
  await expect(finder).toHaveCount(0);
  await expect(page.getByTestId("preview-who")).toContainText("Lance Leak");
  await expect(page.getByTestId("preview-banner")).toContainText("This is exactly what Lance sees");
});

test("on a phone: four settings fit, the finder pulls up over the map, and an ID can be checked", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Fay Phone", "Phone Check Flooring", { trades: ["flooring"], basePostcode: "LA1 1AA", phone: "07700 900346" });
  await sendPicture(admin, trade.urlKey, "document");
  await sendPicture(admin, trade.urlKey, "face");
  const { page, context } = await visitor(browser, { mobile: true });
  expect((await context.request.post("/api/admin/login", { data: { passcode: "2468101214" } })).status()).toBe(200);
  await page.goto("/admin");
  await mapReady(page);
  for (const id of ["mode-admin", "mode-tradesman", "mode-customer", "mode-id", "add-job", "admin-menu"]) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    expect(box!.x + box!.width, id).toBeLessThanOrEqual(390);
  }
  await expect(page.getByTestId("id-count")).toBeVisible();

  // The finder.
  await page.getByTestId("mode-tradesman").tap();
  await page.getByTestId("preview-who").tap();
  const finder = page.getByTestId("finder");
  await expect(finder).toBeInViewport();
  await expect(page.getByTestId("mobile-sheet")).toHaveAttribute("data-open", "true");
  await finder.getByTestId("finder-search").fill("phone check");
  await expect(finder.getByTestId("finder-row")).toHaveCount(1);
  // Towns are folded away on a phone until asked for.
  await expect(finder.getByTestId("finder-towns")).toHaveAttribute("data-open", "false");
  await finder.getByTestId("finder-row").tap();
  await expect(page.getByTestId("preview-who")).toContainText("Phone Check Flooring");
  await expect(page.getByTestId("mobile-sheet")).toHaveAttribute("data-open", "false");

  // The ID list, and the two pictures filling the screen.
  await page.getByTestId("mode-id").tap();
  await page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).tap();
  const theirs = page.locator(`[data-testid="id-row"][data-tradesman="${trade.id}"] + span`).getByTestId("id-check");
  await theirs.scrollIntoViewIfNeeded();
  await theirs.tap();
  const review = page.getByTestId("id-review");
  await expect(review.getByTestId("review-document")).toHaveAttribute("data-there", "true");
  expect((await review.boundingBox())!.width).toBe(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const id of ["document", "face", "name"]) await review.getByTestId(`review-check-${id}`).click();
  await review.getByTestId("review-verify").tap();
  await expect(review).toBeHidden();
  expect((await admin.get(`/api/admin/id-checks/${trade.id}/document`)).status()).toBe(404);
  await context.close();
});

test("where nothing can be searched, a tradesman types the name of their page, and the admin finds it and adds the figures", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Nina Name", "Name Only Joinery", { trades: ["joinery"], phone: "07700 900347" });
  const job = await createJob(admin, "Hang two doors");
  await addPrice(admin, job.id, trade.id, 18000);
  const tracking = ((await (await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} })).json()) as { token: string }).token;
  // Facebook isn't connected in these tests, so its box takes whatever is typed. This is the tradesman's own request, made for them.
  const find = (await (await admin.get(`/api/t/${trade.urlKey}/profile/find?kind=facebook&q=${encodeURIComponent("Name Only Joinery Preston")}`)).json()) as { results: { name: string; url: string; typed: boolean }[]; searched: boolean };
  expect(find).toMatchObject({ searched: false, results: [{ name: "Name Only Joinery Preston", url: "", typed: true }] });

  await page.getByTestId("open-links").click();
  await page.getByTestId("tab-tradesmen").click();
  await page.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`).getByTestId("profile-details").click();
  const facebook = page.getByTestId("profile-dialog").getByTestId("finder-facebook");
  await expect(facebook.getByTestId("finder-input")).toHaveAttribute("placeholder", "Your page's name, or its link");
  await facebook.getByTestId("finder-input").fill("Name Only Joinery Preston");
  await facebook.getByTestId("finder-find").click();
  await expect(facebook.getByTestId("finder-result")).toHaveCount(1);
  await expect(facebook.getByTestId("finder-result")).toContainText("Name Only Joinery Preston");
  await facebook.getByTestId("finder-result").click();
  await expect(facebook.getByTestId("link-name")).toHaveText("Name Only Joinery Preston");
  // The admin gets a button that opens Facebook's own search with the name already in it.
  const lookUp = facebook.getByTestId("link-search");
  await expect(lookUp).toHaveAttribute("href", "https://www.facebook.com/search/pages/?q=Name%20Only%20Joinery%20Preston");
  await expect(lookUp).toHaveAttribute("target", "_blank");
  // A customer sees nothing of it until the figures are in.
  const hidden = (await (await page.context().request.get(`/api/c/${tracking}`)).json()) as { job: { options: { trust: { facebook: unknown } }[] } };
  expect(hidden.job.options[0].trust.facebook).toBeNull();
  await facebook.getByTestId("link-figures-edit").click();
  await facebook.getByTestId("figures-rating").fill("4.9");
  await facebook.getByTestId("figures-reviews").fill("21");
  await facebook.getByTestId("figures-save").click();
  await expect(facebook).toHaveAttribute("data-checked", "true");
  const shown = (await (await page.context().request.get(`/api/c/${tracking}`)).json()) as { job: { options: { trust: { facebook: { rating: number; reviews: number } } }[] } };
  expect(shown.job.options[0].trust.facebook).toEqual({ rating: 4.9, reviews: 21 });
});

test("the admin says yes or no to each check wherever a tradesman is open, and they are told what to do again", async ({ admin, adminPage: page, browser }) => {
  const trade = await createTradesman(admin, "Tess Ticked", "Ticked Trades Ltd", { phone: "07700 900336" });
  const put = await admin.put(`/api/t/${trade.urlKey}/profile/photo`, { data: readFileSync(PHOTO), headers: { "content-type": "image/jpeg" } });
  expect(put.ok()).toBe(true);
  const job = await createJob(admin, "Checks: a job with a price");
  await addPrice(admin, job.id, trade.id, 10000);

  // On their card, under Tradesmen.
  await page.getByTestId("open-links").click();
  await page.getByTestId("tab-tradesmen").click();
  const theirs = page.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  await theirs.getByTestId("checks-toggle").click();
  const photo = theirs.getByTestId("check-photo");
  await expect(photo).toHaveAttribute("data-state", "yes", { timeout: 20_000 });
  await expect(photo.getByTestId("check-yes")).toHaveAttribute("aria-pressed", "true");
  await expect(theirs.getByTestId("check-google").getByTestId("check-yes")).toBeDisabled();
  await photo.getByTestId("check-no").click();
  await expect(photo).toHaveAttribute("data-state", "no");
  await expect(photo.getByTestId("check-yes")).toHaveAttribute("aria-pressed", "false");
  await theirs.getByTestId("check-id").getByTestId("check-yes").click();
  await expect(theirs.getByTestId("check-id")).toHaveAttribute("data-state", "yes");

  // The same answers in their profile, with what they were told.
  await theirs.getByTestId("profile-details").click();
  const profile = page.getByTestId("profile-dialog");
  await expect(profile.getByTestId("check-photo")).toHaveAttribute("data-state", "no");
  await expect(profile.getByTestId("do-again")).toContainText("Please add a different photo");
  await page.keyboard.press("Escape");
  await expect(profile).toBeHidden();

  // They are told as soon as they are in, even with only a PIN: that there is something, and not what.
  const { page: t, context } = await visitor(browser, { mobile: true });
  await openPinGate(t, trade.urlKey);
  await enterPin(t, trade.pin);
  await mapReady(t);
  await expect(t.getByTestId("redo-banner")).toContainText("1 thing to redo");
  await expect(t.getByTestId("redo-count")).toHaveText("1");

  // Pressing the filled cross goes back to undecided, and theirs goes away.
  await photo.getByTestId("check-no").click();
  await expect(photo).toHaveAttribute("data-state", "waiting");
  await expect(t.getByTestId("redo-banner")).toHaveCount(0, { timeout: 20_000 });
  await context.close();

  // From their name on a price, in a job's window, over the board.
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("view-board").click();
  await page.locator(`[data-testid="board-card"][data-job="${job.id}"]`).click();
  await page.getByTestId("quote-profile").click();
  await expect(profile.getByTestId("check-photo")).toHaveAttribute("data-state", "waiting");
  await profile.getByTestId("check-photo").getByTestId("check-yes").click();
  await expect(profile.getByTestId("check-photo")).toHaveAttribute("data-state", "yes");
  await expect(profile.getByTestId("profile-photo")).toHaveAttribute("data-checked", "true");
});

test("with ID pictures waiting, yes and no both open them first, and the rest can be checked from there", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Wes Waiting", "Waiting Works Ltd", { phone: "07700 900337" });
  await sendPicture(admin, trade.urlKey, "document");
  await sendPicture(admin, trade.urlKey, "face");
  // Nor can it be decided behind the pictures' back.
  expect((await admin.post(`/api/admin/tradesmen/${trade.id}/profile`, { data: { action: "decide", what: "id", decision: "yes", seen: 0 } })).status()).toBe(409);
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("open-links").click();
  await page.getByTestId("tab-tradesmen").click();
  const theirs = page.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  // Something is waiting, so their checks are already open.
  await expect(theirs.getByTestId("check-id")).toHaveAttribute("data-state", "waiting");
  await theirs.getByTestId("check-id").getByTestId("check-yes").click();
  const review = page.getByTestId("id-review");
  await expect(review).toHaveAttribute("data-stage", "ready");
  await expect(review.getByTestId("review-verify")).toBeDisabled();
  await expect(review.getByTestId("check-google")).toBeVisible();
  await expect(review.getByTestId("check-id")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await theirs.getByTestId("check-id").getByTestId("check-no").click();
  await expect(review).toHaveAttribute("data-stage", "ready");
  await expect(review.getByTestId("review-send-back-open")).toHaveCount(0);
});

test("the admin adds a page and its figures from the checks, and a customer sees Yell next to the price", async ({ admin, adminPage: page, browser }) => {
  const trade = await createTradesman(admin, "Yas Yellow", "Yellow Yard Ltd", { phone: "07700 900338" });
  const job = await createJob(admin, "Checks: figures from the job's window");
  await addPrice(admin, job.id, trade.id, 10000);
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("view-board").click();
  await page.locator(`[data-testid="board-card"][data-job="${job.id}"]`).click();
  await page.getByTestId("quote-profile").click();
  const checks = page.getByTestId("profile-dialog").getByTestId("trade-checks");
  const yell = checks.getByTestId("check-yell");
  // Nothing there yet: the pencil adds the page and the figures together.
  await yell.getByTestId("check-edit").click();
  await yell.getByTestId("figures-page").fill("https://www.yell.com/biz/yellow-yard-blackpool-123/");
  await yell.getByTestId("figures-save").click();
  await expect(yell.getByTestId("figures-form")).toContainText("Enter the stars, the number of reviews, or both.");
  await expect(yell).toHaveAttribute("data-state", "none");
  await yell.getByTestId("figures-rating").fill("4.7");
  await yell.getByTestId("figures-reviews").fill("12");
  await yell.getByTestId("figures-save").click();
  await expect(yell).toHaveAttribute("data-state", "yes");
  await expect(yell).toContainText("4.7 stars · 12 reviews");
  await expect(checks.getByTestId("check-google").getByTestId("check-edit")).toHaveCount(0);
  // A Facebook page known only by name can have just a count.
  const facebook = checks.getByTestId("check-facebook");
  await facebook.getByTestId("check-edit").click();
  await facebook.getByTestId("figures-page").fill("Yellow Yard");
  await facebook.getByTestId("figures-reviews").fill("9");
  await facebook.getByTestId("figures-save").click();
  await expect(facebook).toHaveAttribute("data-state", "yes");

  const { token } = (await (await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} })).json()) as { token: string };
  const { page: customer, context } = await visitor(browser, { mobile: true });
  await customer.goto(`/c/${token}`);
  const option = customer.getByTestId("tracker").getByTestId("price-option");
  await expect(option.getByTestId("trust-yell")).toContainText("4.7");
  await expect(option.getByTestId("trust-yell")).toContainText("(12)");
  await expect(option.getByTestId("trust-facebook")).toContainText("9 reviews");
  await expect(option.getByTestId("trust-google")).toHaveCount(0);
  await option.getByTestId("trust").scrollIntoViewIfNeeded();
  await context.close();
});
