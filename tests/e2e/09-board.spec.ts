import type { Locator, Page } from "@playwright/test";
import { addPrice, awardedJob, boardCard, boardColumn, carryCard, createJob, createTradesman, dragCard, expect, mapReady, moveJob, openBoard, test } from "./support/fixtures";

type Feed = { jobs: { id: string; status: string; awardedQuoteId: string | null; invoice: { status: string; totalPence: number; paidRef: string } | null }[] };
const jobIn = async (admin: import("@playwright/test").APIRequestContext, id: string) => ((await (await admin.get("/api/admin/feed")).json()) as Feed).jobs.find((j) => j.id === id)!;

/**
 * Picks a card up from the keyboard and waits until it is really being held.
 *
 * A card can't be picked up in the moment it is being saved to a new stage, and the drag-and-drop
 * library starts listening for the next key a beat after the card lifts. A test types faster than
 * anybody's hands, so without these two waits a key press can land in either gap and go nowhere.
 */
async function pickUp(page: Page, card: Locator): Promise<void> {
  await expect(card).toHaveAttribute("aria-disabled", "false");
  await card.focus();
  await page.keyboard.press("Space");
  await expect(card).toHaveAttribute("data-lifted", "true");
  await page.waitForTimeout(150);
}

test.describe("the board", () => {
  test("shows every job as a card in the column for its stage, and remembers that you were on it", async ({ admin, adminPage: page }) => {
    // (The demo jobs have been cleared by an earlier test, so this one brings its own.)
    const fresh = await createJob(admin, "Board: just arrived");
    const { job } = await awardedJob(admin, "Board: awarded already", "Bea Board", "Board & Sons");
    await openBoard(page);
    await expect(page.getByTestId("stage")).toHaveAttribute("data-view", "board");

    // A new job starts out under Open; the one just awarded sits under Awarded, with who has it and for how much.
    await expect(boardCard(page, fresh.id)).toHaveAttribute("data-stage", "open", { timeout: 15_000 });
    await expect(boardColumn(page, "open").getByTestId("board-card").filter({ hasText: "Board: just arrived" })).toBeVisible();
    await expect(boardCard(page, fresh.id).getByTestId("card-money")).toHaveText("No prices yet");
    // Put in by the admin, not posted by the customer, and the card says so.
    await expect(boardCard(page, fresh.id).getByTestId("card-origin")).toHaveAttribute("data-origin", "admin");
    await expect(boardCard(page, fresh.id).getByTestId("card-origin")).toHaveText("Added by you");
    await expect(boardCard(page, job.id)).toHaveAttribute("data-stage", "awarded");
    await expect(boardCard(page, job.id)).toContainText("Board & Sons");
    await expect(boardCard(page, job.id).getByTestId("card-money")).toHaveText("£170");
    for (const stage of ["paused", "open", "awarded", "in_progress", "completed", "paid"]) await expect(boardColumn(page, stage)).toHaveCount(1);
    await expect(boardColumn(page, "archived")).toHaveCount(0);

    // Coming back, or reloading, lands on the board again.
    await page.reload();
    await mapReady(page);
    await expect(page.getByTestId("board")).toHaveAttribute("data-ready", "true");
    await page.getByTestId("view-map").click();
    await expect(page.getByTestId("board")).toHaveCount(0);
    await expect(page.getByTestId("stage")).toHaveAttribute("data-view", "map");
  });

  test("dragging a card to another column moves the job, and Undo puts it back", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "Board: drag me");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "open", { timeout: 15_000 });

    await dragCard(page, card, boardColumn(page, "paused"));
    await expect(card).toHaveAttribute("data-stage", "paused");
    await expect(page.getByText(`${job.ref} moved to Paused`)).toBeVisible();
    await expect.poll(async () => (await jobIn(admin, job.id)).status).toBe("paused");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(card).toHaveAttribute("data-stage", "open");
    await expect.poll(async () => (await jobIn(admin, job.id)).status).toBe("open");
  });

  test("dropping on Awarded asks who gets it; dropping on Completed raises the invoice; dropping on Paid records the payment", async ({ admin, adminPage: page }) => {
    const cheap = await createTradesman(admin, "Carl Cheap", "Cheap Boards Ltd");
    const dear = await createTradesman(admin, "Dora Dear", "Dear Boards Ltd");
    const job = await createJob(admin, "Board: the whole journey");
    await addPrice(admin, job.id, cheap.id, 31000);
    await addPrice(admin, job.id, dear.id, 42000, { vatMode: "plus" });
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card.getByTestId("card-money")).toContainText("2 prices · from £310", { timeout: 15_000 });

    // Awarded: nothing moves until somebody is chosen.
    await dragCard(page, card, boardColumn(page, "awarded"));
    const award = page.getByTestId("award-dialog");
    await expect(award).toContainText(`Who gets ${job.ref}?`);
    await expect(award.getByTestId("award-option")).toHaveCount(2);
    await expect(award.getByTestId("award-option").first()).toContainText("Cheap Boards Ltd");
    await expect(card).toHaveAttribute("data-stage", "open");
    await award.getByTestId("award-option").filter({ hasText: "Dear Boards Ltd" }).click();
    await expect(card).toHaveAttribute("data-stage", "awarded");
    await expect(card).toContainText("Dear Boards Ltd");
    // "Plus VAT" is worked out: £420 + 20%.
    await expect(card.getByTestId("card-money")).toHaveText("£504");

    // Completed: the invoice appears for the agreed price.
    await dragCard(page, card, boardColumn(page, "completed"));
    await expect(card).toHaveAttribute("data-stage", "completed");
    await expect(card.getByTestId("card-money")).toHaveText("£504 to pay");
    expect((await jobIn(admin, job.id)).invoice).toMatchObject({ status: "due", totalPence: 50400 });
    // Finished, but the customer can't pay until there's a charge and they've been asked: the card says which.
    const bill = ((await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; bill: { asked: boolean; pricePence: number | null } }[] }).jobs.find((j) => j.id === job.id)!.bill;
    if (bill.asked) await expect(card.getByTestId("card-not-asked")).toHaveCount(0);
    else await expect(card.getByTestId("card-not-asked")).toHaveText(bill.pricePence === null ? "No charge set" : "Not asked to pay");

    // Paid: asks how, shows where to send it, and only then moves.
    await dragCard(page, card, boardColumn(page, "paid"));
    const pay = page.getByTestId("payment-dialog");
    await expect(pay.getByTestId("payment-amount")).toHaveText("£504");
    await expect(pay.getByTestId("pay-to")).toHaveAttribute("data-bank", "none");
    await expect(pay).toContainText("This doesn't send any money");
    await pay.getByLabel("Reference").fill("BOARD TEST 1");
    await pay.getByTestId("pay-anyway").click({ position: { x: 22, y: 22 } });
    await pay.getByTestId("confirm-payment").click();
    await expect(card).toHaveAttribute("data-stage", "paid");
    await expect(card.getByTestId("card-money")).toContainText("Paid £504");
    expect((await jobIn(admin, job.id)).invoice).toMatchObject({ status: "paid", paidRef: "BOARD TEST 1" });

    // Moving it back to Completed undoes the payment and keeps the invoice.
    await carryCard(page, card, "Completed");
    await expect(card).toHaveAttribute("data-stage", "completed");
    await expect.poll(async () => (await jobIn(admin, job.id)).invoice).toMatchObject({ status: "due", totalPence: 50400 });
  });

  test("a job nobody has priced can't be awarded or paid, and says why", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "Board: nobody priced this");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "open", { timeout: 15_000 });

    await dragCard(page, card, boardColumn(page, "awarded"));
    await expect(page.getByText("There are no prices on this job yet", { exact: false })).toBeVisible();
    await expect(page.getByTestId("award-dialog")).toHaveCount(0);
    await expect(card).toHaveAttribute("data-stage", "open");

    // Picked up by its hand, the places it can't go are greyed out in the dock.
    await card.hover();
    await card.getByTestId("card-carry").click();
    const dock = page.getByTestId("carry-dock");
    await expect(dock).toContainText(`Holding ${job.ref}`);
    await expect(dock.locator('[data-stage="awarded"]')).toBeDisabled();
    await expect(dock.locator('[data-stage="paid"]')).toBeDisabled();
    await expect(dock.locator('[data-stage="open"]')).toBeDisabled();
    await expect(dock.locator('[data-stage="completed"]')).toBeEnabled();
    // Escape puts it back down.
    await page.keyboard.press("Escape");
    await expect(dock).toHaveCount(0);
    await expect(card).toHaveAttribute("data-lifted", "false");
    expect((await jobIn(admin, job.id)).status).toBe("open");
  });

  test("a card can be picked up with its hand and put down with a press, on a column or in the dock", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "Board: carry me");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "open", { timeout: 15_000 });

    // Put down on a column.
    await card.hover();
    await card.getByTestId("card-carry").click();
    await expect(card).toHaveAttribute("data-lifted", "true");
    await expect(boardColumn(page, "paused")).toContainText("Press to hide it from tradesmen");
    await boardColumn(page, "paused").locator("header").click();
    await expect(card).toHaveAttribute("data-stage", "paused");
    await expect(page.getByTestId("carry-dock")).toHaveCount(0);

    // Put down from the dock.
    await carryCard(page, card, "Completed");
    await expect(card).toHaveAttribute("data-stage", "completed");
    expect((await jobIn(admin, job.id)).status).toBe("completed");
  });

  test("works from the keyboard: Space picks a card up, the arrows choose a column, Space drops it", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "Board: keyboard only");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "open", { timeout: 15_000 });

    await pickUp(page, card);
    await page.keyboard.press("ArrowLeft");
    await expect(boardColumn(page, "paused")).toHaveAttribute("data-over", "true");
    await page.keyboard.press("Space");
    await expect(card).toHaveAttribute("data-stage", "paused");

    // Escape while holding leaves it where it was.
    await pickUp(page, card);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await expect(card).toHaveAttribute("data-stage", "paused");
    await expect(card).toHaveAttribute("data-lifted", "false");

    // Enter opens the job rather than picking it up.
    await card.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("job-detail")).toContainText("Board: keyboard only");
  });

  test("archiving takes a card off the board; the archive column brings it back to where it was", async ({ admin, adminPage: page }) => {
    const { job } = await awardedJob(admin, "Board: file me away", "Ann Archive", "Archive Works");
    await moveJob(admin, job.id, "in_progress");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "in_progress", { timeout: 15_000 });

    // While a card is being dragged, somewhere to drop it for the archive appears.
    await card.scrollIntoViewIfNeeded();
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + 44, { steps: 3 });
    const drop = page.getByTestId("archive-drop");
    await expect(drop).toBeVisible();
    const target = (await drop.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await expect(drop).toContainText("Let go to archive");
    await page.mouse.up();
    await expect(card).toHaveCount(0);
    expect((await jobIn(admin, job.id)).status).toBe("archived");

    await page.getByTestId("toggle-archive").click();
    await expect(card).toHaveAttribute("data-stage", "archived");
    // Out of the archive, it goes back to In progress, still with its tradesman.
    await carryCard(page, card, "In progress");
    await expect(card).toHaveAttribute("data-stage", "in_progress");
    expect(await jobIn(admin, job.id)).toMatchObject({ status: "in_progress" });
    expect((await jobIn(admin, job.id)).awardedQuoteId).not.toBeNull();
  });

  test("pressing a card opens the job, and the job can be shown on the map from there", async ({ admin, adminPage: page }) => {
    const job = await createJob(admin, "Board: open me");
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "open", { timeout: 15_000 });

    await page.getByTestId("board-search").fill("open me");
    await expect(page.getByTestId("board-card")).toHaveCount(1);
    await card.click();
    const detail = page.getByTestId("job-detail");
    await expect(detail.getByRole("heading", { name: "Board: open me" })).toBeVisible();
    await expect(detail.getByTestId("money")).toBeVisible();

    await detail.getByTestId("show-on-map").click();
    await expect(page.getByTestId("stage")).toHaveAttribute("data-view", "map");
    await expect(page.getByTestId("job-row").filter({ hasText: "Board: open me" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a paid job can only go back to Completed: it can't be reopened or given to somebody else", async ({ admin, adminPage: page }) => {
    const { job } = await awardedJob(admin, "Board: settled", "Sid Settled", "Settled Plumbing");
    await moveJob(admin, job.id, "paid", { payment: { ref: "SETTLED", withoutPhotos: true } });
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "paid", { timeout: 15_000 });

    await card.hover();
    await card.getByTestId("card-carry").click();
    const dock = page.getByTestId("carry-dock");
    for (const stage of ["paused", "open", "awarded", "in_progress"]) await expect(dock.locator(`[data-stage="${stage}"]`)).toBeDisabled();
    await expect(dock.locator('[data-stage="completed"]')).toBeEnabled();
    await page.keyboard.press("Escape");

    // The server holds the same line, whatever the board is told.
    const refused = await admin.post(`/api/admin/jobs/${job.id}/move`, { data: { to: "open" } });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error).toBe("move_blocked");
  });

  test("the first and last columns can both be seen in full, at a laptop's width and a phone's", async ({ adminPage: page }) => {
    for (const [width, height] of [[1280, 720], [900, 700], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await openBoard(page);
      const edges = async () =>
        page.getByTestId("board-scroll").evaluate((scroller) => {
          const cols = [...scroller.querySelectorAll('[data-testid="board-column"]')];
          const box = scroller.getBoundingClientRect();
          return { left: cols[0].getBoundingClientRect().left - box.left, right: box.right - cols[cols.length - 1].getBoundingClientRect().right };
        });
      await page.getByTestId("board-scroll").evaluate((s) => s.scrollTo({ left: 0 }));
      await expect.poll(async () => (await edges()).left).toBeGreaterThanOrEqual(0);
      await page.getByTestId("board-scroll").evaluate((s) => s.scrollTo({ left: s.scrollWidth }));
      // Once any snapping has settled, the last column is still all on the screen.
      await page.waitForTimeout(600);
      expect((await edges()).right, `at ${width}px wide`).toBeGreaterThanOrEqual(0);
    }
  });

  test("a finished job with nobody on it can say who did it, and a long payment reference stays inside the window", async ({ admin, adminPage: page }) => {
    const own = await createTradesman(admin, "Jo Board", "Board Own Services");
    const job = await createJob(admin, "Board: done by us");
    await moveJob(admin, job.id, "completed");
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "completed", { timeout: 15_000 });
    // Every column from Awarded on adds up what its jobs come to, even with nobody on them, £0 included.
    for (const stage of ["awarded", "in_progress", "completed", "paid", "internal"]) await expect(boardColumn(page, stage).getByTestId("column-total")).toBeVisible();
    await card.click();
    const detail = page.getByTestId("job-detail");
    await expect(detail).toContainText("Nobody is down as doing this job");
    await detail.getByTestId("add-quote").filter({ hasText: "Say who's doing it" }).click();
    await detail.getByTestId("quote-tradesman").selectOption(own.id);
    await detail.getByLabel("Your best price").fill("250");
    await detail.getByTestId("quote-submit").click();
    await expect(detail.getByTestId("winner")).toContainText("Completed by");
    await expect(detail.getByTestId("winner")).toContainText("Board Own Services");
    await expect(card).toHaveAttribute("data-stage", "completed");

    // Changed to somebody else, at any point: the job stays finished.
    const other = await createTradesman(admin, "Ola Other", "Board Other Ltd");
    await page.keyboard.press("Escape");
    await page.reload();
    await openBoard(page);
    await boardCard(page, job.id).click();
    await detail.getByTestId("change-winner").click();
    await expect(detail.getByTestId("assign-note")).toContainText("still charged");
    await detail.getByTestId("quote-tradesman").selectOption(other.id);
    await detail.getByLabel("Your best price").fill("200");
    await detail.getByTestId("quote-submit").click();
    await expect(detail.getByTestId("winner")).toContainText("Board Other Ltd");
    await expect(boardCard(page, job.id)).toHaveAttribute("data-stage", "completed");

    // Marked as paid by hand in one press: the board card says the customer has paid.
    await detail.getByTestId("bill-mark-paid").click();
    await expect(detail.getByTestId("bill-admin")).toHaveAttribute("data-state", "paid");
    await expect(boardCard(page, job.id).getByTestId("card-customer-paid")).toHaveText("Customer paid");

    // A payment recorded with a reference that has no spaces in it once pushed the whole column past the window's edge.
    const recorded = await admin.post(`/api/admin/jobs/${job.id}/bill`, { data: { action: "record", amountPence: 5000, ref: "LLOYDS-TXN-0000000000000000000000000000000000000000/INV-000170" } });
    expect(recorded.status(), await recorded.text()).toBe(200);
    await page.keyboard.press("Escape");
    await page.reload();
    await openBoard(page);
    await boardCard(page, job.id).click();
    await expect(page.getByTestId("bill-payments")).toBeVisible();
    const sticksOut = await page.getByTestId("job-detail").evaluate((root) => {
      const edge = root.getBoundingClientRect().right;
      return [...root.querySelectorAll("header, section, [data-testid=bill-payments]")].filter((el) => el.getBoundingClientRect().right > edge + 1).length;
    });
    expect(sticksOut).toBe(0);
  });

  test("a job done by the business goes in Internal, where nobody is paid for it", async ({ admin, adminPage: page }) => {
    const { job } = await awardedJob(admin, "Board: done in-house", "Ivy Inhouse", "Board In-house Ltd");
    await moveJob(admin, job.id, "completed");
    expect((await jobIn(admin, job.id)).invoice).toMatchObject({ status: "due" });
    await openBoard(page);
    const card = boardCard(page, job.id);
    await expect(card).toHaveAttribute("data-stage", "completed", { timeout: 15_000 });

    // Dropped on Internal: the tradesman's invoice goes, and the card says there is nobody to pay.
    await expect(boardColumn(page, "internal")).toContainText("Internal");
    await dragCard(page, card, boardColumn(page, "internal"));
    await expect(card).toHaveAttribute("data-stage", "internal");
    await expect(card.getByTestId("card-money")).toHaveText("Internal · nobody to pay");
    await expect.poll(async () => (await jobIn(admin, job.id)).invoice).toBeNull();
    // Paid and Internal are never both: moving it to Paid takes it out of Internal and pays the one tradesman
    // once, and a job whose tradesman has been paid can't then go to Internal.
    const paid = await admin.post(`/api/admin/jobs/${job.id}/move`, { data: { to: "paid", payment: { ref: "ONCE", withoutPhotos: true } } });
    expect(paid.status(), await paid.text()).toBe(200);
    expect((await jobIn(admin, job.id)).invoice).toMatchObject({ status: "paid" });
    const back = await admin.post(`/api/admin/jobs/${job.id}/move`, { data: { to: "internal" } });
    expect(back.status()).toBe(409);

    // From the job window too, for a phone.
    const other = await createJob(admin, "Board: in-house from the window");
    await page.reload();
    await openBoard(page);
    await boardCard(page, other.id).click();
    await page.getByTestId("mark-internal").click();
    await expect(boardCard(page, other.id)).toHaveAttribute("data-stage", "internal");
    await expect(page.getByTestId("unmark-internal")).toBeVisible();
  });
});

