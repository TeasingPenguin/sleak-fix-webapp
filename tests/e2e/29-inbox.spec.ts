import { readFileSync } from "node:fs";
import path from "node:path";
import {
  test,
  SEED_MEDIA,
  expect,
  visitor,
  createLink,
  openBoard,
  boardCard,
  createJob,
  customerPhoto,
  CUSTOMER_JOB,
  createTradesman,
  addPrice,
  enterCodes,
  PASSWORD,
  mapReady,
  openListOnPhone,
  openPinGate,
  enterPin,
  createTradeAccount,
} from "./support/fixtures";
test("a signed-in customer and trade exchange live messages while off-platform contact stays private", async ({ admin, browser, adminPage }) => {
  test.setTimeout(160000);
  const link = await createLink(admin, "Cora Customer");
  const { page, context } = await visitor(browser, { mobile: true });
  // Two fictional households in the throwaway Playwright app. The other signup specs share localhost.
  await context.setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.81" });
  const sent = await context.request.post(`/api/c/${link.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(context.request, link.token)] } });
  const job = await sent.json();
  const trade = await createTradesman(admin, "Chat Plumbing", "Chat Plumbing", { phone: "07700 900382" });
  const quote = await addPrice(admin, job.id, trade.id, 9500);
  await page.goto(`/c/${link.token}`);
  await mapReady(page);
  await openListOnPhone(page);
  await page.getByTestId("account-offer").click();
  const form = page.getByTestId("signup-form");
  await form.getByLabel("Email").fill("inbox-customer@example.com");
  await form.getByLabel("Choose a password").fill(PASSWORD);
  await form.getByTestId("signup-submit").click();
  await enterCodes(page, admin, "inbox-customer@example.com", "07700 900555");
  await page.waitForURL("**/account");
  await mapReady(page);
  await page.getByTestId("inbox").click();
  await page.getByRole("button", { name: /Tradesperson · Quote/ }).click();
  const t = await visitor(browser, { mobile: true });
  await t.context.setExtraHTTPHeaders({ "x-forwarded-for": "192.0.2.82" });
  await openPinGate(t.page, trade.urlKey);
  await enterPin(t.page, trade.pin);
  await mapReady(t.page);
  const url = `/api/t/${trade.urlKey}/inbox`;
  expect((await t.context.request.get(url)).status()).toBe(403);
  await createTradeAccount(t.page, admin, "inbox-trade@example.com", "07700 900382");
  const send = (body: string) => t.context.request.post(url, { data: { job: job.id, channel: quote, action: "send", body } });
  expect((await send("Will there be access to the stop tap?")).ok()).toBe(true);
  await expect(page.getByText("Will there be access to the stop tap?")).toBeVisible({ timeout: 7000 });
  await page.getByLabel("Message", { exact: true }).fill("Yes, under the sink.");
  await page.getByLabel("Send message", { exact: true }).click();
  await expect.poll(async () => await (await t.context.request.get(url)).text()).toContain("Yes, under the sink.");
  expect((await (await send("WhatsApp me on 07700 900123")).json()).warning).toBeTruthy();
  expect(await (await context.request.get("/api/my/inbox")).text()).not.toContain("07700 900123");
  const review = ((await (await admin.get("/api/admin/inbox")).json()) as { channel: string; lines: { id: number; blocked: boolean }[] }[])
    .find((r) => r.channel === quote)!
    .lines.find((m) => m.blocked)!;
  const decide = (action: string) => admin.post("/api/admin/inbox", { data: { action, id: review.id, job: job.id, channel: quote, body: "Both sides heard" } });
  expect((await decide("restrict")).ok()).toBe(true);
  expect((await send("Could we meet tomorrow?")).status()).toBe(403);
  expect((await t.context.request.post(url, { data: { action: "send", job: job.id, channel: "help-" + quote, body: "Please review" } })).ok()).toBe(true);
  expect((await decide("restore")).ok()).toBe(true);
  expect((await send("Could we meet tomorrow?")).ok()).toBe(true);
  await openBoard(adminPage);
  await boardCard(adminPage, job.id).click();
  const history = adminPage.getByTestId("admin-chat-history");
  await history.getByRole("button", { name: /View history/ }).click();
  await expect(history).toContainText("Will there be access to the stop tap?");
  await expect(history).toContainText("Yes, under the sink.");
  await expect(history).toContainText("Blocked before delivery");
  await expect(history).not.toContainText("Please review");
  expect((await t.context.request.get("/api/admin/inbox?history=" + job.id)).ok()).toBe(false);
  // Link the disputed job to its winner. Both sides see the case, only the uploader and owner see the image.
  const op = await admin.post("/api/admin/operations", { data: { action: "assign", job: job.id, quote } });
  expect(op.ok()).toBe(true);
  const report = await context.request.post("/api/my/inbox", { data: { job: job.id, channel: "desk", action: "report", body: "Please check the tap" } });
  expect(report.ok()).toBe(true);
  const reviews = "/api/my/inbox?reviews=1";
  const file = (await (await context.request.get(reviews)).json()).cases[0];
  const query = "?reviews=1&case=" + file.id;
  const posted = await context.request.post("/api/my/inbox" + query, { data: readFileSync(path.join(SEED_MEDIA, "gutter.jpg")), headers: { "content-type": "image/jpeg" } });
  expect(posted.ok()).toBe(true);
  const note = (await posted.json()).cases[0].notes.find((n: { photo: boolean }) => n.photo);
  const image = query + "&photo=" + note.id;
  expect((await admin.get("/api/admin/inbox" + image)).headers()["content-type"]).toBe("image/jpeg");
  expect((await context.request.get("/api/my/inbox" + image)).ok()).toBe(true);
  expect((await t.context.request.get(url + image)).status()).toBe(403);
  const decision = await admin.post("/api/admin/inbox?reviews=1", { data: { action: "resolve", id: file.id, body: "Private decision", outcome: "Partial refund" } });
  expect(decision.ok()).toBe(true);
  const tradeFile = await (await t.context.request.get(url + "?reviews=1")).text();
  expect(tradeFile).not.toMatch(/Private decision|Partial refund|Please check the tap/);
  expect(tradeFile).toContain(file.id);
  await t.context.close();
  await context.close();
});

test("support staff can sign in, use the desk and lose access when disabled", async ({ admin, browser }) => {
  const { page, context } = await visitor(browser, { mobile: true });
  const job = await createJob(admin, "Support test bathroom");
  const name = "Support Casey",
    password = PASSWORD + "-support";
  const made = await admin.post("/api/admin/staff", { data: { name, password } });
  expect(made.ok()).toBe(true);
  const member = ((await made.json()) as { name: string; id: string }[]).find((m) => m.name === name)!;
  await page.goto("/staff");
  await page.getByPlaceholder("Staff name").fill(name);
  await page.locator("input[name=password]").fill(password);
  await page.locator("form button").click();
  await expect(page.getByTestId("inbox")).toBeVisible();
  const rooms = await context.request.get("/api/staff/inbox");
  expect(rooms.ok()).toBe(true);
  expect(((await rooms.json()) as { channel: string }[]).every((r) => r.channel === "desk")).toBe(true);
  expect((await context.request.get("/api/admin/staff")).ok()).toBe(false);
  await page.getByTestId("inbox").click();
  await page.getByRole("button", { name: /Support test bathroom/ }).click();
  await page.getByLabel("Message", { exact: true }).fill("I will check this with dispatch.");
  await page.getByLabel("Send message", { exact: true }).click();
  await expect.poll(async () => await (await admin.get("/api/admin/inbox")).text()).toContain("I will check this with dispatch.");
  expect((await context.request.post("/api/staff/inbox", { data: { job: job.id, channel: "desk", action: "costs", costs: [0, 0, 0] } })).status()).toBe(403);
  expect((await context.request.delete("/api/staff")).ok()).toBe(true);
  expect((await context.request.delete("/api/staff")).status()).toBe(401);
  expect((await context.request.post("/api/staff", { data: { name, password } })).ok()).toBe(true);
  expect((await admin.post("/api/admin/staff", { data: { disable: member.id } })).ok()).toBe(true);
  expect((await context.request.get("/api/staff/inbox")).status()).toBe(401);
  await context.close();
});
