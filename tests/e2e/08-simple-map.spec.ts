import path from "node:path";
import { createJob, createLink, createTradesman, enterPin, expect, mapReady, openPinGate, openWizard, pressUntilApart, test, visitor, withoutWebGL, SEED_MEDIA } from "./support/fixtures";

// The simple map: what a browser with no WebGL gets instead of MapLibre (a remote desktop
// or virtual machine with no graphics card, an embedded preview pane). Same pins, same
// cards, same camera moves, drawn with image tiles. Other tests' jobs are on the map too;
// each test here makes the jobs it relies on.

const zoomOf = async (page: import("@playwright/test").Page) => Number(await page.getByTestId("map").first().getAttribute("data-zoom"));
const pinOf = (page: import("@playwright/test").Page, jobId: string) => page.locator(`[data-testid="job-pin"][data-job="${jobId}"]`);

test("a browser without WebGL gets the simple map, with every job on it", async ({ adminPage: page, context }) => {
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "gl");

  await withoutWebGL(context);
  await page.reload();
  await mapReady(page);
  const map = page.getByTestId("map");
  await expect(map).toHaveAttribute("data-engine", "lite");
  // It rests on a whole zoom level, where image tiles are sharp, has its tiles, and credits them.
  await expect.poll(() => zoomOf(page)).toBeGreaterThanOrEqual(4);
  expect(Number.isInteger(await zoomOf(page))).toBe(true);
  await expect(page.locator(".litemap-tile.is-loaded").first()).toBeAttached();
  await expect(page.locator(".litemap-credit")).toContainText("OpenStreetMap");
  await expect(page.getByText("The map couldn't start")).toHaveCount(0);

  // Between single pins and stacks, every job in the list is on the map.
  const rows = await page.getByTestId("job-row").count();
  await expect
    .poll(async () => {
      const stacked = await page.getByTestId("cluster-pin").evaluateAll((els) => els.reduce((sum, el) => sum + Number((el as HTMLElement).dataset.count), 0));
      return (await page.getByTestId("job-pin").count()) + stacked;
    })
    .toBe(rows);
});

test("the address can force either map", async ({ adminPage: page }) => {
  await page.goto("/admin?map=lite");
  await mapReady(page);
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "lite");
  await page.goto("/admin?map=gl");
  await mapReady(page);
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "gl");
});

