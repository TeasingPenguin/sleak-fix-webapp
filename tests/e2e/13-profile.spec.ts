import { readFileSync } from "node:fs";
import path from "node:path";
import { request as playwrightRequest, type APIRequestContext, type Browser } from "@playwright/test";
import sharp from "sharp";
import { addPrice, boardCard, createJob, createTradeAccount, createTradesman, emailedCode, enterPin, expect, ghlAsked, mapReady, moveJob, openBoard, openPinGate, PASSWORD, SEED_MEDIA, STUB, test, textedCode, textsTo, tickTerms, typeCode, visitor, waitingSignup } from "./support/fixtures";

/** The biggest step between two pixels side by side: large in a sharp photo, small in one with no edges left to make anything out by. */
async function steepest(bytes: Buffer): Promise<number> {
  const { data, info } = await sharp(bytes).greyscale().resize(160, 160, { fit: "cover" }).raw().toBuffer({ resolveWithObject: true });
  let most = 0;
  for (let y = 0; y < info.height; y++) for (let x = 1; x < info.width; x++) most = Math.max(most, Math.abs(data[y * info.width + x] - data[y * info.width + x - 1]));
  return most;
}

// A tradesman's profile is what a customer weighs one price against another by: a photo, an
// "ID verified" tick, their Google and Facebook reviews, and how long their company has been
// going. These tests cover filling it in, the admin checking it, and what a customer is shown.
//
// Google and Companies House are searched here (against stand-ins). Facebook isn't connected, so
// it takes the other path: the tradesman pastes a link and the admin types the figures in.

const GOOGLE_LISTING = "ChIJe2eStubListingAAA001";
const OTHER_LISTING = "ChIJe2eStubListingBBB002";
const COMPANY = "09876543";

/** Whole years since the made-up company was incorporated, worked out the way a person would. */
function yearsSince(isoDay: string): number {
  const then = new Date(`${isoDay}T00:00:00Z`);
  const now = new Date();
  const before = now.getUTCMonth() < then.getUTCMonth() || (now.getUTCMonth() === then.getUTCMonth() && now.getUTCDate() < then.getUTCDate());
  return now.getUTCFullYear() - then.getUTCFullYear() - (before ? 1 : 0);
}
const YEARS = `${yearsSince("2016-03-14")} years`;

async function unlocked(browser: Browser, trade: { urlKey: string; pin: string }) {
  const v = await visitor(browser, { mobile: true });
  await openPinGate(v.page, trade.urlKey);
  await enterPin(v.page, trade.pin);
  await mapReady(v.page);
  return v;
}

/** A job with a link its customer can follow it on. */
async function trackedJob(admin: APIRequestContext, title: string) {
  const job = await createJob(admin, title);
  const res = await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} });
  expect(res.status(), await res.text()).toBe(200);
  return { job, token: ((await res.json()) as { token: string }).token };
}

const ok = async (response: Promise<import("@playwright/test").APIResponse>) => {
  const res = await response;
  expect(res.status(), await res.text()).toBe(200);
  return res;
};