test("team and subcontractor awards appear on separate boards", async ({ admin, adminPage: page }) => {
  const trade = await createTradesman(admin, "Sam Team", "Own team");
  expect((await admin.patch(`/api/admin/tradesmen/${trade.id}`, { data: { teamMember: true } })).ok()).toBe(true);
  const job = await createJob(admin, "Pipeline team repair");
  const quoteId = await addPrice(admin, job.id, trade.id, 15000);
  await moveJob(admin, job.id, "awarded", { quoteId });
  await awardedJob(admin, "Pipeline outside repair", "Vic Outside", "Outside repairs");
  await createJob(admin, "Pipeline new repair");
  await openBoard(page);
  const tabs = page.getByRole("navigation", { name: "Job pipelines" });
  for (const [tab, title] of [["Internal", "Pipeline team repair"], ["Subcontractors", "Pipeline outside repair"], ["Incoming", "Pipeline new repair"]]) {
    await tabs.getByText(tab, { exact: true }).click();
    const cards = page.locator("[data-step] button").filter({ hasText: "Pipeline " });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(title);
  }
});

test("the admin can bring selected in-progress awards onto the team without completing them", async ({ admin }) => {
  const { job, trade } = await awardedJob(admin, "Active team work", "Pat Team", "Business team");
  await moveJob(admin, job.id, "in_progress");
  const response = await admin.patch(`/api/admin/tradesmen/${trade.id}`, { data: { teamMember: true, teamJobIds: [job.id] } });
  expect(response.ok()).toBe(true);
  expect(await jobIn(admin, job.id)).toMatchObject({ teamJob: true, status: "in_progress", invoice: null });
});
