import type { APIRequestContext } from "@playwright/test";
import { addPrice, createJob, createTradesman, enterPin, expect, mapReady, moveJob, openBoard, boardCard, openPinGate, test, visitor } from "./support/fixtures";

// A customer can ask to cancel a job whose price was accepted. Nothing is cancelled until the
// tradesman agrees or the admin has checked and decided.

async function trackedAward(admin: APIRequestContext, title: string, tradesmanName: string) {
  const trade = await createTradesman(admin, tradesmanName, `${tradesmanName} Ltd`, { phone: "07700 900361" });
  const job = await createJob(admin, title);
  const res = await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} });
  expect(res.status()).toBe(200);
  const token = ((await res.json()) as { token: string }).token;
  await moveJob(admin, job.id, "awarded", { quoteId: await addPrice(admin, job.id, trade.id, 15000) });
  return { trade, job, token };
}

const status = async (admin: APIRequestContext, id: string) => ((await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; status: string }[] }).jobs.find((j) => j.id === id)?.status;

test("a customer asks to cancel, it waits for checks, the admin can turn it down, and the tradesman agreeing cancels it", async ({ admin, adminPage: page, browser }) => {
  const { trade, job, token } = await trackedAward(admin, "Cancel: fit a new tap", "Carl Cancel");

  // The customer presses Cancel on their own page, and is told it's pending.
  const customer = await visitor(browser);
  await customer.page.goto(`/c/${token}`);
  await mapReady(customer.page);
  const tracker = customer.page.getByTestId("tracker");
  await tracker.getByTestId("cancel-open").click();
  await tracker.getByTestId("cancel-reason").fill("Plans have changed");
  await tracker.getByTestId("cancel-send").click();
  await expect(tracker.getByTestId("cancel-pending")).toContainText("Cancellation pending, subject to checks");
  expect(await status(admin, job.id)).toBe("awarded");

  // The admin sees it on the board, and what to check on the job.
  await openBoard(page);
  await expect(boardCard(page, job.id).getByTestId("card-cancel")).toBeVisible({ timeout: 15_000 });
  await boardCard(page, job.id).click();
  const ask = page.getByTestId("admin-cancel");
  await expect(ask).toContainText("Plans have changed");
  await expect(ask).toContainText("Photos of the work");
  await expect(ask.getByTestId("admin-cancel-no")).toBeDisabled();
  await ask.getByTestId("admin-cancel-note").fill("The tradesman has already bought the parts.");
  await ask.getByTestId("admin-cancel-no").click();
  await expect(page.getByTestId("admin-cancel")).toHaveCount(0);
  await expect(tracker.getByTestId("cancel-refused")).toContainText("already bought the parts", { timeout: 15_000 });

  // Asked again, the tradesman is told (but not why) and agreeing cancels the job.
  expect((await customer.context.request.post(`/api/c/${token}/cancel`, { data: {} })).status()).toBe(201);
  const tradesman = await visitor(browser);
  await openPinGate(tradesman.page, trade.urlKey);
  await enterPin(tradesman.page, trade.pin);
  await mapReady(tradesman.page);
  const feed = await (await tradesman.context.request.get(`/api/t/${trade.urlKey}/feed`)).text();
  expect(feed).toContain('"cancel":{"askedAt"');
  expect(feed).not.toContain("Plans have changed");
  expect((await tradesman.context.request.post(`/api/t/${trade.urlKey}/jobs/${job.id}/cancel`, { data: {} })).status()).toBe(200);
  expect(await status(admin, job.id)).toBe("archived");
  await customer.context.close();
  await tradesman.context.close();
});