test("a tradesman finds their own Google listing and company, pastes their Facebook page and adds a photo; none of it is shown until the admin has checked it", async ({ admin, adminPage, browser }) => {
  // A long one, and three times it waits for the admin's list of tradesmen to come round again (every fifteen seconds).
  test.setTimeout(150_000);
  const trade = await createTradesman(admin, "Polly Proof", "Proof Plumbing", { phone: "07700 900310" });
  const { page, context } = await unlocked(browser, trade);
  // A gentle nudge lists what would make customers trust them more; the cross puts it away on this device.
  const nudge = page.getByTestId("trust-nudge");
  await expect(nudge).toHaveAttribute("data-missing", "google facebook company id bio");
  await nudge.getByTestId("trust-nudge-close").click();
  await expect(nudge).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("trade-name")).toBeVisible();
  await expect(nudge).toHaveCount(0);

  // A PIN by itself doesn't open the profile: it sits behind their account, like their bank details.
  expect((await context.request.get(`/api/t/${trade.urlKey}/profile`)).status()).toBe(403);
  expect((await context.request.get(`/api/t/${trade.urlKey}/profile/find?kind=google&q=Proof`)).status()).toBe(403);
  expect((await context.request.post(`/api/t/${trade.urlKey}/profile/biometric`, { data: { action: "start" } })).status()).toBe(403);
  // Nor linking Stripe to be paid through it (payouts.ts).
  expect((await context.request.post(`/api/t/${trade.urlKey}/account/stripe`, { data: { action: "start" } })).status()).toBe(403);

  await createTradeAccount(page, admin, "polly@proof.example", "07700 900310");
  const drawer = page.getByTestId("account-drawer");
  await drawer.getByTestId("account-tab-profile").click();
  const panel = drawer.getByTestId("profile-panel");
  await expect(panel).toHaveAttribute("data-viewer", "tradesman");
  const shown = panel.getByTestId("profile-shown");
  await expect(shown).toContainText("Nothing yet");
  // The tick is hollow and grey, and it isn't theirs to give.
  await expect(panel.getByTestId("profile-id").getByTestId("id-badge")).toHaveText("ID not verified");
  await expect(panel.getByTestId("profile-id").getByTestId("id-badge")).toHaveAttribute("data-verified", "false");
  await expect(panel.getByTestId("id-toggle")).toHaveCount(0);

  // A photo. It is redrawn small and square before it leaves the phone. They can see it; a customer can't yet,
  // because a picture can carry a name or a number as easily as words can.
  await panel.getByTestId("photo-input").setInputFiles(path.join(SEED_MEDIA, "leak-tap.jpg"));
  await expect(panel.getByTestId("profile-photo").getByTestId("face")).toHaveAttribute("data-photo", "true");
  await expect(panel.getByTestId("profile-photo")).toHaveAttribute("data-checked", "false");
  await expect(panel.getByTestId("photo-status")).toContainText("Waiting for Sleak Property Services to have a look");
  await expect(shown.getByTestId("face")).toHaveAttribute("data-photo", "false");
  await expect(panel.getByTestId("photo-check")).toHaveCount(0);
  const profile = (await (await context.request.get(`/api/t/${trade.urlKey}/profile`)).json()) as { photoUrl: string };
  const photo = await context.request.get(profile.photoUrl);
  expect(photo.status()).toBe(200);
  expect(photo.headers()["content-type"]).toBe("image/jpeg");
  const bytes = await photo.body();
  expect(bytes.length).toBeLessThan(readFileSync(path.join(SEED_MEDIA, "leak-tap.jpg")).length);
  expect(bytes.includes("Exif")).toBe(false);

  // Google: type the name, press the magnifying glass, pick your own from what comes up.
  const google = panel.getByTestId("finder-google");
  await google.getByTestId("finder-input").fill("zzzz nobody");
  await google.getByTestId("finder-find").click();
  await expect(google.getByTestId("finder-results")).toContainText("Nothing came up for that");
  await google.getByTestId("finder-input").fill("Proof Plumbing");
  await google.getByTestId("finder-find").click();
  const found = google.getByTestId("finder-result");
  await expect(found).toHaveCount(2);
  await expect(found.nth(0)).toContainText("Proof Plumbing & Heating");
  await expect(found.nth(0)).toContainText("12 Stub Street, Manchester");
  await expect(found.nth(0)).toContainText("4.8 stars · 127 reviews");
  await expect(found.nth(1)).toContainText("Proof Plumbers of Preston");
  await found.nth(0).click();
  await expect(google).toHaveAttribute("data-linked", "true");
  await expect(google.getByTestId("link-name")).toHaveText("Proof Plumbing & Heating");
  await expect(google.getByTestId("link-figures")).toContainText("4.8 stars · 127 reviews");
  await expect(google).toHaveAttribute("data-checked", "false");
  await expect(google.getByTestId("link-status")).toContainText("Waiting for Sleak Property Services to check it's yours");

  // Companies House: the number by itself finds the one company.
  const company = panel.getByTestId("finder-company");
  await company.getByTestId("finder-input").fill("proof");
  await company.getByTestId("finder-find").click();
  await expect(company.getByTestId("finder-result")).toHaveCount(2);
  await expect(company.getByTestId("finder-result").nth(1)).toContainText("PROOF HEATING (OLD) LTD");
  await expect(company.getByTestId("finder-result").nth(1)).toContainText("dissolved");
  await company.getByTestId("finder-input").fill("9876543");
  await company.getByTestId("finder-find").click();
  await expect(company.getByTestId("finder-result")).toHaveCount(1);
  await company.getByTestId("finder-result").click();
  await expect(company.getByTestId("link-name")).toHaveText("PROOF PLUMBING LTD");
  await expect(company.getByTestId("link-figures")).toContainText(`Incorporated 14 Mar 2016 · ${YEARS}`);

  // Facebook can't be searched here, so the box takes the page's link instead. (Or just its name: that is further down.)
  const facebook = panel.getByTestId("finder-facebook");
  await expect(facebook.getByTestId("finder-input")).toHaveAttribute("placeholder", "Your page's name, or its link");
  // The wrong kind of link is turned away, rather than filed as the name of their business.
  await facebook.getByTestId("finder-input").fill("https://www.instagram.com/proofplumbing");
  await facebook.getByTestId("finder-find").click();
  await expect(facebook.getByTestId("finder-results")).toContainText("That isn't a Facebook link");
  await facebook.getByTestId("finder-input").fill("https://www.facebook.com/proofplumbing/");
  await facebook.getByTestId("finder-find").click();
  await expect(facebook.getByTestId("finder-result")).toHaveCount(1);
  await expect(facebook.getByTestId("finder-result")).toContainText("Use this");
  await facebook.getByTestId("finder-result").click();
  await expect(facebook.getByTestId("link-name")).toHaveText("proofplumbing");
  await expect(facebook.getByTestId("link-figures")).toContainText("Add your stars and reviews below.");
  // Their own figures can be typed in, and wait to be approved.
  await facebook.getByTestId("link-figures-edit").click();
  await facebook.getByTestId("figures-reviews").fill("31");
  await facebook.getByTestId("figures-save").click();
  await expect(facebook.getByTestId("link-figures")).toContainText("31 reviews");
  await expect(facebook).toHaveAttribute("data-checked", "false");
  // Google's come from Google, and can't be.
  await expect(google.getByTestId("link-figures-edit")).toHaveCount(0);
  const version = ((await (await context.request.get(`/api/t/${trade.urlKey}/profile`)).json()) as { links: { kind: string; updatedAt: number }[] }).links.find((l) => l.kind === "google")?.updatedAt;
  expect((await context.request.patch(`/api/t/${trade.urlKey}/profile/links/google`, { data: { rating: 5, reviewCount: 999, seen: version } })).status()).toBe(400);

  // Three links added, and a customer would still be shown none of them.
  for (const chip of ["trust-google", "trust-facebook", "trust-company"]) await expect(shown.getByTestId(chip)).toHaveCount(0);

  // They can't vouch for themselves, pass their own photo, give themselves the tick, or send figures along with a pick.
  expect((await context.request.post(`/api/admin/tradesmen/${trade.id}/profile`, { data: { action: "check", kind: "google", checked: true } })).status()).toBe(401);
  expect((await context.request.post(`/api/admin/tradesmen/${trade.id}/profile`, { data: { action: "photo", checked: true } })).status()).toBe(401);
  expect((await context.request.post(`/api/admin/tradesmen/${trade.id}/profile`, { data: { action: "id", verified: true } })).status()).toBe(401);
  await ok(context.request.put(`/api/t/${trade.urlKey}/profile/links/google`, { data: { pick: OTHER_LISTING, name: "Best Plumber In Britain", rating: 5, reviewCount: 9999, checked: true } }));
  const cheated = (await (await context.request.get(`/api/t/${trade.urlKey}/profile`)).json()) as { links: { kind: string; name: string; rating: number; reviewCount: number; checked: boolean }[] };
  expect(cheated.links.find((l) => l.kind === "google")).toMatchObject({ name: "Proof Plumbers of Preston", rating: 3.9, reviewCount: 12, checked: false });
  // Nor can they point at something that isn't there.
  expect((await context.request.put(`/api/t/${trade.urlKey}/profile/links/google`, { data: { pick: "ChIJmadeUpListing0000000" } })).status()).toBe(404);
  await ok(context.request.put(`/api/t/${trade.urlKey}/profile/links/google`, { data: { pick: GOOGLE_LISTING } }));

  // The admin is told there is something to look at.
  const a = adminPage;
  const activity = (await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[] };
  expect(activity.events.map((e) => e.summary)).toContain("Proof Plumbing added their Google page. Check it's really theirs under Tradesmen");
  expect(activity.events.map((e) => e.summary)).toContain("Proof Plumbing added a photo. Have a look at it under Tradesmen before customers see it");
  await a.getByTestId("open-links").click();
  await a.getByTestId("tab-tradesmen").click();
  const card = a.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  await expect(card.getByTestId("links-to-check")).toHaveText("Photo, Google, Facebook and Company to check", { timeout: 20_000 });
  await expect(card.getByTestId("id-status")).toHaveAttribute("data-value", "no");
  await expect(card.getByTestId("face").first()).toHaveAttribute("data-photo", "true");

  // Their profile, as the admin works on it.
  await card.getByTestId("profile-details").click();
  const p = a.getByTestId("profile-dialog").getByTestId("profile-panel");
  await expect(p).toHaveAttribute("data-viewer", "admin");
  // The photo first: the admin can see it, and passes it.
  await expect(p.getByTestId("photo-status")).toContainText("Customers won't see it until you've looked");
  await expect(p.getByTestId("profile-shown").getByTestId("face")).toHaveAttribute("data-photo", "false");
  await p.getByTestId("photo-check").click();
  await expect(p.getByTestId("profile-photo")).toHaveAttribute("data-checked", "true");
  await expect(p.getByTestId("profile-shown").getByTestId("face")).toHaveAttribute("data-photo", "true");
  await p.getByTestId("finder-google").getByTestId("link-check").click();
  await expect(p.getByTestId("finder-google")).toHaveAttribute("data-checked", "true");
  await expect(p.getByTestId("finder-google").getByTestId("link-status")).toContainText("Checked. Customers can see it.");
  await p.getByTestId("finder-company").getByTestId("link-check").click();
  await expect(p.getByTestId("finder-company")).toHaveAttribute("data-checked", "true");

  // The figures they typed for their Facebook page are there to approve, or to put right.
  const fb = p.getByTestId("finder-facebook");
  await expect(fb.getByTestId("link-check")).toHaveCount(1);
  await fb.getByTestId("link-figures-edit").click();
  // Saved with nothing in it, nothing is approved.
  await fb.getByTestId("figures-reviews").fill("");
  await fb.getByTestId("figures-save").click();
  await expect(fb.getByTestId("figures-form")).toContainText("Enter the stars, the number of reviews, or both.");
  await expect(fb).toHaveAttribute("data-checked", "false");
  await fb.getByTestId("figures-rating").fill("7");
  await fb.getByTestId("figures-reviews").fill("38");
  await fb.getByTestId("figures-save").click();
  await expect(fb.getByTestId("figures-form")).toContainText("Stars go from 0 to 5");
  await fb.getByTestId("figures-rating").fill("4.6");
  await fb.getByTestId("figures-save").click();
  await expect(fb).toHaveAttribute("data-checked", "true");
  await expect(fb.getByTestId("link-figures")).toContainText("4.6 stars · 38 reviews");

  // The tick: hollow and grey until the admin has seen their ID, blue once they have.
  await expect(p.getByTestId("profile-id")).toContainText("tick this yourself once you've seen their passport or driving licence");
  await p.getByTestId("id-toggle").click();
  await expect(p.getByTestId("profile-id").getByTestId("id-badge")).toHaveText("ID verified");
  await expect(p.getByTestId("profile-id").getByTestId("id-badge")).toHaveAttribute("data-verified", "true");

  // And this is now what a customer gets next to their price.
  const adminShown = p.getByTestId("profile-shown");
  await expect(adminShown.getByTestId("id-badge")).toHaveText("ID verified");
  await expect(adminShown.getByTestId("trust-google")).toContainText("4.8");
  await expect(adminShown.getByTestId("trust-google")).toContainText("(127)");
  await expect(adminShown.getByTestId("trust-facebook")).toContainText("4.6");
  await expect(adminShown.getByTestId("trust-facebook")).toContainText("(38)");
  await expect(adminShown.getByTestId("trust-company")).toContainText(`Ltd · ${YEARS}`);
  await a.keyboard.press("Escape");
  await expect(card.getByTestId("id-status")).toHaveAttribute("data-value", "yes");
  await expect(card.getByTestId("links-status")).toHaveAttribute("data-value", "3");
  await expect(card.getByTestId("links-to-check")).toHaveCount(0);

  // The tradesman sees it has all been checked...
  await drawer.getByTestId("account-tab-invoices").click();
  await drawer.getByTestId("account-tab-profile").click();
  await expect(panel.getByTestId("profile-id").getByTestId("id-badge")).toHaveText("ID verified", { timeout: 20_000 });
  await expect(google).toHaveAttribute("data-checked", "true");
  await expect(shown.getByTestId("trust-google")).toContainText("4.8");
  await expect(shown.getByTestId("face")).toHaveAttribute("data-photo", "true");
  // Their own preview is what a customer gets while choosing: the blurred copy and one letter, and it says so.
  await expect(shown.getByTestId("face")).toHaveAttribute("data-soft", "true");
  await expect(shown.getByTestId("hidden-name").locator('[aria-hidden="true"]').first()).toHaveText("P");
  await expect(shown).toContainText("your photo is blurred and only the first letter of your name shows");
  const preview = await context.request.get(await shown.getByTestId("face").locator("img").evaluate((img: HTMLImageElement) => img.getAttribute("src") as string));
  expect(preview.status()).toBe(200);
  expect(await sharp(await preview.body()).metadata()).toMatchObject({ width: 160, height: 160 });
  await expect(panel.getByTestId("photo-status")).toContainText("Checked. Customers see it blurred, and clearly once they accept your price.");
  // ...and pointing at a different listing puts it straight back to waiting, which is the point.
  await google.getByTestId("link-change").click();
  await google.getByTestId("finder-input").fill("Proof Preston");
  await google.getByTestId("finder-find").click();
  await google.getByTestId("finder-result").filter({ hasText: "Preston" }).click();
  await expect(google.getByTestId("link-name")).toHaveText("Proof Plumbers of Preston");
  await expect(google).toHaveAttribute("data-checked", "false");
  await expect(shown.getByTestId("trust-google")).toHaveCount(0);
  await expect(card.getByTestId("links-to-check")).toHaveText("Google to check", { timeout: 20_000 });
  // So does a different photo.
  await panel.getByTestId("photo-input").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(panel.getByTestId("profile-photo")).toHaveAttribute("data-checked", "false");
  await expect(shown.getByTestId("face")).toHaveAttribute("data-photo", "false");
  await expect(card.getByTestId("links-to-check")).toHaveText("Photo and Google to check", { timeout: 20_000 });

  // The purple tick: a biometric check on Stripe's page (here its stand-in). Coming back says nothing by itself;
  // the app asks Stripe, and only a pass gives the tick.
  const bio = panel.getByTestId("profile-bio");
  await expect(bio.getByTestId("bio-badge")).toHaveText("Biometric ID not verified");
  await expect(card.getByTestId("bio-status")).toHaveAttribute("data-value", "no");
  await bio.getByTestId("bio-start").click();
  await page.getByTestId("stub-verify-fail").click();
  await expect(page).toHaveURL(new RegExp(`/t/${trade.urlKey}$`));
  await expect(bio).toHaveAttribute("data-state", "failed");
  await expect(bio).toContainText("selfie didn't match");
  await expect(shown.getByTestId("bio-badge")).toHaveCount(0);
  // Pretending to be back from a pass changes nothing either.
  await page.goto(`/t/${trade.urlKey}?bio=1`);
  await expect(bio).toHaveAttribute("data-state", "failed");
  await bio.getByTestId("bio-start").click();
  await page.getByTestId("stub-verify-pass").click();
  await expect(bio).toHaveAttribute("data-state", "verified");
  await expect(bio.getByTestId("bio-badge")).toHaveText("Biometric ID verified");
  await expect(shown.getByTestId("bio-badge")).toHaveText("Biometric ID verified");
  expect((await context.request.post(`/api/t/${trade.urlKey}/profile/biometric`, { data: { action: "start" } })).status()).toBe(409);
  // The admin sees it on the card, and can take it away but never give it.
  await expect(card.getByTestId("bio-status")).toHaveAttribute("data-value", "yes", { timeout: 20_000 });
  expect((await admin.post(`/api/t/${trade.urlKey}/profile/biometric`, { data: { action: "start" } })).status()).toBe(403);

  // Getting paid through Stripe (payouts.ts): they link their own account on Stripe's page (its stand-in), and only
  // Stripe's answer says it's done. The admin can't do it for them: Stripe asks for their own bank details and ID.
  await drawer.getByTestId("account-tab-bank").click();
  await expect(drawer.getByTestId("stripe-link")).toHaveAttribute("data-state", "none");
  expect((await admin.post(`/api/t/${trade.urlKey}/account/stripe`, { data: { action: "start" } })).status()).toBe(403);
  await drawer.getByTestId("stripe-link-start").click();
  await page.getByTestId("stub-connect-finish").click();
  await expect(page).toHaveURL(new RegExp(`/t/${trade.urlKey}$`));
  await expect(page.getByTestId("account-drawer").getByTestId("stripe-link")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  type Outbox = { accounts: { id: string; metadata: { tradesman: string }; sent: Record<string, string> }[]; transfers: { amount: number; destination: string; transfer_group: string }[] };
  const outbox = async () => (await (await fetch(`${STUB}/stripe-outbox`)).json()) as Outbox;
  const account = (await outbox()).accounts.find((acct) => acct.metadata.tradesman === trade.id);
  // Stripe is told our id for them, and nothing about who they are.
  expect(account?.sent).toEqual({ type: "express", country: "GB", "capabilities[transfers][requested]": "true", "metadata[tradesman]": trade.id });

  // A finished job of theirs: nothing is paid by itself until their photos are in and the customer's money has cleared,
  // and the admin can pay them by Stripe there and then.
  const paidJob = await createJob(admin, "Profile: paid through Stripe");
  const quoteId = await addPrice(admin, paidJob.id, trade.id, 12000);
  await moveJob(admin, paidJob.id, "awarded", { quoteId });
  await moveJob(admin, paidJob.id, "completed");
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; payout: { state: string; linked: string; reason: string | null } | null }[] };
  expect(feed.jobs.find((j) => j.id === paidJob.id)?.payout).toMatchObject({ state: "waiting", linked: "ready", reason: "Waiting for their before and after photos." });
  await a.reload();
  await openBoard(a);
  await boardCard(a, paidJob.id).click();
  const payout = a.getByTestId("job-detail").getByTestId("payout");
  await expect(payout).toHaveAttribute("data-state", "waiting");
  await payout.getByTestId("payout-now").click();
  await a.getByTestId("payout-without-photos").check();
  await a.getByRole("button", { name: "Pay now" }).click();
  await expect(payout).toHaveAttribute("data-state", "sent", { timeout: 15_000 });
  await expect(payout.getByTestId("payout-line")).toContainText("Sent by Stripe: £120");
  await expect(a.getByTestId("job-detail").getByTestId("invoice")).toHaveAttribute("data-status", "paid");
  expect((await outbox()).transfers.filter((t) => t.transfer_group === paidJob.ref)).toEqual([expect.objectContaining({ amount: 12000, destination: account?.id })]);
  await context.close();
});

