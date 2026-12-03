import path from "node:path";
import { createJob, createTradesman, expect, SEED_MEDIA, test } from "./support/fixtures";

// The admin doing things by hand: adding a job for a customer, entering a price for a
// tradesman, and moving a job through its life.

test("adding a job by hand, with the location picked on the map", async ({ adminPage: page }) => {
  const before = await page.getByTestId("job-row").count();
  await page.getByTestId("add-job").click();
  const form = page.getByTestId("job-editor");
  await expect(form).toBeVisible();

  // Saving an empty form explains what's missing instead of failing silently.
  await form.getByTestId("save-job").click();
  await expect(form.getByText("Pick the type of work")).toBeVisible();
  await expect(form.getByText("Give the job a short title")).toBeVisible();
  await expect(form.getByText("Find the postcode or pick the spot on the map")).toBeVisible();

  await form.getByTestId("upload-input").setInputFiles(path.join(SEED_MEDIA, "fence-panels.jpg"));
  await expect(form.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await form.getByTestId("category-garden").click();
  await form.getByLabel("Title").fill("Replace three fence panels");
  await form.getByLabel("Description").fill("Quoted in person on Monday. Three 6ft panels and one post.");
  await form.getByTestId("timeframe-month").click();
  await form.getByTestId("budget-250-500").click();

  // Out to the map to drop the pin; the form steps aside and keeps everything typed so far.
  await form.getByTestId("pick-on-map").click();
  await expect(form).toBeHidden();
  await expect(page.getByTestId("pick-notice")).toContainText("Click the map where the job is");
  await page.getByTestId("map").click({ position: { x: 900, y: 420 } });
  await expect(page.getByTestId("pick-notice")).toContainText("Piccadilly, Manchester · M1 1AE");
  await page.getByTestId("pick-confirm").click();

  await expect(form).toBeVisible();
  await expect(form.getByLabel("Title")).toHaveValue("Replace three fence panels");
  await expect(form.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1);
  await expect(form.getByTestId("location-set")).toContainText("Pinned in Piccadilly, Manchester");
  await expect(form.getByLabel("Postcode")).toHaveValue("M1 1AE");

  await form.getByLabel("Name").fill("Walter Walkin");
  await form.getByLabel("Phone").fill("07700 900888");
  await form.getByTestId("save-job").click();

  // It lands on the map, selected, with its photo.
  await expect(page.getByTestId("job-row")).toHaveCount(before + 1);
  const row = page.getByTestId("job-row").filter({ hasText: "Replace three fence panels" });
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("job-popup")).toContainText("Replace three fence panels");
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toContainText("Added by you");
  await expect(detail).toContainText("Walter Walkin");
  await expect(detail.locator("img").first()).toBeVisible();
});

