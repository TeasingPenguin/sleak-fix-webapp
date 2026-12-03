import { expect, mapReady, PASSCODE, pressUntilApart, test } from "./support/fixtures";

// Runs first, against the untouched demo data: one job each in London, Blackpool,
// Manchester and Leeds, and two in Liverpool.

test.describe("signing in", () => {
  test("the map is behind a passcode", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId("login-form")).toBeVisible();
    const form = page.getByTestId("login-form");
    await expect(form).toHaveAttribute("data-ready", "true");

    await page.getByRole("button", { name: "Open the map" }).click();
    await expect(form.getByRole("alert")).toHaveText("Enter the passcode");

    await page.getByLabel("Passcode").fill("000000");
    await page.getByRole("button", { name: "Open the map" }).click();
    await expect(form.getByRole("alert")).toHaveText("That passcode isn't right.");
    await expect(page.getByLabel("Passcode")).toHaveValue("");
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByLabel("Passcode").fill(PASSCODE);
    await page.getByRole("button", { name: "Open the map" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await mapReady(page);
  });

  test("signing out closes the map and the API", async ({ adminPage: page, context }) => {
    expect((await context.request.get("/api/admin/feed")).status()).toBe(200);
    await page.getByTestId("admin-menu").click();
    await page.getByTestId("sign-out").click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId("login-form")).toBeVisible();
    expect((await context.request.get("/api/admin/feed")).status()).toBe(401);
  });

  test("someone already signed in skips the login page, and the old address still gets there", async ({ adminPage: page }) => {
    await page.goto("/login");
    await expect(page).toHaveURL(/\/admin$/);
    await mapReady(page);
  });

  test("the home page is for tradesmen and customers, with a small way to the admin's sign-in", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("account-door")).toHaveAttribute("data-ready", "true");
    await expect(page.getByTestId("door-open-tradesman")).toBeVisible();
    await expect(page.getByTestId("door-open-customer")).toBeVisible();
    await page.getByRole("link", { name: "Admin sign in" }).click();
    await expect(page.getByTestId("login-form")).toBeVisible();
  });
});

test.describe("the map of jobs", () => {
  test("shows the six demo jobs in the right towns", async ({ adminPage: page }) => {
    const rows = page.getByTestId("job-row");
    await expect(rows).toHaveCount(6);
    const text = (await rows.allInnerTexts()).join("\n");
    for (const town of ["Clapham, London", "Bispham, Blackpool", "Chorlton, Manchester", "Headingley, Leeds", "Allerton, Liverpool", "Anfield, Liverpool"]) {
      expect(text).toContain(town);
    }
  });

  test("every job is on the map, with the two Liverpool ones stacked until you zoom in", async ({ adminPage: page }) => {
    const pins = page.getByTestId("job-pin");
    const stacks = page.getByTestId("cluster-pin");
    await expect(stacks.first()).toBeVisible();

    // Between single pins and stacks, all six are accounted for (once the opening move has settled).
    await expect
      .poll(async () => {
        const stacked = await stacks.evaluateAll((els) => els.reduce((sum, el) => sum + Number((el as HTMLElement).dataset.count), 0));
        return (await pins.count()) + stacked;
      })
      .toBe(6);
    // The Liverpool pair is close enough to share a stack at this distance.
    await expect(page.getByRole("button", { name: /jobs close together/ }).first()).toBeVisible();

    // Pressing a stack zooms in until its jobs separate.
    await pressUntilApart(stacks);
    await expect(pins).toHaveCount(6);
  });

  test("the zoom buttons zoom, and 'show all' brings everything back", async ({ adminPage: page }) => {
    const stacks = page.getByTestId("cluster-pin");
    await expect(stacks).not.toHaveCount(0);
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect(stacks).toHaveCount(0);
    await page.getByRole("button", { name: "Show all jobs" }).click();
    await expect(stacks).not.toHaveCount(0);
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
    await expect(stacks).not.toHaveCount(0);
  });

  test("clicking a pin opens a bubble, and Open info opens the whole job", async ({ adminPage: page }) => {
    const pin = page.getByTestId("job-pin").first();
    const jobId = await pin.getAttribute("data-job");
    await pin.click();

    const bubble = page.getByTestId("job-popup");
    await expect(bubble).toBeVisible();
    await expect(pin).toHaveAttribute("data-state", "selected");
    await expect(bubble.getByText("Budget")).toBeVisible();

    await bubble.getByTestId("open-info").click();
    const detail = page.getByTestId("job-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toHaveAttribute("data-job", jobId as string);
    await expect(detail.getByRole("heading", { name: "The job" })).toBeVisible();
    await expect(detail.getByRole("heading", { name: "Customer" })).toBeVisible();

    // Escape closes the window first, then the bubble.
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(bubble).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bubble).toBeHidden();
    await expect(pin).toHaveAttribute("data-state", "idle");
  });

  test("clicking the same pin again, or the empty map, closes the bubble", async ({ adminPage: page }) => {
    const pin = page.getByTestId("job-pin").first();
    await pin.click();
    await expect(page.getByTestId("job-popup")).toBeVisible();
    await pin.click();
    await expect(page.getByTestId("job-popup")).toBeHidden();

    await pin.click();
    await expect(page.getByTestId("job-popup")).toBeVisible();
    // The bottom-right of the map is open sea, clear of pins and panels.
    await page.getByTestId("map").click({ position: { x: 1150, y: 640 } });
    await expect(page.getByTestId("job-popup")).toBeHidden();
  });

  test("picking a job from the list finds it on the map, even inside a stack", async ({ adminPage: page }) => {
    const row = page.getByTestId("job-row").filter({ hasText: "Anfield, Liverpool" });
    const jobId = await row.getAttribute("data-job");
    await row.click();
    const pin = page.locator(`[data-testid="job-pin"][data-job="${jobId}"]`);
    await expect(pin).toHaveAttribute("data-state", "selected");
    await expect(page.getByTestId("job-popup")).toContainText("Repair and repaint front garden fence");
    await expect(row).toHaveAttribute("aria-pressed", "true");
  });

  test("the gallery steps through a job's photos and plays its video", async ({ adminPage: page }) => {
    await page.getByTestId("job-row").filter({ hasText: "Patio and driveway jet wash" }).click();
    await page.getByTestId("open-info").click();
    const detail = page.getByTestId("job-detail");
    await expect(detail.getByText("1 / 3")).toBeVisible();
    await detail.getByRole("tab", { name: "Photo 2" }).click();
    await expect(detail.getByText("2 / 3")).toBeVisible();
    await detail.getByRole("tab", { name: "Video 3" }).click();
    await expect(detail.getByText("3 / 3")).toBeVisible();
    const video = detail.locator("video");
    await expect(video).toBeVisible();
    // The browser can seek in it, which needs the server to honour byte ranges.
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    expect(await video.evaluate((v: HTMLVideoElement) => Math.round(v.duration))).toBe(6);
  });
});