test("a customer sees a blurred face, one letter of the name, the tick and three figures next to each price, and who it is only once they have accepted", async ({ admin, browser, request }) => {
  const proven = await createTradesman(admin, "Vera Vouched", "Vouched Plumbing Ltd");
  const newcomer = await createTradesman(admin, "Ned Newcomer", "Newcomer Plumbing");
  const face = readFileSync(path.join(SEED_MEDIA, "leak-tap.jpg"));
  // The admin fills Vera's profile in for her, photo and all. What the admin adds is taken as checked.
  for (const trade of [proven, newcomer]) await ok(admin.put(`/api/t/${trade.urlKey}/profile/photo`, { data: face, headers: { "content-type": "image/jpeg" } }));
  await ok(admin.put(`/api/t/${proven.urlKey}/profile/links/google`, { data: { pick: GOOGLE_LISTING } }));
  await ok(admin.put(`/api/t/${proven.urlKey}/profile/links/company`, { data: { pick: COMPANY } }));
  await ok(admin.put(`/api/t/${proven.urlKey}/profile/links/facebook`, { data: { pick: "https://www.facebook.com/vouchedplumbing" } }));
  await ok(admin.post(`/api/admin/tradesmen/${proven.id}/profile`, { data: { action: "figures", kind: "facebook", rating: 4.6, reviewCount: 38 } }));
  await ok(admin.post(`/api/admin/tradesmen/${proven.id}/profile`, { data: { action: "id", verified: true } }));

  const { job, token } = await trackedJob(admin, "Profile: shower won't drain");
  await addPrice(admin, job.id, proven.id, 20000);
  await addPrice(admin, job.id, newcomer.id, 15000);

  const { page, context } = await visitor(browser);
  await page.goto(`/c/${token}`);
  await mapReady(page);
  const tracker = page.getByTestId("tracker");
  const options = tracker.getByTestId("price-option");
  await expect(options).toHaveCount(2);

  // Price 1 is dearer, and comes with a face, the blue tick, reviews in two places and ten years as a company.
  const first = options.nth(0);
  await expect(first.getByTestId("option-price")).toHaveText("£280");
  await expect(first.getByTestId("id-badge")).toHaveText("ID verified");
  await expect(first.getByTestId("id-badge")).toHaveAttribute("data-verified", "true");
  await expect(first.getByTestId("trust-google")).toContainText("4.8");
  await expect(first.getByTestId("trust-google")).toContainText("(127)");
  await expect(first.getByTestId("trust-facebook")).toContainText("4.6");
  await expect(first.getByTestId("trust-facebook")).toContainText("(38)");
  await expect(first.getByTestId("trust-company")).toContainText(`Ltd · ${YEARS}`);
  await expect(first.getByTestId("face")).toHaveAttribute("data-photo", "true");
  await expect.poll(() => first.getByTestId("face").locator("img").evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
  // The face is the blurred copy, as small as it was made, and of the name there is a letter and a smudge.
  await expect(first.getByTestId("face")).toHaveAttribute("data-soft", "true");
  expect(await first.getByTestId("face").locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(160);
  await expect(first.getByTestId("hidden-name")).toHaveText(/It starts with V/);
  await expect(first.getByTestId("hidden-name").locator('[aria-hidden="true"]').first()).toHaveText("V");

  // Price 2 is cheaper, with a face and nothing else to go on.
  const second = options.nth(1);
  await expect(second.getByTestId("option-price")).toHaveText("£210");
  await expect(second.getByTestId("id-badge")).toHaveText("ID not verified");
  await expect(second.getByTestId("id-badge")).toHaveAttribute("data-verified", "false");
  for (const chip of ["trust-google", "trust-facebook", "trust-company"]) await expect(second.getByTestId(chip)).toHaveCount(0);
  await expect(second.getByTestId("face")).toHaveAttribute("data-soft", "true");
  await expect(second.getByTestId("hidden-name").locator('[aria-hidden="true"]').first()).toHaveText("N");

  // Nothing on the page or in what the page was sent says whose price is whose.
  const feedText = await (await context.request.get(`/api/c/${token}/feed`)).text();
  const bodyText = await page.locator("body").innerText();
  for (const hidden of ["Vouched", "Vera", "Newcomer", "Ned", "Proof Plumbing", "PROOF PLUMBING", COMPANY, "vouchedplumbing", "facebook.com", "maps.google", GOOGLE_LISTING, proven.id, proven.urlKey, newcomer.id, "Stub Street"]) {
    expect(feedText, hidden).not.toContain(hidden);
    expect(bodyText, hidden).not.toContain(hidden);
  }

  // A photo is served from the price's own address, to this customer and nobody else.
  const feed = JSON.parse(feedText) as { jobs: { options: { id: string; trust: { photoUrl: string; photoSoft: boolean; initial: string } }[] }[] };
  const [one, two] = feed.jobs[0].options;
  expect(one.trust).toMatchObject({ photoSoft: true, initial: "V" });
  expect(two.trust).toMatchObject({ photoSoft: true, initial: "N" });
  expect(one.trust.photoUrl).toMatch(new RegExp(`^/api/c/${token}/prices/${one.id}/photo\\?v=\\d+&soft=1$`));
  const softAnswer = await context.request.get(one.trust.photoUrl);
  expect(softAnswer.status()).toBe(200);
  expect(softAnswer.headers()["content-type"]).toBe("image/jpeg");
  // What they are sent is the blurred copy itself: small, square, and with no edges left in it. The clear
  // photo never goes to their phone to be blurred there.
  const soft = await softAnswer.body();
  const clear = await (await admin.get(`/api/admin/tradesmen/${proven.id}/photo`)).body();
  expect(await sharp(soft).metadata()).toMatchObject({ format: "jpeg", width: 160, height: 160 });
  expect(soft.equals(clear)).toBe(false);
  expect(await steepest(clear)).toBeGreaterThan(60);
  expect(await steepest(soft)).toBeLessThan(20);
  // Leaving the mark off the address, or changing it, doesn't get them the clear one while they are choosing.
  const unmarked = one.trust.photoUrl.replace("&soft=1", "");
  for (const address of [unmarked, `${unmarked}&soft=0`, `${unmarked}&soft=true`, `/api/c/${token}/prices/${one.id}/photo`]) expect((await context.request.get(address)).status(), address).toBe(404);
  const other = await trackedJob(admin, "Profile: somebody else's job");
  expect((await request.get(`/api/c/${other.token}/prices/${one.id}/photo`)).status()).toBe(404);
  expect((await request.get(`/api/c/not-a-real-link/prices/${one.id}/photo`)).status()).toBe(404);
  expect((await request.get(`/api/admin/tradesmen/${proven.id}/photo`)).status()).toBe(401);
  expect((await request.get(`/api/t/${proven.urlKey}/profile/photo`)).status()).toBe(401);

  // They go for the dearer one. Now it's theirs, they are told who it is.
  await first.getByTestId("accept-option").click();
  await tickTerms(page.getByTestId("accept-dialog"));
  await page.getByRole("button", { name: "Book with obligation to pay £280" }).click();
  const agreed = tracker.getByTestId("price-agreed");
  await expect(agreed).toContainText("You accepted £280");
  const matched = agreed.getByTestId("matched-trust");
  await expect(matched).toContainText("Vouched Plumbing Ltd");
  // The face is clear now, and the name is written out.
  await expect(matched.getByTestId("face")).toHaveAttribute("data-soft", "false");
  await expect(matched.getByTestId("hidden-name")).toHaveCount(0);
  const theirs = ((await (await context.request.get(`/api/c/${token}/feed`)).json()) as { jobs: { awardedTo: string; awardedTrust: { photoUrl: string; photoSoft: boolean } }[] }).jobs[0];
  expect(theirs).toMatchObject({ awardedTo: "Vouched Plumbing Ltd", awardedTrust: { photoSoft: false } });
  expect(theirs.awardedTrust.photoUrl).toMatch(new RegExp(`^/api/c/${token}/prices/${one.id}/photo\\?v=\\d+$`));
  const clearAnswer = await context.request.get(theirs.awardedTrust.photoUrl);
  expect(clearAnswer.status()).toBe(200);
  expect((await clearAnswer.body()).equals(clear)).toBe(true);
  await expect(matched.getByTestId("id-badge")).toHaveText("ID verified");
  await expect(matched.getByTestId("trust-google")).toContainText("4.8");
  await expect(matched.getByTestId("trust-company")).toContainText(`Ltd · ${YEARS}`);

  // The one they turned down is no longer theirs to look at.
  expect((await context.request.get(one.trust.photoUrl)).status()).toBe(200);
  expect((await context.request.get(two.trust.photoUrl)).status()).toBe(404);
  await context.close();
});

test("with no texting service to send it, the admin is handed each code to pass on to the address it belongs to", async ({ admin, adminPage, browser }) => {
  // The stand-in texting service refuses this number, the way a real one sometimes will.
  // (Other tests may have left somebody waiting, so the admin's count is compared before and after.)
  const waitingNow = async () => ((await (await admin.get("/api/admin/activity")).json()) as { codesToPassOn: number }).codesToPassOn;
  const before = await waitingNow();
  const trade = await createTradesman(admin, "Cody Codes", "Codes Carpentry", { phone: "07700 900999" });
  const { page, context } = await unlocked(browser, trade);
  await page.getByTestId("trade-account").click();
  const drawer = page.getByTestId("account-drawer");
  await drawer.getByLabel("Email").fill("cody@codes.example");
  // His text is for the mobile on file. (GoHighLevel is tried after the texting service, and doesn't have him either.)
  await expect(drawer.getByTestId("signup-mobile-on-file")).toHaveAttribute("data-ends", "999");
  await drawer.getByLabel("Choose a password").fill(PASSWORD);
  await drawer.getByTestId("signup-submit").click();
  const step = drawer.getByTestId("verify-step");
  await expect(step.getByTestId("code-email")).toContainText("will email this one to c•••@codes.example themselves");
  await expect(step.getByTestId("code-sms")).toContainText("will text this one to 07••• •••999 themselves");
  // Another can't be asked for straight away.
  await expect(step.getByTestId("code-sms")).toContainText(/New code in \d+s/);
  // A person has to send these, so they are given a day, and nobody is asked to sit and wait.
  await expect(step.getByTestId("verify-come-back")).toContainText("You don't have to wait here");
  await expect(step).toContainText(/Codes work until \d+ \w+, \d\d:\d\d\./);

  // They close the page and come back later. The boxes are still there, on this device and no other.
  await page.reload();
  await mapReady(page);
  await page.getByTestId("trade-account").click();
  await expect(step).toBeVisible();
  await expect(step.getByTestId("code-sms")).toContainText("will text this one to 07••• •••999 themselves");
  const elsewhere = await unlocked(browser, trade);
  await elsewhere.page.getByTestId("trade-account").click();
  await expect(elsewhere.page.getByTestId("signup-form")).toBeVisible();
  await expect(elsewhere.page.getByTestId("verify-step")).toHaveCount(0);
  await elsewhere.context.close();

  // The admin is told, wherever they are in the app, and finds both codes under Accounts.
  const a = adminPage;
  const activity = (await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[]; codesToPassOn: number };
  expect(activity.events.map((e) => e.summary)).toContain("Codes Carpentry is making an account and needs their email and text code from you. It's under Accounts");
  expect(activity.codesToPassOn).toBe(before + 1);
  await expect(a.getByTestId("codes-waiting")).toContainText(String(before + 1), { timeout: 20_000 });
  await a.getByTestId("codes-waiting").click();
  const waiting = a.locator('[data-testid="signup-card"][data-email="cody@codes.example"]');
  await expect(waiting).toContainText("Codes Carpentry");
  // The mobile is the one on file for him, so there is nothing to warn about.
  await expect(waiting.getByTestId("signup-phone-differs")).toHaveCount(0);
  await expect(waiting.getByTestId("signup-email")).toHaveAttribute("data-state", "pass-on");
  await expect(waiting.getByTestId("signup-sms")).toHaveAttribute("data-state", "pass-on");
  const emailCode = await waiting.getByTestId("signup-email-code").innerText();
  const smsCode = await waiting.getByTestId("signup-sms-code").innerText();
  expect(emailCode).toMatch(/^\d{6}$/);
  expect(smsCode).toMatch(/^\d{6}$/);
  // Each button sends its code to the address that was typed, which is what makes it prove anything.
  await expect(waiting.getByRole("link", { name: "Email it" })).toHaveAttribute("href", new RegExp(`^mailto:cody@codes\\.example\\?subject=.*${emailCode}`));
  await expect(waiting.getByRole("link", { name: "Text it" })).toHaveAttribute("href", new RegExp(`^sms:\\+447700900999\\?&body=.*${smsCode}`));
  await expect(waiting.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", new RegExp(`^https://wa\\.me/447700900999\\?text=.*${smsCode}`));

  // The emailed code doesn't open the phone's box.
  await typeCode(page, "sms", emailCode === smsCode ? "000000" : emailCode);
  await expect(step.getByTestId("code-sms-error")).toHaveText("That text code isn't right. 4 tries left");
  await typeCode(page, "email", emailCode);
  await expect(step.getByTestId("code-email")).toHaveAttribute("data-done", "true");
  await expect(waiting.getByTestId("signup-email")).toHaveAttribute("data-state", "confirmed", { timeout: 20_000 });
  await typeCode(page, "sms", smsCode);
  await expect(drawer).toHaveAttribute("data-access", "account", { timeout: 20_000 });

  // The account exists, marked as confirmed both ways, and there is nothing left waiting.
  await expect(waiting).toHaveCount(0, { timeout: 20_000 });
  expect(await waitingNow()).toBe(before);
  if (before === 0) await expect(a.getByTestId("codes-waiting")).toHaveCount(0, { timeout: 20_000 });
  const account = a.locator('[data-testid="account-card"][data-email="cody@codes.example"]');
  await expect(account).toContainText("Email and mobile confirmed");
  // The number on file is the one it always was.
  const listed = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; phone: string; account: { email: string } | null }[] };
  expect(listed.tradesmen.find((t) => t.id === trade.id)).toMatchObject({ phone: "07700 900999", account: { email: "cody@codes.example" } });
  await context.close();
});

test("somebody with no mobile on file is asked for one, and its code comes to the admin instead of being texted", async ({ admin, adminPage, browser }) => {
  const waitingNow = async () => ((await (await admin.get("/api/admin/activity")).json()) as { codesToPassOn: number }).codesToPassOn;
  const before = await waitingNow();
  // The admin only has a landline for Lana, so there is nowhere on file to text.
  const trade = await createTradesman(admin, "Lana Landline", "Landline Locks", { phone: "01632 960123" });
  const { page, context } = await unlocked(browser, trade);
  await page.getByTestId("trade-account").click();
  const drawer = page.getByTestId("account-drawer");
  await expect(drawer.getByTestId("signup-mobile-on-file")).toHaveCount(0);
  const mobile = drawer.getByLabel("Mobile");
  // The landline isn't offered back as if it were a mobile.
  await expect(mobile).toHaveValue("");
  await expect(drawer).toContainText("We don't have a mobile for you yet");
  await drawer.getByLabel("Email").fill("lana@landline.example");
  await drawer.getByLabel("Choose a password").fill(PASSWORD);
  // Nothing typed, then a landline: only a UK mobile can be texted a code.
  await drawer.getByTestId("signup-submit").click();
  await expect(drawer).toContainText("Enter a UK mobile number");
  await mobile.fill("01632 960123");
  await drawer.getByTestId("signup-submit").click();
  await expect(drawer).toContainText("Enter a UK mobile number");
  await mobile.fill("07700 900351");
  await drawer.getByTestId("signup-submit").click();

  // The texting service is working and would have sent this one. It wasn't asked to: a number that was only
  // typed proves nothing about who typed it, so the code waits for the admin, who can see whose number it is.
  const step = drawer.getByTestId("verify-step");
  await expect(step.getByTestId("code-sms")).toContainText("will text this one to 07••• •••351 themselves");
  await expect(step.getByTestId("verify-come-back")).toContainText("You don't have to wait here");
  expect(await textsTo("07700 900351")).toEqual([]);
  expect(await waitingSignup(admin, "lana@landline.example")).toMatchObject({ phone: "+447700900351", smsDelivery: "manual", emailDelivery: "manual" });

  // The admin is told the number isn't one they had for her, before anything goes to it.
  const a = adminPage;
  await expect(a.getByTestId("codes-waiting")).toContainText(String(before + 1), { timeout: 20_000 });
  await a.getByTestId("codes-waiting").click();
  const waiting = a.locator('[data-testid="signup-card"][data-email="lana@landline.example"]');
  await expect(waiting.getByTestId("signup-phone-differs")).toHaveAttribute("data-on-file", "other");
  await expect(waiting.getByTestId("signup-phone-differs")).toContainText("This isn't the number you have for them (01632 960123). Ring them on that one and ask before you send anything.");
  await expect(waiting.getByTestId("signup-sms")).toHaveAttribute("data-state", "pass-on");
  const emailCode = await waiting.getByTestId("signup-email-code").innerText();
  const smsCode = await waiting.getByTestId("signup-sms-code").innerText();

  // Passed on by the admin, the codes make the account, and the mobile it was proved on is now the one on file for her.
  await typeCode(page, "email", emailCode);
  await expect(step.getByTestId("code-email")).toHaveAttribute("data-done", "true");
  await typeCode(page, "sms", smsCode);
  await expect(drawer).toHaveAttribute("data-access", "account", { timeout: 20_000 });
  expect(await textsTo("07700 900351")).toEqual([]);
  const listed = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; phone: string }[] };
  expect(listed.tradesmen.find((t) => t.id === trade.id)?.phone).toBe("07700 900351");
  await context.close();
});

