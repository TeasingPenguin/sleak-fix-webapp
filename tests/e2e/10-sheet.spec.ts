import { readFileSync } from "node:fs";
import { awardedJob, createJob, expect, moveJob, test } from "./support/fixtures";
import type { Page } from "@playwright/test";

async function openSheet(page: Page): Promise<void> {
  await page.getByTestId("view-sheet").click();
  await expect(page.getByTestId("sheet")).toHaveAttribute("data-ready", "true");
}

const row = (page: Page, jobId: string) => page.locator(`[data-testid="sheet-row"][data-job="${jobId}"]`);
/** The job titles down the sheet, top to bottom. Polled, because a row that has just been filtered out takes a moment to fade away. */
const titles = (page: Page) => page.getByTestId("sheet-row").evaluateAll((rows) => rows.map((r) => r.querySelector("span.font-semibold")?.textContent ?? ""));

test.describe("the sheet", () => {
  test("lists every job as a row, and sorts, filters and searches them", async ({ admin, adminPage: page }) => {
    const first = await createJob(admin, "Sheet: aardvark enclosure", { customerName: "Zed Zebra" });
    const second = await createJob(admin, "Sheet: zebra crossing", { customerName: "Amy Aardvark" });
    await moveJob(admin, second.id, "paused");
    await openSheet(page);
    await expect(row(page, first.id)).toBeVisible({ timeout: 15_000 });
    await expect(row(page, second.id)).toHaveAttribute("data-stage", "paused");

    // Newest first to begin with; press a heading to sort by it, again to reverse.
    await page.getByTestId("sheet-search").fill("Sheet:");
    await expect(page.getByTestId("sheet-row")).toHaveCount(2);
    await expect.poll(() => titles(page)).toEqual(["Sheet: zebra crossing", "Sheet: aardvark enclosure"]);
    await page.getByTestId("sort-job").click();
    await expect.poll(() => titles(page)).toEqual(["Sheet: aardvark enclosure", "Sheet: zebra crossing"]);
    await page.getByTestId("sort-customer").click();
    await expect.poll(() => titles(page)).toEqual(["Sheet: zebra crossing", "Sheet: aardvark enclosure"]);
    await page.getByTestId("sort-customer").click();
    await expect.poll(() => titles(page)).toEqual(["Sheet: aardvark enclosure", "Sheet: zebra crossing"]);
    await expect(page.getByRole("columnheader", { name: /Customer/ })).toHaveAttribute("aria-sort", "descending");

    // Stage chips narrow it down; a second press clears them.
    await page.getByTestId("sheet-filter-paused").click();
    await expect.poll(() => titles(page)).toEqual(["Sheet: zebra crossing"]);
    await page.getByTestId("sheet-filter-paused").click();
    await expect(page.getByTestId("sheet-row")).toHaveCount(2);

    // Search looks at customers and postcodes too.
    await page.getByTestId("sheet-search").fill("amy aardvark");
    await expect.poll(() => titles(page)).toEqual(["Sheet: zebra crossing"]);
    await page.getByTestId("sheet-search").fill("no such thing anywhere");
    await expect(page.getByTestId("sheet")).toContainText("Nothing matches");

    // A row opens the job.
    await page.getByTestId("sheet-search").fill("aardvark enclosure");
    await row(page, first.id).click();
    await expect(page.getByTestId("job-detail").getByRole("heading", { name: "Sheet: aardvark enclosure" })).toBeVisible();
  });

  test("what you charge is typed straight into the row, and the margin and totals follow", async ({ admin, adminPage: page }) => {
    const { job } = await awardedJob(admin, "Sheet: margin maths", "Mona Margin", "Margin Plumbing", 17000, { vatMode: "plus" });
    await openSheet(page);
    const line = row(page, job.id);
    await expect(line).toHaveAttribute("data-stage", "awarded", { timeout: 15_000 });
    await page.getByTestId("sheet-search").fill("margin maths");
    await expect(page.getByTestId("sheet-row")).toHaveCount(1);

    // £170 plus VAT is £204 to pay. Accepting the price filled in the charge at the usual 40% on top: £285.60, so £286.
    await expect(line.getByTestId("sheet-cost")).toHaveText("£204");
    await expect(line.getByTestId("sheet-charge")).toContainText("£286");
    await expect(line.getByTestId("sheet-margin")).toHaveText("£82");
    await line.getByTestId("sheet-charge").click();
    await line.getByTestId("sheet-charge-input").fill("350");
    await page.keyboard.press("Enter");
    await expect(line.getByTestId("sheet-charge")).toContainText("£350");
    await expect(line.getByTestId("sheet-margin")).toHaveText("£146");
    await expect(page.getByTestId("total-cost")).toHaveText("£204");
    await expect(page.getByTestId("total-charge")).toHaveText("£350");
    await expect(page.getByTestId("total-margin")).toHaveText("£146");
    // Editing the price didn't open the job.
    await expect(page.getByTestId("job-detail")).toHaveCount(0);

    // Charging less than you pay shows as a loss.
    await line.getByTestId("sheet-charge").click();
    await line.getByTestId("sheet-charge-input").fill("150.50");
    await page.keyboard.press("Enter");
    await expect(line.getByTestId("sheet-margin")).toHaveText("−£53.50");

    // Escape leaves it alone; nonsense is refused; an empty box clears it.
    await line.getByTestId("sheet-charge").click();
    await line.getByTestId("sheet-charge-input").fill("999");
    await page.keyboard.press("Escape");
    await expect(line.getByTestId("sheet-charge")).toContainText("£150.50");
    await line.getByTestId("sheet-charge").click();
    await line.getByTestId("sheet-charge-input").fill("lots");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Enter the amount as a number")).toBeVisible();
    await line.getByTestId("sheet-charge-input").fill("");
    await page.keyboard.press("Enter");
    await expect(line.getByTestId("sheet-charge")).toContainText("Add");

    const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; customerPricePence: number | null }[] };
    expect(feed.jobs.find((j) => j.id === job.id)?.customerPricePence).toBeNull();
  });

  test("a job is moved on from its stage menu, and paid from its invoice chip", async ({ admin, adminPage: page }) => {
    const { job } = await awardedJob(admin, "Sheet: move along", "Stan Stage", "Stage Electrical");
    await openSheet(page);
    const line = row(page, job.id);
    await expect(line).toHaveAttribute("data-stage", "awarded", { timeout: 15_000 });

    await line.getByTestId("sheet-stage").click();
    // Places it can't go from here say why.
    await expect(page.getByTestId("sheet-to-awarded")).toHaveAttribute("data-disabled", "");
    await page.getByTestId("sheet-to-completed").click();
    await expect(line).toHaveAttribute("data-stage", "completed");
    await expect(page.getByTestId("job-detail")).toHaveCount(0);

    await expect(line.getByTestId("sheet-invoice")).toHaveAttribute("data-status", "due");
    await line.getByTestId("sheet-invoice").click();
    const pay = page.getByTestId("payment-dialog");
    await expect(pay.getByTestId("payment-amount")).toHaveText("£170");
    await pay.getByTestId("pay-anyway").click({ position: { x: 22, y: 22 } });
    await pay.getByTestId("confirm-payment").click();
    await expect(line).toHaveAttribute("data-stage", "paid");
    await expect(line.getByTestId("sheet-invoice")).toHaveAttribute("data-status", "paid");

    await page.getByTestId("sheet-filter-paid").click();
    await expect(line).toBeVisible();
    await page.getByTestId("sheet-filter-open").click();
    await expect(line).toHaveCount(0);
  });

  test("exports what is showing as a spreadsheet, with anything that looks like a formula made safe", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "=HYPERLINK(\"http://evil.example\",\"Sheet: click me\")", { customerName: "Edith, the \"Tester\"" });
    await openSheet(page);
    await expect(row(page, job.id)).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("sheet-search").fill("HYPERLINK");
    await expect(page.getByTestId("sheet-row")).toHaveCount(1);

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("sheet-export").click()]);
    expect(download.suggestedFilename()).toMatch(/^sleak-fix-jobs-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync(await download.path(), "utf8");
    const lines = csv.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("Ref,Job,Stage,Customer,Phone,Area,Postcode,Tradesman,You pay,You charge,Margin,Customer paid,Customer owes,Due by,Invoice,Invoice status,Paid on,Posted");
    expect(lines).toHaveLength(2);
    // The title starts with "=", so it is given a leading apostrophe; quotes and commas are escaped.
    expect(lines[1]).toContain(`,"'=HYPERLINK(""http://evil.example"",""Sheet: click me"")",Open,"Edith, the ""Tester""",`);
    expect(lines[1].startsWith(`${job.ref},`)).toBe(true);
  });
});