test("on the simple map a pin opens its bubble and the big window, and a stack parts when pressed", async ({ adminPage: page, admin, context }) => {
  // Two jobs a mile apart, a long way from anything else: stacked from a distance, separate close up.
  const first = await createJob(admin, "Simple map: gutter", { lat: 57.1497, lng: -2.0943, town: "Aberdeen", areaLabel: "City centre, Aberdeen", postcode: "AB10 1AB" });
  const second = await createJob(admin, "Simple map: fence", { lat: 57.1601, lng: -2.1203, town: "Aberdeen", areaLabel: "Rosemount, Aberdeen", postcode: "AB25 1AB" });
  await withoutWebGL(context);
  await page.reload();
  await mapReady(page);
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "lite");

  const stack = page.locator(`[data-testid="cluster-pin"][data-jobs~="${first.id}"]`);
  await expect(stack).toBeVisible();
  await expect(stack).toHaveAttribute("data-jobs", new RegExp(second.id));
  const far = await zoomOf(page);

  // Pressing the stack zooms in, by whole levels, until the two stand apart.
  await pressUntilApart(stack);
  await expect(pinOf(page, first.id)).toBeVisible();
  await expect(pinOf(page, second.id)).toBeVisible();
  const near = await zoomOf(page);
  expect(near).toBeGreaterThan(far);
  expect(Number.isInteger(near)).toBe(true);

  // A pin: bubble, then the big window, then back out one Escape at a time.
  await pinOf(page, first.id).click();
  const popup = page.getByTestId("job-popup");
  await expect(popup).toContainText("Simple map: gutter");
  await popup.getByTestId("open-info").click();
  await expect(page.getByTestId("job-detail")).toContainText("City centre, Aberdeen");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("job-detail")).toHaveCount(0);
  await expect(popup).toBeVisible();

  // Picking the other job from the list, with this one's bubble open, swaps the bubble for that job's.
  await page.getByTestId("job-row").filter({ hasText: "Simple map: fence" }).click();
  await expect(popup.filter({ hasText: "Simple map: fence" })).toBeVisible();
  await expect(popup.filter({ hasText: "Simple map: gutter" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
});

test("the simple map zooms a level at a time, drags, and tells a drag from a click", async ({ adminPage: page, admin, context }) => {
  const job = await createJob(admin, "Simple map: drag me", { lat: 52.6309, lng: 1.2974, town: "Norwich", areaLabel: "City centre, Norwich", postcode: "NR1 1AA" });
  await withoutWebGL(context);
  await page.reload();
  await mapReady(page);

  const start = await zoomOf(page);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(() => zoomOf(page)).toBe(start + 1);
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await expect.poll(() => zoomOf(page)).toBe(start);

  // The wheel goes in towards the pointer: the pin under it stays under it. (Picking the job
  // from the list may itself zoom in, to stand it clear of its neighbours.)
  await page.getByTestId("job-row").filter({ hasText: "Simple map: drag me" }).click();
  await expect(page.getByTestId("job-popup")).toContainText("Simple map: drag me");
  const pin = pinOf(page, job.id);
  await expect(pin).toBeVisible();
  const picked = await zoomOf(page);
  const foot = async () => {
    const box = (await pin.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height };
  };
  const before = await foot();
  await page.mouse.move(before.x, before.y);
  await page.mouse.wheel(0, -120);
  await expect.poll(() => zoomOf(page)).toBe(picked + 1);
  const zoomed = await foot();
  // Zooming about the middle of the screen instead would have thrown it hundreds of pixels.
  expect(Math.abs(zoomed.x - before.x)).toBeLessThan(12);
  expect(Math.abs(zoomed.y - before.y)).toBeLessThan(12);

  // Dragging moves everything, and the click that ends the drag doesn't close the bubble...
  await page.mouse.move(700, 760);
  await page.mouse.down();
  await page.mouse.move(640, 730, { steps: 5 });
  await page.mouse.move(560, 700, { steps: 5 });
  await page.waitForTimeout(250); // hold still, so letting go doesn't flick the map onwards
  await page.mouse.up();
  const dragged = await foot();
  expect(dragged.x - zoomed.x).toBeLessThan(-110);
  expect(dragged.x - zoomed.x).toBeGreaterThan(-150);
  expect(dragged.y - zoomed.y).toBeLessThan(-40);
  await expect(page.getByTestId("job-popup")).toBeVisible();

  // ...but a plain click on the map does.
  await page.getByTestId("map").click({ position: { x: 700, y: 840 } });
  await expect(page.getByTestId("job-popup")).toHaveCount(0);

  // "Show all jobs" pulls back out to a whole level again.
  await page.getByRole("button", { name: "Show all jobs" }).click();
  await expect.poll(() => zoomOf(page)).toBeLessThanOrEqual(start);
  expect(Number.isInteger(await zoomOf(page))).toBe(true);
});

test("the admin can drop a new job's pin on the simple map", async ({ adminPage: page, context }) => {
  await withoutWebGL(context);
  await page.reload();
  await mapReady(page);

  await page.getByTestId("add-job").click();
  const form = page.getByTestId("job-editor");
  await form.getByTestId("pick-on-map").click();
  await expect(page.getByTestId("pick-notice")).toContainText("Click the map where the job is");
  await page.getByTestId("map").click({ position: { x: 900, y: 420 } });
  await expect(page.getByTestId("pick-notice")).toContainText("Piccadilly, Manchester · M1 1AE");
  await page.getByTestId("pick-confirm").click();
  await expect(form.getByTestId("location-set")).toContainText("Pinned in Piccadilly, Manchester");
});

test("a customer without WebGL can still drop and drag the pin for their job", async ({ admin, browser }) => {
  const link = await createLink(admin, "Sim Plemap");
  const { page, context } = await visitor(browser, { mobile: true });
  await withoutWebGL(context);
  await openWizard(page, link.token);
  await page.getByTestId("category-plumbing").click();
  await page.getByLabel("Give it a short title").fill("Fix a dripping tap");
  await page.getByLabel("Describe the job").fill("Kitchen mixer tap drips all night. Has done for a month.");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("upload-input").setInputFiles(path.join(SEED_MEDIA, "fuse-board.jpg"));
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId("wizard-next").click();

  // The postcode service is down for this one, so the pin goes on by hand.
  await page.getByLabel("Postcode of the property").fill("DN1 1DN");
  await page.getByTestId("postcode-find").click();
  const picker = page.getByTestId("location-picker");
  await expect(picker).toContainText("Tap the map to drop a pin");
  await mapReady(page);
  await expect(picker.getByTestId("map")).toHaveAttribute("data-engine", "lite");
  await picker.getByTestId("map").click({ position: { x: 190, y: 150 } });
  const pin = page.getByTestId("location-pin");
  await expect(pin).toBeVisible();

  const saved = () => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? "{}") as { lat?: number; lng?: number }, `sf:draft:${link.token}`);
  await expect.poll(async () => typeof (await saved()).lat).toBe("number");
  const dropped = await saved();

  // Dragging the pin moves the job, not the map.
  const box = (await pin.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 24, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await saved()).lng).not.toBe(dropped.lng);
  const moved = await saved();
  expect(moved.lng!).toBeGreaterThan(dropped.lng!);
  expect(moved.lat!).toBeLessThan(dropped.lat!);
  await context.close();
});

