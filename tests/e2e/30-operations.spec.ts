import { test, expect, openBoard, visitor, PASSWORD } from "./support/fixtures";
test("the owner can switch between operations views and return to the board", async ({ adminPage }) => {
  await openBoard(adminPage);
  await adminPage.getByTestId("operations").click();
  await expect(adminPage.getByText("Net cash today")).toBeVisible();
  for (const label of ["Schedule", "Finance", "Checks", "Staff & activity", "Dashboard"]) {
    await adminPage.getByRole("button", { name: label, exact: true }).click();
  }
  await adminPage.keyboard.press("Escape");
  await expect(adminPage.getByText("Net cash today")).toHaveCount(0);
});
test("a finance worker can use the dashboard but cannot open dispatch or approve refunds", async ({ admin, browser }) => {
  const { page, context } = await visitor(browser);
  try {
    const name = "Finance test " + Date.now(),
      password = PASSWORD + "-finance";
    const made = await admin.post("/api/admin/staff", { data: { name, password, role: "finance" } });
    expect(made.ok()).toBe(true);
    const id = (await made.json()).find((s: { name: string }) => s.name === name).id;
    await page.goto("/staff");
    await page.getByPlaceholder("Staff name").fill(name);
    await page.locator("input[name=password]").fill(password);
    await page.locator("form button").click();
    await page.getByTestId("operations").click();
    await expect(page.getByText("Net cash today")).toBeVisible();
    await expect(page.getByRole("button", { name: "Schedule", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Finance", exact: true }).click();
    await expect(page.getByPlaceholder("Search invoices and jobs")).toBeVisible();
    expect((await context.request.get("/api/staff/inbox")).status()).toBe(401);
    expect((await context.request.post("/api/staff/operations", { data: { action: "approve", id: "unknown" } })).status()).toBe(403);
    expect((await admin.post("/api/admin/staff", { data: { disable: id } })).ok()).toBe(true);
    expect((await context.request.get("/api/staff/operations")).status()).toBe(401);
  } finally {
    await context.close();
  }
});
