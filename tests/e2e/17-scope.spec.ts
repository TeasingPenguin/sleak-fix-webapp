import { request as playwrightRequest } from "@playwright/test";
import { AGREED, createLink, createTradesman, CUSTOMER_JOB, customerPhoto, enterPin, expect, mapReady, openPinGate, test, tickTerms, visitor } from "./support/fixtures";

// Each side writes what is and isn't included, reads the other's, and agrees to it. If the customer
// changes theirs, no price can be accepted until its tradesman has looked at the change.

test("a customer and a tradesman read, change and agree each other's scope", async ({ admin, browser, baseURL }) => {
  test.setTimeout(120_000);
  const title = "Scope: new kitchen tap";
  const link = await createLink(admin, "Sue Scope");
  const api = await playwrightRequest.newContext({ baseURL });
  const job = { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(api, link.token)], title, scopeIn: "Fit the new tap", scopeOut: "Leave the sink alone" };
  expect((await api.post(`/api/c/${link.token}/submit`, { data: { ...job, scopeIn: "Ring 07700 900123" } })).status()).toBe(400);
  const sent = await api.post(`/api/c/${link.token}/submit`, { data: job });
  expect(sent.status(), await sent.text()).toBe(201);
  const { id } = (await sent.json()) as { id: string };

  /* The tradesman sees hers above his own, and sends his with his price. */
  const trade = await createTradesman(admin, "Toby Tapper", "Tapper Plumbing");
  const trader = await visitor(browser);
  await openPinGate(trader.page, trade.urlKey);
  await enterPin(trader.page, trade.pin);
  await mapReady(trader.page);
  await trader.page.getByTestId("job-row").filter({ hasText: title }).click();
  await trader.page.getByTestId("open-info").click();
  const detail = trader.page.getByTestId("job-detail");
  await expect(detail.getByTestId("quote-asked")).toContainText("Leave the sink alone");
  await detail.getByLabel("Your best price").fill("100");
  await detail.getByLabel("What's included", { exact: true }).fill("Supply and fit the tap");
  await detail.getByLabel("What's not included").fill("New pipework");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByTestId("my-scope")).toContainText("New pipework");

  /* She reads it, and changes hers. His price can't be accepted until he has checked it. */
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${link.token}`);
  const tracker = customer.page.getByTestId("tracker");
  await expect(tracker.getByTestId("option-scope")).toContainText("Supply and fit the tap");
  const optionId = (await tracker.getByTestId("price-option").getAttribute("data-option")) as string;
  const change = (seen: number, scopeIn = "Fit the new tap and take the old one away") => api.put(`/api/c/${link.token}/scope`, { data: { scopeIn, scopeOut: "Leave the sink alone", seen } });
  expect((await admin.put(`/api/c/${link.token}/scope`, { data: { scopeIn: "x", scopeOut: "", seen: 1 } })).status()).toBe(403);
  expect((await change(1)).status()).toBe(200);
  expect((await change(1, "Written over the top")).status()).toBe(409);
  await expect(tracker.getByTestId("option-stale")).toBeVisible({ timeout: 15_000 });
  await expect(tracker.getByTestId("accept-option")).toBeDisabled();
  expect((await api.post(`/api/c/${link.token}/accept`, { data: { optionId, pricePence: 14000, ...AGREED } })).status()).toBe(409);

  await expect(detail.getByTestId("price-stale")).toBeVisible({ timeout: 15_000 });
  await detail.getByTestId("edit-quote").click();
  await expect(detail.getByTestId("quote-asked")).toContainText("take the old one away");
  await detail.getByLabel("What's included", { exact: true }).fill("Supply and fit the tap, and take the old one away");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByTestId("price-stale")).toHaveCount(0);

  /* Now she can accept, having been shown both lists. The old version of his won't do. */
  await expect(tracker.getByTestId("accept-option")).toBeEnabled({ timeout: 15_000 });
  expect((await api.post(`/api/c/${link.token}/accept`, { data: { optionId, pricePence: 14000, ...AGREED } })).status()).toBe(409);
  await tracker.getByTestId("accept-option").click();
  const accepting = customer.page.getByTestId("accept-dialog");
  await expect(accepting.getByTestId("agree-scope")).toContainText("Supply and fit the tap, and take the old one away");
  await expect(accepting.getByTestId("agree-asked")).toContainText("Leave the sink alone");
  await tickTerms(accepting);
  await accepting.getByTestId("accept-confirm").click();
  await expect(tracker.getByTestId("agreed-scope")).toContainText("New pipework");

  /* He is shown both again when he books it in. Once agreed, neither can change. */
  await detail.getByTestId("confirm-job").click();
  const booking = trader.page.getByTestId("book-dialog");
  await expect(booking.getByTestId("book-asked")).toContainText("Leave the sink alone");
  await expect(booking.getByTestId("book-scope")).toContainText("New pipework");
  await expect(booking.getByTestId("tick-scope")).toContainText("I've read what the customer wants included and left out");
  expect((await change(2, "One more thing")).status()).toBe(409);
  expect((await admin.patch(`/api/admin/jobs/${id}`, { data: { scopeIn: "One more thing" } })).status()).toBe(409);
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; agreements: { stage: string; told: { text: string }[] }[] }[] };
  const told = JSON.stringify(feed.jobs.find((j) => j.id === id)?.agreements.find((a) => a.stage === "accept")?.told);
  for (const words of ["take the old one away", "Leave the sink alone", "New pipework"]) expect(told).toContain(words);
  await api.dispose();
  await customer.context.close();
  await trader.context.close();
});
