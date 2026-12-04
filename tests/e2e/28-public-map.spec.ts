import { createJob, expect, test } from "./support/fixtures";

// Anyone can open the public map from the home page: open, real jobs as pins, each with a small preview.

test("the home page's big button opens the public map, and a pin opens a preview with no customer details", async ({ admin, page }) => {
  const job = await createJob(admin, "Public map: fix a dripping tap");
  await page.goto("/");
  await expect(page.getByTestId("account-door")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("door-public-map").click();
  await page.waitForURL("**/map");
  // Jobs at the same rough point share a pin; pressing one with several lists them.
  const pin = page.locator(`[data-testid="public-pin"][data-jobs~="${job.id}"]`);
  await expect(pin).toBeVisible({ timeout: 15_000 });
  // Demo jobs are never on it.
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; isDemo: boolean }[] };
  const demo = feed.jobs.find((j) => j.isDemo);
  if (demo) await expect(page.locator(`[data-testid="public-pin"][data-jobs~="${demo.id}"]`)).toHaveCount(0);
  await pin.click();
  const several = page.locator(`[data-testid="public-spot-job"][data-job="${job.id}"]`);
  if (await page.getByTestId("public-spot").isVisible()) await several.click();
  const card = page.getByTestId("public-card");
  await expect(card).toContainText("Public map: fix a dripping tap");
  await expect(card).toContainText("Somewhere in the shaded area");
  await expect(card.getByTestId("public-card-join")).toHaveAttribute("href", "/");
  // Nothing of the customer's in the page.
  const html = await page.content();
  for (const secret of ["07700 900", "@example.com"]) expect(html).not.toContain(secret);
});
