import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { createLink, CUSTOMER_JOB, expect, mapReady, openWizard, SEED_MEDIA, test, visitor } from "./support/fixtures";

// Customers have no account. Everything they do goes through a link the admin sends them.

const JOB = {
  title: "Reseal the bath and shower",
  description: "The sealant round the bath has gone black and is coming away in one corner. Would like it stripped out and redone.",
};

async function fillJobStep(page: Page, title = JOB.title) {
  await page.getByTestId("category-tiling").click();
  await page.getByLabel("Give it a short title").fill(title);
  await page.getByLabel("Describe the job").fill(JOB.description);
}

async function fillWhereStep(page: Page) {
  await page.getByLabel("Postcode of the property").fill("fy4 1ez");
  await page.getByTestId("postcode-find").click();
  await expect(page.getByTestId("postcode-found")).toHaveText("Waterloo, Blackpool");
  await page.getByLabel("House number and street").fill("3 Demo Terrace");
  await page.getByTestId("timeframe-week").click();
  await page.getByTestId("budget-100-250").click();
}

test("admin makes a link, the customer posts a job with photos, and it lands on the admin's map", async ({ adminPage: page, browser }) => {
  const before = await page.getByTestId("job-row").count();

  // The admin creates the link in the drawer.
  await page.getByTestId("open-links").click();
  await page.getByTestId("new-link").click();
  await page.getByLabel("Customer's name").fill("Nora Example");
  await page.getByLabel("Their mobile").fill("07700 900777");
  await page.getByTestId("create-link").click();
  const card = page.getByTestId("link-card").filter({ hasText: "Nora Example" });
  await expect(card).toHaveAttribute("data-status", "active");
  await expect(card).toContainText("Not opened yet");
  const token = (await card.getAttribute("data-token")) as string;
  expect(token).toMatch(/^[A-Za-z0-9]{22}$/);

  // The customer opens it on their phone.
  const customer = await visitor(browser, { mobile: true });
  await openWizard(customer.page, token);
  const wizard = customer.page.getByTestId("wizard");
  await expect(wizard).toHaveAttribute("data-step", "job");
  await expect(customer.page.getByText("Hi Nora.")).toBeVisible();

  await fillJobStep(customer.page);
  await customer.page.getByTestId("wizard-next").click();

  await expect(wizard).toHaveAttribute("data-step", "photos");
  await customer.page.getByTestId("upload-input").setInputFiles([path.join(SEED_MEDIA, "leak-tap.jpg"), path.join(SEED_MEDIA, "gutter.jpg"), path.join(SEED_MEDIA, "patio-walkround.mp4")]);
  await expect(customer.page.getByTestId("upload-tile")).toHaveCount(3);
  await expect(customer.page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(3, { timeout: 30_000 });
  await customer.page.getByTestId("wizard-next").click();

  await expect(wizard).toHaveAttribute("data-step", "where");
  await fillWhereStep(customer.page);
  await customer.page.getByTestId("wizard-next").click();

  // Name and number came from the link.
  await expect(wizard).toHaveAttribute("data-step", "you");
  await expect(customer.page.getByLabel("Your name")).toHaveValue("Nora Example");
  await expect(customer.page.getByLabel("Mobile number")).toHaveValue("07700 900777");
  await customer.page.getByTestId("wizard-next").click();

  await expect(wizard).toHaveAttribute("data-step", "check");
  await expect(customer.page.getByTestId("summary")).toContainText(JOB.title);
  await expect(customer.page.getByTestId("summary")).toContainText("3 Demo Terrace, FY4 1EZ");
  // It can't be sent until they have ticked that what they've said is right. The box is never ticked for them.
  await expect(customer.page.getByTestId("tick-accurate")).toHaveAttribute("data-checked", "false");
  await customer.page.getByTestId("wizard-send").click();
  await expect(wizard.getByRole("alert")).toContainText("Tick the box above");
  await expect(wizard).toHaveAttribute("data-step", "check");
  await customer.page.getByTestId("tick-accurate").click({ position: { x: 22, y: 22 } });
  await customer.page.getByTestId("wizard-send").click();

  // They land on their job, on the map.
  await expect(customer.page.getByTestId("sent-banner")).toBeVisible();
  await mapReady(customer.page);
  await expect(customer.page.getByTestId("job-pin")).toHaveCount(1);
  await expect(customer.page.getByText(/^Reference SF-\d+$/)).toBeVisible();

  // Back on the admin's screen it arrives without a reload.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("job-row")).toHaveCount(before + 1, { timeout: 15_000 });
  const row = page.getByTestId("job-row").filter({ hasText: JOB.title });
  await expect(row).toContainText("Waterloo, Blackpool");
  await row.click();
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail.getByTestId("job-origin")).toHaveText("Customer posted");
  await expect(detail.getByTestId("job-origin")).toHaveAttribute("data-origin", "link");
  await expect(detail).toContainText("Nora Example");
  await expect(detail).toContainText("3 Demo Terrace, FY4 1EZ");
  await expect(detail.getByText("1 / 3")).toBeVisible();

  // And the link now says it has been used.
  await page.keyboard.press("Escape");
  await page.getByTestId("open-links").click();
  await expect(page.getByTestId("link-card").filter({ hasText: "Nora Example" })).toHaveAttribute("data-status", "used");

  // Opening the link again shows the tracking page, not the form.
  await customer.page.reload();
  await expect(customer.page.getByTestId("wizard")).toHaveCount(0);
  await mapReady(customer.page);
  await customer.page.getByTestId("mobile-sheet").getByRole("button", { expanded: false }).click();
  await expect(customer.page.getByTestId("timeline")).toContainText("On the map");
  await customer.context.close();
});