test("a postcode typed into the form places the job", async ({ adminPage: page }) => {
  await page.getByTestId("add-job").click();
  const form = page.getByTestId("job-editor");
  await form.getByLabel("Postcode").fill("ls1 4ap");
  await form.getByTestId("postcode-find").click();
  await expect(form.getByTestId("postcode-found")).toHaveText("Little London & Woodhouse, Leeds");
  await expect(form.getByLabel("Postcode")).toHaveValue("LS1 4AP");
  await expect(form.getByLabel("Area shown to tradesmen")).toHaveValue("Little London & Woodhouse, Leeds");

  await form.getByLabel("Postcode").fill("ZZ9 9ZZ");
  await form.getByTestId("postcode-find").click();
  await expect(form.getByText("We couldn't find that postcode.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
});

test("a hidden job is on the admin's map but not the tradesmen's until it's resumed", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Hal Hidden", "Hidden Heating");
  const job = await createJob(admin, "Starts out hidden", { status: "paused" });
  const tradeJobs = async () => ((await (await admin.get(`/api/t/${trade.urlKey}/feed`)).json()) as { jobs: { id: string }[] }).jobs.map((j) => j.id);
  expect(await tradeJobs()).not.toContain(job.id);

  const row = page.getByTestId("job-row").filter({ hasText: "Starts out hidden" });
  await expect(row).toContainText("Paused", { timeout: 15_000 });
  await row.click();
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toContainText("This job is paused, so tradesmen can't see it yet");
  await detail.getByRole("button", { name: "Resume" }).click();
  await expect(detail.getByRole("button", { name: "Pause" })).toBeVisible();
  expect(await tradeJobs()).toContain(job.id);
});

test("entering prices for tradesmen, picking one, changing your mind, then finishing the job", async ({ admin, adminPage: page }) => {
  const cheap = await createTradesman(admin, "Carl Cheap", "Cheap & Cheerful");
  const dear = await createTradesman(admin, "Dora Dear", "Dear Bespoke");
  await createJob(admin, "Job with two prices");

  const row = page.getByTestId("job-row").filter({ hasText: "Job with two prices" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toContainText("No prices yet");

  const enter = async (tradesmanId: string, amount: string) => {
    await detail.getByTestId("add-quote").click();
    // Can't be saved until it's clear who the price is from.
    await expect(detail.getByTestId("quote-submit")).toBeDisabled();
    await detail.getByTestId("quote-tradesman").selectOption(tradesmanId);
    await detail.getByLabel("Your best price").fill(amount);
    await detail.getByTestId("quote-submit").click();
    await expect(detail.getByTestId("quote-form")).toHaveCount(0);
  };
  await enter(dear.id, "420");
  await enter(cheap.id, "310");

  const cards = detail.getByTestId("quote-card");
  await expect(cards).toHaveCount(2);
  // Cheapest first, and flagged.
  await expect(cards.nth(0)).toContainText("Cheap & Cheerful");
  await expect(cards.nth(0)).toContainText("Lowest price");
  await expect(cards.nth(0)).toContainText("Entered by you");
  await expect(cards.nth(1)).toContainText("Dear Bespoke");
  // Each tradesman can only have one price: neither is offered again.
  await detail.getByTestId("add-quote").click();
  await expect(detail.getByTestId("quote-tradesman").locator("option", { hasText: "Cheap & Cheerful" })).toHaveCount(0);
  await detail.getByRole("button", { name: "Cancel" }).first().click();

  // Pick the dearer one (it's the admin's call), then change your mind.
  await cards.nth(1).getByTestId("accept-quote").click();
  await page.getByTestId("confirm-accept").click();
  await expect(cards.filter({ hasText: "Dear Bespoke" })).toHaveAttribute("data-status", "accepted");
  await expect(cards.filter({ hasText: "Cheap & Cheerful" })).toHaveAttribute("data-status", "declined");
  await expect(detail.getByTestId("add-quote")).toHaveCount(0);

  await detail.getByRole("button", { name: "Choose again" }).click();
  await expect(cards.filter({ hasText: "Dear Bespoke" })).toHaveAttribute("data-status", "submitted");
  await cards.filter({ hasText: "Cheap & Cheerful" }).getByTestId("accept-quote").click();
  await page.getByTestId("confirm-accept").click();
  await expect(cards.filter({ hasText: "Cheap & Cheerful" })).toHaveAttribute("data-status", "accepted");

  // It moves to the Awarded tab, and can be marked complete from there.
  await detail.getByRole("button", { name: "Mark complete" }).click();
  await expect(detail).toContainText("Completed by");
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: /Awarded/ }).click();
  await expect(page.getByTestId("job-row").filter({ hasText: "Job with two prices" })).toContainText("Completed");
});

test("editing a job changes it everywhere; archiving and deleting take it away", async ({ admin, adminPage: page }) => {
  await createJob(admin, "Job to be edited");
  const row = page.getByTestId("job-row").filter({ hasText: "Job to be edited" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await page.getByTestId("open-info").click();
  await page.getByTestId("edit-job").click();

  const form = page.getByTestId("job-editor");
  await expect(form.getByLabel("Title")).toHaveValue("Job to be edited");
  await expect(form.getByLabel("Name")).toHaveValue("Edith Testcase");
  await form.getByLabel("Title").fill("Job after editing");
  await form.getByTestId("budget-custom").click();
  await form.getByLabel("From, in pounds").fill("300");
  await form.getByLabel("Up to, in pounds").fill("200");
  await form.getByTestId("save-job").click();
  await expect(form.getByText("The top of the budget is lower than the bottom")).toBeVisible();
  await form.getByLabel("Up to, in pounds").fill("450");
  await form.getByTestId("save-job").click();
  await expect(form).toBeHidden();

  // Saving returns to the job's window, already showing the changes.
  const detail = page.getByTestId("job-detail");
  await expect(detail.getByRole("heading", { name: "Job after editing" })).toBeVisible();
  await expect(detail).toContainText("£300 – £450");
  const edited = page.getByTestId("job-row").filter({ hasText: "Job after editing" });
  await expect(edited).toContainText("£300 – £450");

  // Archive: off the map, kept in the archive.
  await detail.getByRole("button", { name: "Archive" }).click();
  await page.keyboard.press("Escape");
  await expect(edited).toHaveCount(0);
  await page.getByRole("radio", { name: /Archive/ }).click();
  await expect(edited).toHaveCount(1);

  // Delete: gone for good, after a confirmation.
  await edited.click();
  await page.getByTestId("open-info").click();
  await page.getByTestId("delete-job").click();
  await page.getByRole("button", { name: "Delete job" }).click();
  await expect(page.getByTestId("job-detail")).toBeHidden();
  await expect(edited).toHaveCount(0);
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { title: string }[] };
  expect(feed.jobs.some((j) => j.title === "Job after editing")).toBe(false);
});

test("two jobs at the same address share a pin, with a list to pick between them", async ({ admin, adminPage: page }) => {
  // Two customers in one postcode land on exactly the same spot, so no zoom can ever part them.
  const spot = { postcode: "CB2 1TN", town: "Cambridge", areaLabel: "Market, Cambridge", lat: 52.2053, lng: 0.1218 };
  const first = await createJob(admin, "Same spot: boiler service", spot);
  const second = await createJob(admin, "Same spot: radiator leak", spot);

  // From the list, the bubble still opens, hanging off the shared pin.
  const row = page.getByTestId("job-row").filter({ hasText: "Same spot: boiler service" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  const bubble = page.getByTestId("job-popup");
  await expect(bubble).toContainText("Same spot: boiler service");
  const stack = page.locator(`[data-testid="cluster-pin"][data-jobs*="${first.id}"]`);
  await expect(stack).toHaveAttribute("data-count", "2");
  await expect(stack).toHaveAttribute("data-selected", "true");
  await expect(stack).toHaveAccessibleName("2 jobs at the same spot. Choose one.");
  await page.keyboard.press("Escape");
  await expect(bubble).toBeHidden();
  await expect(stack).toHaveAttribute("data-selected", "false");

  // From the map, pressing the shared pin offers both jobs rather than zooming for ever.
  await stack.click();
  const chooser = page.getByTestId("stack-chooser");
  await expect(chooser).toContainText("2 jobs at the same spot");
  await expect(chooser.getByTestId("stack-choice")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(chooser).toBeHidden();

  await stack.click();
  await chooser.locator(`[data-testid="stack-choice"][data-job="${second.id}"]`).click();
  await expect(chooser).toBeHidden();
  await expect(bubble).toContainText("Same spot: radiator leak");
  await bubble.getByTestId("open-info").click();
  await expect(page.getByTestId("job-detail")).toHaveAttribute("data-job", second.id);
});

test("the activity feed records what happened", async ({ admin, adminPage: page }) => {
  await createJob(admin, "Job for the activity feed");
  await page.getByTestId("activity").click();
  await expect(page.getByRole("menuitem").first()).toContainText("You added");
  await expect(page.getByRole("menu")).toContainText("Job for the activity feed");
});

// Last, because it empties the map for anything that runs after it.
test("removing the demo data leaves only what was really added", async ({ admin, adminPage: page }) => {
  await createJob(admin, "A real job that must survive");
  const before = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { title: string; isDemo: boolean }[] };
  expect(before.jobs.filter((j) => j.isDemo).length).toBeGreaterThan(0);

  await page.getByTestId("admin-menu").click();
  await page.getByTestId("remove-demo").click();
  await page.getByRole("button", { name: "Remove demo data" }).click();
  await expect(page.getByText("Demo data removed")).toBeVisible();

  const after = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { title: string; isDemo: boolean }[] };
  expect(after.jobs.filter((j) => j.isDemo)).toHaveLength(0);
  expect(after.jobs.some((j) => j.title === "A real job that must survive")).toBe(true);
  await expect(page.getByTestId("job-row").filter({ hasText: "Leak under the kitchen sink" })).toHaveCount(0);
  await expect(page.getByTestId("job-row").filter({ hasText: "A real job that must survive" })).toHaveCount(1);

  // The option disappears once there is nothing left to remove.
  await page.getByTestId("admin-menu").click();
  await expect(page.getByTestId("remove-demo")).toHaveCount(0);
});
