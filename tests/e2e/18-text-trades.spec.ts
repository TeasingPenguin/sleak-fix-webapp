import { request as playwrightRequest } from "@playwright/test";
import { createJob, createTradesman, enterPin, expect, ghlAsked, mapReady, STUB, test, visitor } from "./support/fixtures";

// The admin asks from the map, T3 is told only an id, "Claude" (this test) picks from what Google has,
// and the trade opens a page with no PIN that says almost nothing.

test("the admin texts local trades from the map, and a trade opens the public page", async ({ admin, adminPage: page, browser, baseURL }) => {
  const job = await createJob(admin, "SECRETTITLE ridge tiles", { category: "roofing" });
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("job-row").filter({ hasText: "SECRETTITLE" }).click();
  await expect(page.getByTestId("job-popup").getByTestId("open-info")).toBeVisible();
  const popup = page.getByTestId("job-popup");
  const half = async (testId: string) => (await popup.getByTestId(testId).boundingBox())!;
  const [info, alert] = [await half("open-info"), await half("text-trades-open")];
  expect(Math.abs(info.width - alert.width)).toBeLessThan(2);
  expect(Math.abs(info.y - alert.y)).toBeLessThan(2);
  expect(alert.x).toBeGreaterThan(info.x + info.width);
  await expect(popup.getByTestId("text-trades-open")).toHaveText("Alert Local Tradesman");
  await page.screenshot({ path: ".playwright/shots/popup.png" });
  // It is at the top of the job's own window too, and opens over it.
  await popup.getByTestId("open-info").click();
  const inWindow = page.getByTestId("job-detail").getByTestId("text-trades-open");
  expect((await inWindow.boundingBox())!.y).toBeLessThan((await page.getByTestId("job-detail").getByRole("heading", { name: /SECRETTITLE/ }).boundingBox())!.y);
  await page.screenshot({ path: ".playwright/shots/detail.png" });
  await inWindow.click();
  await expect(page.getByTestId("trades-message")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("text-trades")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("job-detail")).toHaveCount(0);
  await popup.getByTestId("text-trades-open").click();
  const dialog = page.getByTestId("text-trades");
  await expect(dialog.getByTestId("trades-message")).toContainText("a roofing job");
  await dialog.getByTestId("trades-send").click();
  await expect(dialog.getByTestId("trades-request")).toHaveAttribute("data-status", "requested");
  await expect(dialog.getByTestId("trades-send")).toBeDisabled();

  const told = (await (await fetch(`${STUB}/t3-outbox`)).json()) as Record<string, string>[];
  expect(told).toEqual([{ source: "sleak-fix", id: expect.any(String) }]);
  const claude = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: { authorization: "Bearer e2e-agent-key-0123456789-0123456789" } });
  const url = `/api/agent/outreach/${told[0].id}`;
  const brief = await (await claude.get(url)).json();
  expect(brief).toMatchObject({ ref: job.ref, trade: "roofer" });
  expect(JSON.stringify(brief)).not.toContain("SECRETTITLE");
  const { found } = await (await claude.post(url, { data: { action: "find", query: "Nearby Roofer" } })).json();
  expect(found.map((f: { name: string }) => f.name)).toEqual(["Nearby Roofer One"]);
  const { results } = await (await claude.post(url, { data: { action: "send", placeIds: [found[0].placeId] } })).json();
  expect(results).toMatchObject([{ name: "Nearby Roofer One", status: "sent" }]);
  expect((await claude.post(url, { data: { action: "send", placeIds: [found[0].placeId] } })).status()).toBe(409);
  const texts = (await ghlAsked()).messages.filter((m) => m.message?.includes("roofing job"));
  expect(texts).toHaveLength(1);
  await expect(dialog.getByTestId("trades-request")).toHaveAttribute("data-status", "done", { timeout: 15_000 });
  await expect(dialog).toContainText("Nearby Roofer One");

  const path = new URL(/https?:\/\/\S+/.exec(texts[0].message as string)![0]).pathname;
  const trade = await visitor(browser, { mobile: true });
  await trade.page.goto(path);
  await expect(trade.page.getByTestId("public-job")).toContainText("Roofing & gutters job");
  await mapReady(trade.page);
  await expect(trade.page.getByTestId("public-login")).toHaveAttribute("href", "/account");
  expect(await trade.page.content()).not.toMatch(/SECRETTITLE|SF-\d/);
  expect(await trade.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await trade.page.screenshot({ path: ".playwright/shots/public-job.png" });
  await page.screenshot({ path: ".playwright/shots/text-trades.png" });

  await dialog.getByTestId("trades-stop").click();
  await expect(dialog.getByTestId("trades-page")).toHaveCount(0);
  await trade.page.reload();
  await expect(trade.page.getByTestId("public-job-gone")).toBeVisible();
  await trade.context.close();
});