test("the form won't move on until each step is filled in properly", async ({ admin, browser }) => {
  const link = await createLink(admin, "Vera Validator");
  const { page, context } = await visitor(browser, { mobile: true });
  await openWizard(page, link.token);
  const wizard = page.getByTestId("wizard");

  await page.getByTestId("wizard-next").click();
  await expect(wizard).toHaveAttribute("data-step", "job");
  await expect(page.getByText("Pick the type of work")).toBeVisible();
  await expect(page.getByText("Give the job a short title")).toBeVisible();
  await expect(page.getByText("Add a sentence or two")).toBeVisible();

  await fillJobStep(page);
  await page.getByTestId("wizard-next").click();
  await expect(page.getByTestId("photos-matter")).toContainText("it keeps it recorded on the website to help with any potential disputes");
  // There's no going on without one, however many times it's pressed.
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("wizard-next").click();
  await expect(page.getByTestId("no-photos")).toBeVisible();
  await expect(wizard).toHaveAttribute("data-step", "photos");
  await page.getByTestId("upload-input").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId("no-photos")).toHaveCount(0);
  await page.getByTestId("wizard-next").click();

  await expect(wizard).toHaveAttribute("data-step", "where");
  await page.getByTestId("wizard-next").click();
  await expect(wizard).toHaveAttribute("data-step", "where");
  await expect(page.getByText("Enter the postcode where the work is")).toBeVisible();
  await expect(page.getByText("Tell us how soon you need it")).toBeVisible();
  await expect(page.getByText("Pick a rough budget")).toBeVisible();

  await page.getByLabel("Postcode of the property").fill("ZZ9 9ZZ");
  await page.getByTestId("postcode-find").click();
  await expect(page.getByText("We couldn't find that postcode")).toBeVisible();

  await fillWhereStep(page);
  await page.getByTestId("wizard-next").click();
  await expect(wizard).toHaveAttribute("data-step", "you");
  await page.getByLabel("Mobile number").fill("123");
  await page.getByTestId("wizard-next").click();
  await expect(page.getByText("Enter a phone number we can reach you on")).toBeVisible();
  await context.close();
});

test("a customer's job needs a photo, but the admin can fill the form in without one and add it later", async ({ admin, adminPage, request }) => {
  const link = await createLink(admin, "Nell Nophoto");
  const data = { ...CUSTOMER_JOB, title: "Photo later", customerName: "Nell Nophoto" };
  for (const mediaIds of [[], ["madeupid1234"]]) {
    const res = await request.post(`/api/c/${link.token}/submit`, { data: { ...data, mediaIds } });
    expect(res.status()).toBe(400);
    expect((await res.json()).fields.mediaIds).toContain("at least one photo or video");
  }

  // The same link, opened by the admin.
  await openWizard(adminPage, link.token);
  await fillJobStep(adminPage, "Photo later");
  await adminPage.getByTestId("wizard-next").click();
  await expect(adminPage.getByTestId("photos-optional")).toBeVisible();
  await expect(adminPage.getByTestId("wizard-next")).toHaveText(/Continue without photos/);
  await adminPage.getByTestId("wizard-next").click();
  await expect(adminPage.getByTestId("wizard")).toHaveAttribute("data-step", "where");
  const sent = await admin.post(`/api/c/${link.token}/submit`, { data });
  expect(sent.status(), await sent.text()).toBe(201);
  const { id } = (await sent.json()) as { id: string };

  const draftKey = "photolater1234";
  const up = await admin.post(`/api/admin/uploads?draft=${draftKey}&kind=image`, { data: readFileSync(path.join(SEED_MEDIA, "fuse-board.jpg")), headers: { "content-type": "application/octet-stream" } });
  expect(up.status(), await up.text()).toBe(201);
  const { media } = (await up.json()) as { media: { id: string } };
  expect((await admin.patch(`/api/admin/jobs/${id}`, { data: { draftKey, mediaIds: [media.id] } })).ok()).toBe(true);
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; media: { id: string }[] }[] };
  expect(feed.jobs.find((j) => j.id === id)?.media.map((m) => m.id)).toEqual([media.id]);
  // Not left on the map for the tests after this one.
  expect((await admin.delete(`/api/admin/jobs/${id}`)).ok()).toBe(true);
});

