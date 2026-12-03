import { request as playwrightRequest } from "@playwright/test";
import { addPrice, createLink, createTradesman, CUSTOMER_JOB, customerPhoto, expect, mapReady, openListOnPhone, test, tickEveryWay, visitor } from "./support/fixtures";

// Ticking a box once dragged the whole panel up and left blank space under it (30 November 2026).
// So: every box, in any order, on a computer and a phone, both to confirm a price and to accept one.
// (The same boxes on a customer's signed-in page are tried at the end of 11-accounts.)

for (const mobile of [false, true]) {
  test(`ticking any box in any order never moves the page: ${mobile ? "phone" : "computer"}`, async ({ admin, browser, baseURL }) => {
    test.setTimeout(120_000);
    const link = await createLink(admin, "Tina Ticks");
    const api = await playwrightRequest.newContext({ baseURL });
    const sent = await api.post(`/api/c/${link.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(api, link.token)], title: `Ticking: ${mobile ? "phone" : "computer"}` } });
    expect(sent.status(), await sent.text()).toBe(201);
    const { id } = (await sent.json()) as { id: string };
    const trade = await createTradesman(admin, "Ticky Trade", mobile ? "Ticky Phone" : "Ticky Computer");
    const quoteId = await addPrice(admin, id, trade.id, 10000);

    const { page, context } = await visitor(browser, { mobile });
    const press = (what: ReturnType<typeof page.getByTestId>) => (mobile ? what.tap() : what.click());
    await page.goto(`/c/${link.token}`);
    await mapReady(page);

    /* Accepting a price, in its own window. */
    if (mobile) await openListOnPhone(page);
    await press(page.getByTestId("tracker").getByTestId("accept-option"));
    const accepting = page.getByTestId("accept-dialog");
    await press(accepting.getByTestId("paying-household"));
    await tickEveryWay(accepting.getByTestId("agree-block"), mobile);

    /* Confirming one accepted for them: in the panel, then in the job's own window. */
    expect((await admin.post(`/api/admin/jobs/${id}/award`, { data: { quoteId } })).status()).toBe(200);
    await page.reload();
    await mapReady(page);
    if (mobile) await openListOnPhone(page);
    const inPanel = page.getByTestId("tracker").getByTestId("confirm-terms");
    for (const who of ["paying-business", "paying-household"]) {
      await press(inPanel.getByTestId(who));
      await tickEveryWay(inPanel.getByTestId("agree-block"), mobile);
    }
    await context.close();
    await api.dispose();
  });
}
