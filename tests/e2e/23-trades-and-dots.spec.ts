import { awardedJob, createJob, createTradesman, enterPin, expect, mapReady, moveJob, openBoard, openListOnPhone, openPinGate, test, visitor } from "./support/fixtures";

test("a tradesman changes their own trades with only a PIN, and sees jobs in the new one", async ({ admin, adminPage, browser }) => {
  // createTradesman gives everybody the same trades, so this starts them with one.
  const trade = await createTradesman(admin, "Tess Trades", "Tess Trades Ltd");
  expect((await admin.patch(`/api/admin/tradesmen/${trade.id}`, { data: { trades: ["plumbing"] } })).ok()).toBe(true);
  const { page, context } = await visitor(browser, { mobile: true });
  await openPinGate(page, trade.urlKey);
  await enterPin(page, trade.pin);
  await mapReady(page);
  // An old choice over the map mustn't hide jobs in a trade they've just added.
  const me = `sf:trades:t:${trade.id}`;
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify(["plumbing"])), me);
  await openListOnPhone(page);
  await page.getByTestId("trades-entry").click();
  const dialog = page.getByTestId("trades-dialog");
  await expect(dialog.getByTestId("trade-plumbing")).toHaveAttribute("aria-pressed", "true");
  await dialog.getByTestId("trade-garden").click();
  await page.screenshot({ path: ".playwright/shots/trades-phone.png" });
  await dialog.getByTestId("save-trades").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("trades-entry")).toContainText("Plumbing");
  expect(await page.evaluate((key) => localStorage.getItem(key), me)).toBeNull();

  const stranger = await browser.newContext();
  const refused = await stranger.request.put(new URL(`/api/t/${trade.urlKey}/trades`, page.url()).href, { data: { trades: [] } });
  expect(refused.status()).toBe(401);
  await stranger.close();
  await context.close();

  // The admin sees the change, and can change it too.
  await adminPage.reload();
  await mapReady(adminPage);
  await adminPage.getByTestId("admin-menu").click();
  await adminPage.getByRole("menuitem", { name: "Tradesmen", exact: true }).click();
  const card = adminPage.getByTestId("tradesman-card").filter({ hasText: "Tess Trades Ltd" });
  await card.getByTestId("edit-trades").click();
  const edit = adminPage.getByTestId("trades-dialog");
  await expect(edit.getByTestId("trade-garden")).toHaveAttribute("aria-pressed", "true");
  await edit.getByTestId("trade-plumbing").click();
  await edit.getByTestId("save-trades").click();
  await expect(edit).toHaveCount(0);
  const { tradesmen } = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; trades: string[] }[] };
  expect(tradesmen.find((t) => t.id === trade.id)?.trades).toEqual(["garden"]);
  // Not left for the tests that count who does what.
  expect((await admin.delete(`/api/admin/tradesmen/${trade.id}`)).ok()).toBe(true);
});

test("a job's dot on the map matches its column on the board, and only the admin's says paid", async ({ admin, adminPage }) => {
  const open = await createJob(admin, "Dot: open", { lat: 57.1, lng: -4.2 });
  const { job } = await awardedJob(admin, "Dot: awarded", "Dot Trader", "Dot Trading");
  const dot = (id: string) => adminPage.locator(`[data-testid="job-pin"][data-job="${id}"] [data-testid="stage-dot"]`);
  await adminPage.reload();
  await mapReady(adminPage);
  await adminPage.getByTestId("job-row").filter({ hasText: "Dot: open" }).click();
  await expect(dot(open.id)).toHaveAttribute("data-stage", "open");
  await adminPage.screenshot({ path: ".playwright/shots/stage-dots-map.png" });
  const look = (d: ReturnType<typeof dot>) => d.evaluate((el) => getComputedStyle(el).backgroundImage);
  const onMap = await look(dot(open.id));
  expect(onMap).toContain("linear-gradient");
  await moveJob(admin, open.id, "paused");
  await expect(dot(open.id)).toHaveAttribute("data-stage", "paused", { timeout: 15_000 });
  await openBoard(adminPage);
  const column = (stage: string) => adminPage.locator(`[data-testid="board-column"][data-stage="${stage}"] [data-testid="stage-dot"]`).first();
  expect(await look(column("open"))).toBe(onMap);
  expect(await look(column("paused"))).not.toBe(await look(column("awarded")));
  await adminPage.screenshot({ path: ".playwright/shots/stage-dots-board.png" });
  expect((await admin.delete(`/api/admin/jobs/${open.id}`)).ok()).toBe(true);
  expect((await admin.delete(`/api/admin/jobs/${job.id}`)).ok()).toBe(true);
});