test("a tradesman on the simple map sees the shaded area an approximate pin stands for", async ({ admin, browser }) => {
  const tradesman = await createTradesman(admin, "Lita Mapp", "Mapp Plumbing");
  const job = await createJob(admin, "Simple map: where is it", { lat: 51.4545, lng: -2.5879, town: "Bristol", areaLabel: "City centre, Bristol", postcode: "BS1 1AA" });
  const { page, context } = await visitor(browser);
  await withoutWebGL(context);
  await openPinGate(page, tradesman.urlKey);
  await enterPin(page, tradesman.pin);
  await mapReady(page);
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "lite");

  const area = page.locator(".litemap-area");
  await expect(area).toBeHidden();
  await page.getByTestId("job-row").filter({ hasText: "Simple map: where is it" }).click();
  await expect(page.getByTestId("job-popup")).toContainText("Simple map: where is it");
  await expect(area).toBeAttached();
  await expect(area).not.toHaveAttribute("hidden", "");

  // The circle covers the same ground however far in you are, so each level in doubles it on screen.
  const width = () => area.evaluate((el) => parseFloat((el as HTMLElement).style.width));
  const far = await width();
  const zoom = await zoomOf(page);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(() => zoomOf(page)).toBe(zoom + 1);
  expect((await width()) / far).toBeCloseTo(2, 1);
  // And it is drawn round the pin they were shown, which is not the real address.
  await expect(pinOf(page, job.id)).toBeVisible();
  await context.close();
});

test("people go on the simple map as well: the finder's pins, and a card on the one that is pressed", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Simon Simple", "Simple Map Sparks", { trades: ["electrical"], basePostcode: "PR2 3SH", phone: "07700 900348" });
  await page.goto("/admin?map=lite");
  await mapReady(page);
  await expect(page.getByTestId("map")).toHaveAttribute("data-engine", "lite");
  await page.getByTestId("mode-tradesman").click();
  await page.getByTestId("preview-who").click();
  const finder = page.getByTestId("finder");
  await finder.getByTestId("finder-search").fill("simple map sparks");
  await expect(finder.getByTestId("finder-row")).toHaveCount(1);
  // Jobs step aside, and the one person found has the map to themselves.
  await expect(page.getByTestId("job-pin")).toHaveCount(0);
  const pin = page.locator(`[data-testid="person-pin"][data-person="t:${trade.id}"]`);
  await expect(pin).toBeVisible();
  await expect(page.locator('[data-testid="person-pin"], [data-testid="people-stack"]')).toHaveCount(1);
  await pin.click();
  await expect(page.getByTestId("person-card")).toContainText("Simple Map Sparks");
  await page.getByTestId("person-choose").click();
  await expect(finder).toHaveCount(0);
  await expect(page.getByTestId("preview-who")).toContainText("Simple Map Sparks");
  // And the jobs are back, as that tradesman sees them: none are for their trade, and one press shows the rest.
  await page.getByRole("button", { name: "Show all trades" }).click();
  await expect(page.getByTestId("job-row").first()).toBeVisible();
});