test("a code goes out through GoHighLevel to somebody who is already a contact there, and nobody is ever added to it", async ({ admin, baseURL }) => {
  const before = await ghlAsked();
  // Harry is one of its two contacts, by his mobile and his email. The texting service turns his number away,
  // so GoHighLevel is the next thing tried for the text. Nothing else sends email at all.
  const harry = await createTradesman(admin, "Harry Held", "Held Heating", { phone: "07700 900998" });
  const api = await playwrightRequest.newContext({ baseURL });
  expect((await api.post(`/api/t/${harry.urlKey}/unlock`, { data: { pin: harry.pin } })).status()).toBe(200);
  const started = await api.post(`/api/t/${harry.urlKey}/account`, { data: { email: "Harry@Contacts.example", password: PASSWORD, name: "Harry Held", businessName: "Held Heating", phone: "" } });
  expect(started.status(), await started.text()).toBe(202);
  const { signup } = (await started.json()) as { signup: { id: string; emailDelivery: string; smsDelivery: string } };
  expect(signup).toMatchObject({ emailDelivery: "sent", smsDelivery: "sent" });
  // Each code went to its owner, so neither is the admin's to see.
  expect(await waitingSignup(admin, "harry@contacts.example")).toMatchObject({ emailCode: null, smsCode: null, emailDelivery: "sent", smsDelivery: "sent" });
  expect(await textsTo("07700 900998")).toEqual([]);

  const after = await ghlAsked();
  const sent = after.messages.slice(before.messages.length);
  expect(sent.map((m) => m.type).sort()).toEqual(["Email", "SMS"]);
  const text = sent.find((m) => m.type === "SMS")!;
  const email = sent.find((m) => m.type === "Email")!;
  // To that contact, at their own number and address, from the business's own address.
  expect(text).toMatchObject({ contactId: "ghlContactHarry000002" });
  expect(text.toNumber).toBeUndefined();
  expect(text.message).toMatch(/^\d{6} is your Sleak Fix code\. It works for 15 minutes\./);
  expect(email).toMatchObject({ contactId: "ghlContactHarry000002", emailTo: "harry@contacts.example", emailFrom: "Sleak Fix <codes@sleakfix.example>" });
  expect(email.subject).toMatch(/^\d{6} is your Sleak Fix code$/);
  expect(email.html).toContain(email.subject!.slice(0, 6));

  // The codes it carried are the right ones: the account is made with them.
  const made = await api.post("/api/account/verify", { data: { signupId: signup.id, emailCode: email.subject!.slice(0, 6), smsCode: text.message!.slice(0, 6) } });
  expect(made.status(), await made.text()).toBe(201);
  expect((await api.get(`/api/t/${harry.urlKey}/account`)).status()).toBe(200);

  // Every other sign-up in these tests was somebody it doesn't have. Each was looked up and left for the admin:
  // in all of them it was never once asked to add a contact, change one, or do anything but look up and send.
  expect(after.lookups).toBeGreaterThan(before.lookups);
  expect(after.other).toEqual([]);
  expect(after.messages.every((m) => m.contactId === "ghlContactHarry000002" || m.contactId === "ghlContactGrace000001")).toBe(true);
  await api.dispose();
});