test.describe("finding jobs", () => {
  test("trade chips filter the list and the map together", async ({ adminPage: page }) => {
    await expect(page.getByTestId("job-row")).toHaveCount(6);
    const chips = page.getByRole("group", { name: "Filter by trade" });
    await page.getByTestId("trade-picker").click();
    const all = chips.getByRole("checkbox", { name: /^All/ });
    await expect(all).toBeChecked();
    await expect(chips.getByRole("checkbox", { checked: true })).toHaveCount(14);
    // Pressing All again unticks everything, which is the quick way to one trade.
    await all.click();
    await expect(chips.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expect(page.getByText("No jobs for the trades ticked")).toBeVisible();
    await chips.getByRole("checkbox", { name: /Plumbing/ }).click();
    await expect(page.getByTestId("job-row")).toHaveCount(1);
    await expect(page.getByTestId("job-pin")).toHaveCount(1);
    await expect(page.getByTestId("cluster-pin")).toHaveCount(0);
    await chips.getByRole("checkbox", { name: /Roofing/ }).click();
    await expect(page.getByTestId("job-row")).toHaveCount(2);
    await page.reload();
    await expect(page.getByTestId("job-row")).toHaveCount(2);
    await expect(page.getByTestId("trades-chosen")).toHaveText("2 selected");
    await page.getByTestId("trade-picker").click();
    await all.click();
    await expect(chips.getByRole("checkbox", { checked: true })).toHaveCount(14);
    await expect(page.getByTestId("job-row")).toHaveCount(6);
  });

  test("search matches titles, areas and customers, and says so when nothing matches", async ({ adminPage: page }) => {
    const search = page.getByPlaceholder("Search jobs, areas, postcodes");
    await search.fill("leeds");
    await expect(page.getByTestId("job-row")).toHaveCount(1);
    await search.fill("priya");
    await expect(page.getByTestId("job-row")).toHaveCount(1);
    await expect(page.getByTestId("job-row")).toContainText("Leak under the kitchen sink");
    await search.fill("zzzz");
    await expect(page.getByText("Nothing matches")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByTestId("job-row")).toHaveCount(6);
  });

  test("the Awarded and Archive tabs start empty", async ({ adminPage: page }) => {
    await page.getByRole("radio", { name: /Awarded/ }).click();
    await expect(page.getByText("Nothing awarded yet")).toBeVisible();
    await expect(page.getByTestId("job-pin")).toHaveCount(0);
    await page.getByRole("radio", { name: /Archive/ }).click();
    await expect(page.getByText("The archive is empty")).toBeVisible();
  });
});

test.describe("with animation on", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("hovering a pin previews the job and moving away dismisses it", async ({ adminPage: page }) => {
    const pin = page.getByTestId("job-pin").first();
    await expect(pin).toBeVisible();
    // Let the opening camera move finish so the pin is where the mouse is aimed.
    await page.waitForTimeout(2600);
    await pin.hover();
    const card = page.getByTestId("hover-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText(/£/);
    await expect(pin).toHaveAttribute("data-state", "hover");

    await page.mouse.move(1150, 640);
    await expect(card).toHaveCount(0);
    await expect(pin).toHaveAttribute("data-state", "idle");
  });

  test("hovering a job in the list lights up its pin", async ({ adminPage: page }) => {
    await page.waitForTimeout(2600);
    const row = page.getByTestId("job-row").filter({ hasText: "Headingley, Leeds" });
    const jobId = await row.getAttribute("data-job");
    await row.hover();
    await expect(page.locator(`[data-testid="job-pin"][data-job="${jobId}"]`)).toHaveAttribute("data-state", "hover");
    await expect(page.getByTestId("hover-card")).toContainText("Roof moss removal");
  });
});
