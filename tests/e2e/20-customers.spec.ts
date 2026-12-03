import { addPrice, createJob, createTradesman, expect, mapReady, PASSCODE, test, visitor } from "./support/fixtures";

// Finding a tradesman or a customer under Links & tradesmen, and seeing all their jobs as a list or on the map.

for (const mobile of [false, true]) {
  test(`customers and tradesmen can be searched, and their jobs seen together (${mobile ? "phone" : "desktop"})`, async ({ admin, browser }) => {
    const tag = mobile ? "Phone" : "Desk";
    const person = { customerName: `Wilma ${tag}`, customerPhone: mobile ? "07700 900871" : "07700 900872", customerEmail: "" };
    const one = await createJob(admin, `${tag} one`, { ...person, category: "roofing" });
    await createJob(admin, `${tag} two`, { ...person, category: "flooring", town: "Lancaster", status: "paused" });
    await createJob(admin, `${tag} other`, { customerName: `Wilbur ${tag}`, customerPhone: "", customerEmail: "", category: "roofing" });
    const trade = await createTradesman(admin, `Zed ${tag}`, `Zebra ${tag}`, { trades: ["roofing"] });
    await addPrice(admin, one.id, trade.id, 10000);

    const { page, context } = await visitor(browser, { mobile });
    await page.request.post("/api/admin/login", { data: { passcode: PASSCODE } });
    await page.goto("/admin");
    await mapReady(page);
    await page.getByTestId("admin-menu").click();
    await page.getByTestId("menu-customers").click();
    const drawer = page.getByTestId("links-drawer");
    const sections = drawer.getByRole("radiogroup", { name: "Section" });
    await expect(sections.getByRole("radio")).toHaveText(["Links", "Tradesmen", "Customers", "Invoices", "Accounts"]);
    if (mobile) {
      // The narrowest phones still have all five in sight.
      await page.setViewportSize({ width: 360, height: 740 });
      const box = (await sections.boundingBox())!;
      const end = (await sections.getByRole("radio").last().boundingBox())!;
      expect(end.x + end.width).toBeLessThanOrEqual(box.x + box.width);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      await page.setViewportSize({ width: 390, height: 844 });
    }
    const last = (await sections.getByRole("radio").last().boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(page.viewportSize()!.width);

    // Every letter narrows it. Two jobs with one mobile are one customer.
    const cards = drawer.getByTestId("customer-card");
    await drawer.getByTestId("find-search").click();
    await expect(drawer.getByTestId("find-input")).toBeFocused();
    await page.keyboard.type("wil");
    await expect(cards.filter({ hasText: tag })).toHaveCount(2);
    await page.keyboard.type(`ma ${tag}`);
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("2 jobs");

    await drawer.getByTestId("find-area").click();
    const areas = drawer.getByRole("group", { name: "Filter by area" });
    await areas.getByRole("checkbox", { name: /Lancaster/ }).click();
    await expect(cards).toHaveCount(1);
    await drawer.getByTestId("find-input").fill("wilbur");
    await expect(cards).toHaveCount(0);
    await drawer.getByTestId("find-input").fill(`wilma ${tag}`);
    await page.screenshot({ path: `.playwright/shots/customers-${tag}.png` });

    // Both jobs, whatever their trade or stage, then the same two on the map.
    await cards.getByTestId("person-jobs").click();
    const jobs = page.getByTestId("person-jobs-dialog");
    await expect(jobs.getByTestId("job-row")).toHaveCount(2);
    await page.screenshot({ path: `.playwright/shots/person-jobs-${tag}.png` });
    await jobs.getByTestId("person-jobs-map").click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId("focus-note")).toContainText(`Wilma ${tag}`);
    await expect(page.getByTestId("job-row")).toHaveCount(2);
    await page.screenshot({ path: `.playwright/shots/focus-${tag}.png` });
    await page.getByRole("button", { name: "Back to all jobs" }).click();
    await expect(page.getByTestId("focus-note")).toHaveCount(0);
    await expect(page.getByTestId("trade-picker")).toBeVisible();

    // A tradesman: what they've priced, what they could price, and a job opened from the list.
    await page.getByTestId("admin-menu").click();
    await page.getByRole("menuitem", { name: "Tradesmen", exact: true }).click();
    await drawer.getByTestId("find-search").click();
    await drawer.getByTestId("find-input").fill(`zebra ${tag}`);
    await expect(drawer.getByTestId("tradesman-card")).toHaveCount(1);
    await drawer.getByTestId("person-jobs").click();
    await expect(jobs).toContainText("They haven't been given a job yet.");
    await jobs.getByRole("radio", { name: /Open in their trade/ }).click();
    await expect(jobs.getByTestId("job-row").filter({ hasText: `${tag} other` })).toHaveCount(1);
    await expect(jobs.getByTestId("job-row").filter({ hasText: `${tag} one` })).toHaveCount(0);
    await jobs.getByRole("radio", { name: /Priced/ }).click();
    await expect(jobs.getByTestId("job-row")).toHaveCount(1);
    await jobs.getByTestId("job-row").click();
    await expect(page.getByTestId("job-detail")).toContainText(`${tag} one`);
    await context.close();
  });
}