test("a sign-up nobody is going to finish can be removed, and one started with an old PIN dies with it", async ({ admin, adminPage, baseURL }) => {
  const start = async (trade: { urlKey: string; pin: string }, email: string) => {
    const api = await playwrightRequest.newContext({ baseURL });
    expect((await api.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } })).status()).toBe(200);
    // Whoever this is asks for the text to go to a mobile of their own.
    const started = await api.post(`/api/t/${trade.urlKey}/account`, { data: { email, password: PASSWORD, name: "Somebody", businessName: "", phone: "07700 900354" } });
    expect(started.status(), await started.text()).toBe(202);
    return { api, id: ((await started.json()) as { signup: { id: string } }).signup.id };
  };

  // Removed by hand. (Other tests may have left somebody waiting, so the admin's count is compared before and after.)
  const waitingNow = async () => ((await (await admin.get("/api/admin/activity")).json()) as { codesToPassOn: number }).codesToPassOn;
  const before = await waitingNow();
  const gone = await createTradesman(admin, "Gary Gaveup", "Gaveup Glazing", { phone: "07700 900352" });
  const first = await start(gone, "gary@gaveup.example");
  const a = adminPage;
  await expect(a.getByTestId("codes-waiting")).toContainText(String(before + 1), { timeout: 20_000 });
  await a.getByTestId("codes-waiting").click();
  const card = a.locator('[data-testid="signup-card"][data-email="gary@gaveup.example"]');
  // The card says what was typed and whose link it came through. The mobile they asked for was never used:
  // the text went to the one on file for Gary, so there is nothing to warn about and nothing went astray.
  await expect(card).toContainText("Somebody");
  await expect(card.getByTestId("signup-link-name")).toHaveText("From Gaveup Glazing's link");
  await expect(card.getByTestId("signup-sms")).toContainText("07700 900352");
  await expect(card.getByTestId("signup-sms")).toHaveAttribute("data-state", "sent");
  await expect(card.getByTestId("signup-phone-differs")).toHaveCount(0);
  expect(await textsTo("07700 900354")).toEqual([]);
  expect(await textsTo("07700 900352")).toHaveLength(1);
  await card.getByTestId("signup-dismiss").click();
  await expect(card).toHaveCount(0);
  expect(await waitingNow()).toBe(before);
  if (before === 0) await expect(a.getByTestId("codes-waiting")).toHaveCount(0, { timeout: 20_000 });
  expect((await first.api.get(`/api/account/verify?signup=${first.id}`)).status()).toBe(410);
  const events = (await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[] };
  expect(events.events.map((e) => e.summary)).toContain("You removed the account Gaveup Glazing was part-way through making");

  // Ended by a new PIN: whoever had the old one can't finish what they started with it.
  const leaky = await createTradesman(admin, "Lena Leaked", "Leaked Landscapes", { phone: "07700 900353" });
  const second = await start(leaky, "whoever@elsewhere.example");
  const code = await emailedCode(admin, "whoever@elsewhere.example");
  expect((await admin.post(`/api/admin/tradesmen/${leaky.id}/pin`, { data: {} })).status()).toBe(200);
  expect(await waitingSignup(admin, "whoever@elsewhere.example")).toBeUndefined();
  const finish = await second.api.post("/api/account/verify", { data: { signupId: second.id, emailCode: code, smsCode: await textedCode("07700 900353") } });
  expect(finish.status()).toBe(410);
  const tradesmen = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; account: unknown }[] };
  expect(tradesmen.tradesmen.find((t) => t.id === leaky.id)?.account).toBeNull();
  await Promise.all([first.api.dispose(), second.api.dispose()]);
});

