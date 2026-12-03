import { expect, test } from "./support/fixtures";

// The pill at the top of the admin's map: the same map as a tradesman, or a customer, sees it.

test("the tradesman view hides the customer and offers a price form", async ({ adminPage: page }) => {
  await page.getByTestId("mode-tradesman").click();
  await expect(page.getByTestId("preview-banner")).toContainText("exactly what");
  // They start on their own trades, and can see the rest.
  await expect(page.getByTestId("job-row")).toHaveCount(1);
  await page.getByTestId("trade-picker").click();
  await page.getByRole("group", { name: "Filter by trade" }).getByRole("checkbox", { name: /^All/ }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("job-row")).toHaveCount(6);
  await expect(page.getByTestId("job-row").first()).toContainText(/Not priced yet|Your price/);

  await page.getByTestId("job-row").filter({ hasText: "Replace old fuse board" }).click();
  await page.getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail.getByRole("heading", { name: "Send your best price" })).toBeVisible();
  await expect(detail.getByText("The pin shows the rough area")).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Customer" })).toHaveCount(0);

  // Nothing that identifies the customer is anywhere on the page.
  const body = await page.locator("body").innerText();
  for (const secret of ["Mark Turner", "07700 900185", "67 Demo Road", "L18 9SQ"]) expect(body).not.toContain(secret);
});

test("you can switch which tradesman you are looking as", async ({ adminPage: page }) => {
  await page.getByTestId("mode-tradesman").click();
  await page.getByTestId("preview-who").click();
  await page.getByTestId("finder-row").filter({ hasText: "Rahman Electrical" }).click();
  await expect(page.getByTestId("finder")).toHaveCount(0);
  await expect(page.getByTestId("preview-who")).toContainText("Rahman Electrical");
  // Aisha has priced the fuse board, so her list says so.
  await expect(page.getByTestId("job-row").filter({ hasText: "Replace old fuse board" })).toContainText("Your price · £580");
  await page.getByRole("radio", { name: /My prices/ }).click();
  await expect(page.getByTestId("job-row")).toHaveCount(1);
});

test("the customer view shows one job, its progress, and each price with the margin already in it", async ({ adminPage: page }) => {
  await page.getByTestId("mode-customer").click();
  await expect(page.getByTestId("preview-banner")).toContainText("only their own job");
  const tracker = page.getByTestId("tracker");
  await expect(tracker).toBeVisible();
  await expect(tracker.getByTestId("timeline")).toContainText("Prices coming in");
  await expect(page.getByTestId("job-pin")).toHaveCount(1);
  await expect(page.getByTestId("cluster-pin")).toHaveCount(0);

  // Two prices are in on Priya's leak: £95 and £120 to the tradesmen, so £133 and £168 to her.
  await expect(tracker.getByTestId("price-option")).toHaveCount(2);
  await expect(tracker.getByTestId("option-price")).toHaveText(["£133", "£168"]);
  const body = await page.locator("body").innerText();
  expect(body).toContain("2 prices are in. Accept the one that suits you");
  // She is never told what a tradesman is paid, or who they are.
  for (const hidden of ["£95", "£120", "Hartley", "Dobson"]) expect(body).not.toContain(hidden);
});

test("switching back to admin restores everything", async ({ adminPage: page }) => {
  await page.getByTestId("mode-customer").click();
  await expect(page.getByTestId("tracker")).toBeVisible();
  await page.getByTestId("mode-admin").click();
  await expect(page.getByTestId("preview-banner")).toHaveCount(0);
  await expect(page.getByTestId("job-row")).toHaveCount(6);
  await expect(page.getByTestId("job-row").first()).toContainText(/price|No prices yet/);
});

test("a price entered from the tradesman view is saved for them and marked as entered by the admin", async ({ adminPage: page }) => {
  await page.getByTestId("mode-tradesman").click();
  await page.getByTestId("preview-who").click();
  await page.getByTestId("finder-row").filter({ hasText: "MK Decorating" }).click();
  await page.getByTestId("job-row").filter({ hasText: "Repaint lounge and hallway" }).click();
  await page.getByTestId("open-info").click();

  const detail = page.getByTestId("job-detail");
  await expect(detail.getByText("You're previewing as MK Decorating")).toBeVisible();
  await detail.getByLabel("Your best price").fill("780");
  await detail.getByTestId("quote-submit").click();
  await expect(detail.getByTestId("my-quote")).toContainText("£780");
  await expect(detail.getByTestId("my-quote")).toContainText("Entered by Sleak Fix");

  await page.keyboard.press("Escape");
  await page.getByTestId("mode-admin").click();
  await page.getByTestId("job-row").filter({ hasText: "Repaint lounge and hallway" }).click();
  await page.getByTestId("open-info").click();
  const card = page.getByTestId("quote-card").filter({ hasText: "MK Decorating" });
  await expect(card).toContainText("£780");
  await expect(card).toContainText("Entered by you");
});
