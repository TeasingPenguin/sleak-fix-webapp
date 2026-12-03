import { awardedJob, createJob, expect, mapReady, openListOnPhone, PASSCODE, test, visitor } from "./support/fixtures";

type Feed = { jobs: { id: string; ref: string; title: string; status: string; awardedQuoteId: string | null }[] };

for (const mobile of [false, true]) {
  const tag = mobile ? "phone" : "computer";
  test(`several jobs are paused, opened and deleted together, and one with an accepted price never is: ${tag}`, async ({ admin, browser }) => {
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push((await createJob(admin, `Bulk ${tag} ${n}`)).id);
    const { job: agreed } = await awardedJob(admin, `Bulk ${tag} agreed`, `Bulk Trader ${tag}`, `Bulk Trading ${tag}`);
    const bystander = await createJob(admin, `Bystander ${tag}`);
    const jobs = async () => ((await (await admin.get("/api/admin/feed")).json()) as Feed).jobs;
    const statuses = async () => (await jobs()).filter((j) => ids.includes(j.id)).map((j) => j.status);

    const { page, context } = await visitor(browser, { mobile });
    await page.request.post("/api/admin/login", { data: { passcode: PASSCODE } });
    await page.goto("/admin");
    await mapReady(page);
    if (mobile) await openListOnPhone(page);
    // Everything in view is ticked, then a search hides most of it: what is hidden must be left alone.
    await page.getByTestId("bulk-start").click();
    await page.getByTestId("bulk-all").click();
    await page.getByPlaceholder("Search jobs, areas, postcodes").fill(`Bulk ${tag}`);
    await expect(page.getByTestId("bulk-count")).toHaveText("3 selected");
    await page.screenshot({ path: `.playwright/shots/bulk-${tag}.png` });
    await page.getByTestId("bulk-paused").click();
    await expect.poll(statuses).toEqual(["paused", "paused", "paused"]);
    const left = await jobs();
    expect(left.find((j) => j.id === bystander.id)?.status).toBe("open");
    expect(left.find((j) => j.id === agreed.id)).toMatchObject({ status: "awarded", awardedQuoteId: expect.any(String) });

    // Open and paused jobs share a tab, so they are still in view. Choose them one at a time now.
    const three = page.getByTestId("job-row").filter({ hasText: new RegExp(`Bulk ${tag} [123]`) });
    const choose = async () => {
      await expect(three).toHaveCount(3);
      for (let n = 0; n < 3; n++) {
        await three.nth(n).click();
        await expect(three.nth(n)).toHaveAttribute("data-ticked", "true");
      }
    };
    await expect(page.getByTestId("bulk-count")).toHaveText("0 selected");
    await choose();
    await page.getByTestId("bulk-open").click();
    await expect.poll(statuses).toEqual(["open", "open", "open"]);

    // One with an accepted price is left out, and says why.
    await expect(page.getByTestId("bulk-count")).toHaveText("0 selected");
    await page.getByRole("radio", { name: /^Awarded/ }).click();
    await page.getByTestId("job-row").filter({ hasText: `Bulk ${tag} agreed` }).click();
    await expect(page.getByTestId("bulk-skipped")).toContainText("has an accepted price");
    for (const action of ["open", "paused", "archived", "delete"]) await expect(page.getByTestId(`bulk-${action}`)).toBeDisabled();
    await page.getByRole("radio", { name: /^Open/ }).click();

    await choose();
    await page.getByTestId("bulk-delete").click();
    const named = page.getByTestId("bulk-delete-list");
    await expect(named.locator("li")).toHaveCount(3);
    await expect(named).not.toContainText("agreed");
    await page.screenshot({ path: `.playwright/shots/bulk-delete-${tag}.png` });
    // Cancelling deletes nothing.
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await statuses()).toHaveLength(3);
    await page.getByTestId("bulk-delete").click();
    await page.getByRole("button", { name: "Delete 3 jobs" }).click();
    await expect.poll(statuses).toEqual([]);
    const after = (await jobs()).map((j) => j.id);
    expect(after).toEqual(expect.arrayContaining([agreed.id, bystander.id]));
    for (const id of [agreed.id, bystander.id]) expect((await admin.delete(`/api/admin/jobs/${id}`)).ok()).toBe(true);
    await context.close();
  });
}