test("the admin can see which outside services are connected", async ({ adminPage }) => {
  const a = adminPage;
  await a.getByTestId("admin-menu").click();
  await a.getByTestId("menu-connections").click();
  const dialog = a.getByTestId("connections-dialog");
  // Texts have a service of their own, with GoHighLevel behind it. Email only has GoHighLevel, which
  // only reaches people it already has, and the admin is told so.
  await expect(dialog.getByTestId("connection-sms")).toHaveAttribute("data-on", "true");
  await expect(dialog.getByTestId("connection-sms")).toContainText("Codes are texted through Twilio, then GoHighLevel.");
  await expect(dialog.getByTestId("connection-email")).toHaveAttribute("data-on", "true");
  await expect(dialog.getByTestId("connection-email")).toContainText("Codes are emailed through GoHighLevel, to people whose email is already in your contacts there.");
  await expect(dialog.getByTestId("connection-email")).toContainText("Anybody else's shows under Accounts for you to email yourself.");
  await expect(dialog.getByTestId("connection-google")).toHaveAttribute("data-on", "true");
  await expect(dialog.getByTestId("connection-company")).toHaveAttribute("data-on", "true");
  await expect(dialog.getByTestId("connection-facebook")).toHaveAttribute("data-on", "false");
  await expect(dialog.getByTestId("connection-card")).toHaveAttribute("data-on", "true");
  await expect(dialog.getByTestId("connection-card")).toContainText("a button to pay by card");
  // It says which, never the keys.
  const text = await (await a.context().request.get("/api/admin/settings")).text();
  for (const secret of ["e2e-texting-token", "e2e-google-key", "e2e-companies-key", "ACe2e", "e2e-ghl-token", "e2eLocation"]) expect(text).not.toContain(secret);
});
