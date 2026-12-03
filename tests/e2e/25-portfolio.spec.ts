import { readFileSync } from "node:fs";
import path from "node:path";
import { addPrice, createJob, createTradesman, expect, mapReady, SEED_MEDIA, test, visitor } from "./support/fixtures";

// A tradesman's portfolio: nothing goes up until the box is ticked, the admin looks at each photo,
// and a customer looks through the passed ones beside the price without learning whose they are.

test("photos go into a portfolio only once the box is ticked, and a customer sees the passed ones beside the price", async ({ admin, adminPage: a, browser }) => {
  const trade = await createTradesman(admin, "Polly Portfolio", "Portfolio Painting");
  const photo = readFileSync(path.join(SEED_MEDIA, "leak-tap.jpg"));

  // Without the box ticked, nothing is read, whoever sends it.
  const refused = await admin.put(`/api/t/${trade.urlKey}/profile/portfolio`, { data: photo, headers: { "content-type": "image/jpeg" } });
  expect(refused.status()).toBe(400);

  await a.goto("/admin");
  await a.getByTestId("open-links").click();
  await a.getByTestId("tab-tradesmen").click();
  await a.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`).getByTestId("profile-details").click();
  const section = a.getByTestId("profile-dialog").getByTestId("profile-portfolio");
  await expect(section.getByTestId("portfolio-warning")).toContainText("No personal information");
  await expect(section.getByTestId("portfolio-add")).toBeDisabled();
  await section.getByTestId("portfolio-agree").check();
  await expect(section.getByTestId("portfolio-add")).toBeEnabled();
  await section.getByTestId("portfolio-input").setInputFiles([path.join(SEED_MEDIA, "leak-tap.jpg"), path.join(SEED_MEDIA, "fuse-board.jpg")]);
  await expect(section.getByTestId("portfolio-item")).toHaveCount(2);
  // What the admin adds is passed already, and the box has to be ticked again for the next lot.
  await expect(section.getByTestId("portfolio-item").first()).toHaveAttribute("data-state", "yes");
  await expect(section.getByTestId("portfolio-agree")).not.toBeChecked();
  // One is turned down, with a reason.
  await section.getByTestId("portfolio-no").nth(1).click();
  await section.getByTestId("portfolio-reason").fill("There's a name on the board");
  await section.getByTestId("portfolio-no-send").click();
  await expect(section.getByTestId("portfolio-item").nth(1)).toHaveAttribute("data-state", "no");

  const job = await createJob(admin, "PORTFOLIOJOB hallway");
  await addPrice(admin, job.id, trade.id, 30000);
  const res = await admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} });
  const { token } = (await res.json()) as { token: string };
  const { page } = await visitor(browser);
  await page.goto(`/c/${token}`);
  await mapReady(page);
  const option = page.getByTestId("tracker").getByTestId("price-option").first();
  await expect(option.getByTestId("portfolio-open")).toHaveText("See their work (1)");
  await option.getByTestId("portfolio-open").click();
  const gallery = page.getByTestId("portfolio-gallery");
  await expect(gallery).toContainText("P's work");
  await expect(gallery).not.toContainText("Portfolio Painting");
  const src = (await gallery.locator("img").first().getAttribute("src"))!;
  expect(src).toContain(`/api/c/${token}/prices/`);
  expect(src).not.toContain(trade.urlKey);
  await expect.poll(() => gallery.locator("img").first().evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
});
