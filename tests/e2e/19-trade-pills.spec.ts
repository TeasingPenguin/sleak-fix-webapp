import { addPrice, createJob, createTradesman, enterPin, expect, mapReady, openPinGate, test, visitor } from "./support/fixtures";

// A tradesman starts with only their own trades ticked, can tick any others, and finds them as they left them.

for (const mobile of [false, true]) {
  test(`a tradesman starts on their own trades and their choice is remembered (${mobile ? "phone" : "desktop"})`, async ({ admin, browser }) => {
    const tag = mobile ? "phone" : "desktop";
    const trade = await createTradesman(admin, `Rory ${tag}`, "Rory Roofing", { trades: ["roofing"] });
    await createJob(admin, `Pills ${tag}: roof`, { category: "roofing" });
    const priced = await createJob(admin, `Pills ${tag}: floor`, { category: "flooring" });
    await addPrice(admin, priced.id, trade.id, 10000);

    const { page, context } = await visitor(browser, { mobile });
    await openPinGate(page, trade.urlKey);
    await enterPin(page, trade.pin);
    await mapReady(page);
    const pills = page.getByRole("group", { name: "Filter by trade" });
    const pill = (name: string) => pills.getByRole("checkbox", { name: new RegExp(`^${name}`) });
    const box = page.getByTestId("trade-picker");
    const openBox = () => (mobile ? box.tap() : box.click());
    const press = (name: string) => (mobile ? pill(name).tap() : pill(name).click());
    const row = (title: string) => page.getByTestId("job-row").filter({ hasText: `Pills ${tag}: ${title}` });

    // Shut to begin with, saying what is ticked, and all of it on the screen.
    await expect(pills).toHaveCount(0);
    await expect(page.getByTestId("trades-chosen")).toHaveText("Roofing");
    const at = (await box.boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await openBox();
    await expect(pills.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await expect(pill("Roofing")).toBeChecked();
    await expect(pills.getByRole("checkbox")).toHaveCount(14);
    expect((await pill("Roofing").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(row("roof")).toHaveCount(1);
    await expect(row("floor")).toHaveCount(0);
    await expect(page.getByTestId("job-pin").or(page.getByTestId("cluster-pin")).first()).toBeInViewport();
    await page.screenshot({ path: `.playwright/shots/pills-${tag}.png` });

    await press("Flooring");
    await expect(row("floor")).toHaveCount(1);
    await page.reload();
    await mapReady(page);
    await expect(page.getByTestId("trades-chosen")).toHaveText("2 selected");
    await openBox();
    await expect(pills.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await expect(row("floor")).toHaveCount(1);

    await press("All");
    await expect(pills.getByRole("checkbox", { checked: true })).toHaveCount(14);
    await page.reload();
    await mapReady(page);
    await expect(page.getByTestId("trades-chosen")).toHaveText("All");
    await openBox();
    await expect(pill("All")).toBeChecked();

    if (!mobile) {
      // Their own prices are never hidden, whatever is ticked.
      await press("All");
      await expect(page.getByTestId("job-row")).toHaveCount(0);
      await page.getByRole("button", { name: "Done" }).click();
      await expect(pills).toHaveCount(0);
      await page.getByRole("radio", { name: /My prices/ }).click();
      await expect(box).toHaveCount(0);
      await expect(row("floor")).toHaveCount(1);
    }
    await context.close();
  });
}