test("the admin WhatsApps one number about a job, and the page it links to works", async ({ admin, adminPage: page, browser }) => {
  await createJob(admin, "ONEPERSON gutter clean", { category: "roofing" });
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("job-row").filter({ hasText: "ONEPERSON" }).click();
  await page.getByTestId("job-popup").getByTestId("text-trades-open").click();
  const one = page.getByTestId("one-person");
  await one.getByRole("radio", { name: "A number" }).click();
  await one.getByTestId("one-number").fill("07700 900456");
  await expect(one.getByTestId("one-number-sms")).toBeVisible();
  const opened = page.waitForEvent("popup");
  await one.getByTestId("one-number-send").click();
  const tab = await opened;
  await expect(one.getByTestId("one-whatsapp-link")).toBeVisible();
  const href = (await one.getByTestId("one-whatsapp-link").getAttribute("href"))!;
  await tab.close();
  const url = new URL(href);
  expect(url.origin + url.pathname).toBe("https://wa.me/447700900456");
  const text = url.searchParams.get("text")!;
  expect(text).toContain("a roofing job");
  expect(text).not.toContain("ONEPERSON");
  await expect(page.getByTestId("text-trades").getByTestId("trades-request").first()).toContainText("Sent by you");
  const trade = await visitor(browser, { mobile: true });
  await trade.page.goto(new URL(/https?:\/\/\S+/.exec(text)![0]).pathname);
  await expect(trade.page.getByTestId("public-job")).toContainText("Roofing");
  // A link to copy, the same each time, for somebody with no account.
  await one.getByTestId("one-copy-link").click();
  const link = (await one.getByTestId("one-link").textContent())!;
  await one.getByTestId("one-copy-link").click();
  await expect(one.getByTestId("one-link")).toHaveText(link);
  await trade.page.goto(new URL(link).pathname);
  await expect(trade.page.getByTestId("public-job")).toContainText("Roofing");
  await expect(trade.page.locator("body")).not.toContainText("ONEPERSON");
});

test("a tradesman sent one job lands on that job once their PIN is in", async ({ admin, browser }) => {
  const job = await createJob(admin, "STRAIGHTTOIT loose slates", { category: "roofing" });
  const trade = await createTradesman(admin, "Rita Roofer", "Rita Roofing", { phone: "07700 900321", trades: ["roofing"] });
  const res = await admin.post(`/api/admin/jobs/${job.id}/outreach/direct`, { data: { to: "tradesman", tradesmanId: trade.id, via: "whatsapp" } });
  expect(res.status(), await res.text()).toBe(201);
  const { result } = (await res.json()) as { result: { whatsapp: string } };
  const text = new URL(result.whatsapp).searchParams.get("text")!;
  const link = new URL(/https?:\/\/\S+/.exec(text)![0]);
  expect(link.searchParams.get("job")).toBe(job.id);
  const { page } = await visitor(browser, { mobile: true });
  await page.goto(link.pathname + link.search);
  await enterPin(page, trade.pin);
  await expect(page.getByTestId("job-detail").getByRole("heading", { name: /STRAIGHTTOIT/ })).toBeVisible({ timeout: 15_000 });
});