test("if the postcode service is down the customer can drop the pin by hand", async ({ admin, browser }) => {
  const link = await createLink(admin, "Olive Offline");
  const { page, context } = await visitor(browser, { mobile: true });
  await openWizard(page, link.token);
  await fillJobStep(page, "Fix a gate latch");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("upload-input").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId("wizard-next").click();

  await page.getByLabel("Postcode of the property").fill("DN1 1DN");
  await page.getByTestId("postcode-find").click();
  await expect(page.getByText("Move the pin to the right spot on the map instead")).toBeVisible();
  const picker = page.getByTestId("location-picker");
  await expect(picker).toBeVisible();
  await expect(picker).toContainText("Tap the map to drop a pin");
  await mapReady(page);
  await picker.getByTestId("map").click({ position: { x: 190, y: 150 } });
  await expect(page.getByTestId("location-pin")).toBeVisible();

  await page.getByTestId("timeframe-flexible").click();
  await page.getByTestId("budget-unsure").click();
  await page.getByTestId("wizard-next").click();
  await expect(page.getByTestId("wizard")).toHaveAttribute("data-step", "you");
  await context.close();
});

test("what a customer has typed survives closing the page", async ({ admin, browser }) => {
  const link = await createLink(admin, "Rita Returns");
  const { page, context } = await visitor(browser, { mobile: true });
  await openWizard(page, link.token);
  await fillJobStep(page, "Half-written job");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("upload-input").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  // Give the autosave a moment, then come back later.
  await page.waitForTimeout(700);
  await page.reload();

  await expect(page.getByText("We've kept what you wrote last time.")).toBeVisible();
  await expect(page.getByLabel("Give it a short title")).toHaveValue("Half-written job");
  await page.getByTestId("wizard-next").click();
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1);
  await context.close();
});

test("an expired link shows a polite dead end and accepts nothing", async ({ admin, browser }) => {
  const links = (await (await admin.get("/api/admin/links")).json()).links as { token: string; status: string }[];
  const expired = links.find((l) => l.status === "expired");
  expect(expired, "the demo data includes an expired link").toBeTruthy();

  const { page, context } = await visitor(browser, { mobile: true });
  await page.goto(`/c/${expired!.token}`);
  await expect(page.getByTestId("link-dead")).toHaveAttribute("data-status", "expired");
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  await expect(page.getByRole("link", { name: "WhatsApp" })).toBeVisible();

  const submit = await context.request.post(`/api/c/${expired!.token}/submit`, { data: {} });
  expect(submit.status()).toBe(410);
  expect((await submit.json()).error).toBe("link_expired");
  const upload = await context.request.post(`/api/c/${expired!.token}/uploads?kind=image`, { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), headers: { "content-type": "image/jpeg" } });
  expect(upload.status()).toBe(410);
  const geo = await context.request.get(`/api/c/${expired!.token}/geo?postcode=M1%201AE`);
  expect(geo.status()).toBe(410);
  await context.close();
});

test("reactivating an expired link makes it work again", async ({ admin, adminPage: page, browser }) => {
  const links = (await (await admin.get("/api/admin/links")).json()).links as { id: string; token: string; status: string; customerName: string }[];
  const expired = links.find((l) => l.status === "expired")!;

  await page.getByTestId("open-links").click();
  const card = page.getByTestId("link-card").filter({ hasText: expired.customerName });
  await card.getByRole("button", { name: "Reactivate for 7 days" }).click();
  await expect(card).toHaveAttribute("data-status", "active");

  const customer = await visitor(browser, { mobile: true });
  await customer.page.goto(`/c/${expired.token}`);
  await expect(customer.page.getByTestId("wizard")).toBeVisible();
  await customer.context.close();
});

test("a revoked link stops working straight away", async ({ admin, browser }) => {
  const link = await createLink(admin, "Ray Revoked");
  const { page, context } = await visitor(browser, { mobile: true });
  await page.goto(`/c/${link.token}`);
  await expect(page.getByTestId("wizard")).toBeVisible();

  expect((await admin.patch(`/api/admin/links/${link.id}`, { data: { action: "revoke" } })).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId("link-dead")).toHaveAttribute("data-status", "revoked");
  await context.close();
});

test("a made-up link looks like any other broken link", async ({ browser }) => {
  const { page, context } = await visitor(browser);
  for (const url of ["/c/notARealTokenAtAll12345", "/c/short", "/t/nobody-here-abc123", "/nothing-here"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "This link isn't valid" }), url).toBeVisible();
  }
  // The APIs behind them answer with a plain 404 and no detail.
  for (const url of ["/api/c/notARealTokenAtAll12345", "/api/c/notARealTokenAtAll12345/feed", "/api/t/nobody-here-abc123", "/api/t/nobody-here-abc123/feed"]) {
    const response = await context.request.get(url);
    expect(response.status(), url).toBe(404);
    expect(await response.json()).toMatchObject({ error: "not_found", message: "This link isn't valid." });
  }
  await context.close();
});
