import { readFileSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext } from "@playwright/test";
import {
  addPrice,
  awardedJob,
  bookIn,
  createJob,
  createLink,
  createTradeAccount,
  createTradesman,
  CUSTOMER_JOB,
  customerPhoto,
  emailedCode,
  enterCodes,
  enterPin,
  expect,
  mapReady,
  openListOnPhone,
  moveJob,
  openPinGate,
  PASSWORD,
  SEED_MEDIA,
  test,
  textedCode,
  tickEveryWay,
  textsTo,
  typeCode,
  visitor,
  waitingSignup,
} from "./support/fixtures";

// Accounts are optional. Everything a link and PIN did before, they still do; an account is a
// second way in that also remembers things. These tests cover making one, what sits behind it,
// and what the admin can and can't do with it.

type AdminFeed = { jobs: { id: string; title: string; status: string; source: string; linkId: string | null; customerAccountId: string | null; quotes: { id: string; status: string; tradesman?: { id: string } }[]; invoice: { status: string } | null }[] };
const feed = async (admin: APIRequestContext) => (await (await admin.get("/api/admin/feed")).json()) as AdminFeed;

/** Opens a tradesman's link in a new browser and gets past the PIN. */
async function unlocked(browser: import("@playwright/test").Browser, trade: { urlKey: string; pin: string }, mobile = true) {
  const v = await visitor(browser, { mobile });
  await openPinGate(v.page, trade.urlKey);
  await enterPin(v.page, trade.pin);
  await mapReady(v.page);
  return v;
}

test("a tradesman turns their link and PIN into an account, already filled in, then signs in with it instead", async ({ admin, browser }) => {
  const trade = await createTradesman(admin, "Gail Gable", "Gable Plumbing", { phone: "07700 900301" });
  const { page, context } = await unlocked(browser, trade);

  // A PIN alone doesn't reach what sits behind an account.
  const locked = await context.request.get(`/api/t/${trade.urlKey}/account`);
  expect(locked.status()).toBe(403);
  expect((await locked.json()).error).toBe("account_required");

  // The way in is offered at the foot of their job list and behind their initials.
  await openListOnPhone(page);
  await expect(page.getByTestId("account-entry")).toContainText("Create an account");
  await page.getByTestId("account-entry").click();
  const drawer = page.getByTestId("account-drawer");
  await expect(drawer).toHaveAttribute("data-access", "pin");
  await expect(drawer).toContainText("Create your account");
  await expect(drawer).toContainText("It's optional");

  // What the admin already knew is filled in. The mobile isn't theirs to change here: the text goes to the
  // one on file, shown with most of it hidden, and there is nowhere to type another.
  await expect(drawer.getByLabel("Your name")).toHaveValue("Gail Gable");
  await expect(drawer.getByLabel("Business name")).toHaveValue("Gable Plumbing");
  await expect(drawer.getByTestId("signup-mobile-on-file")).toContainText("07••• •••301");
  await expect(drawer.getByTestId("signup-mobile-on-file")).toContainText("We'll text a code to the mobile we have for you");
  await expect(drawer.getByLabel("Mobile")).toHaveCount(0);
  await expect(drawer.locator('input[type="tel"]')).toHaveCount(0);

  // A password everybody tries first is turned down, in words.
  await drawer.getByLabel("Email").fill("Gail@Gable.example");
  await drawer.getByLabel("Choose a password").fill("password123");
  await drawer.getByTestId("signup-submit").click();
  await expect(drawer).toContainText("too easy to guess");
  await drawer.getByLabel("Choose a password").fill(PASSWORD);
  await drawer.getByTestId("signup-submit").click();

  // Nothing exists yet. Two codes have gone out, one to the email and one to the phone, and both have to come back.
  const step = drawer.getByTestId("verify-step");
  await expect(step).toBeVisible();
  await expect(step.getByTestId("code-sms")).toContainText("07••• •••301");
  await expect(step.getByTestId("code-email")).toContainText("will email this one to g•••@gable.example themselves");
  await expect(step.getByTestId("code-sms")).toContainText("The code we texted you");
  expect((await context.request.get(`/api/t/${trade.urlKey}/account`)).status()).toBe(403);
  expect(((await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; account: unknown }[] }).tradesmen.find((t) => t.id === trade.id)?.account).toBeNull();
  // The text says what it is and who it's from, and is the only place its code can be read.
  const text = (await textsTo("07700 900301")).at(-1)!;
  expect(text.body).toMatch(/^\d{6} is your Sleak Fix code\. It works for 15 minutes\./);
  const waiting = (await waitingSignup(admin, "gail@gable.example"))!;
  expect(waiting).toMatchObject({ kind: "tradesman", name: "Gable Plumbing", emailDelivery: "manual", smsDelivery: "sent", smsCode: null });

  // A wrong code says so and counts down. The right one is taken straight away.
  const emailCode = await emailedCode(admin, "gail@gable.example");
  await typeCode(page, "email", emailCode === "000000" ? "111111" : "000000");
  await expect(step.getByTestId("code-email-error")).toHaveText("That email code isn't right. 4 tries left");
  await typeCode(page, "email", emailCode);
  await expect(step.getByTestId("code-email")).toHaveAttribute("data-done", "true");
  // One code by itself makes nothing.
  expect((await context.request.get(`/api/t/${trade.urlKey}/account`)).status()).toBe(403);
  await typeCode(page, "sms", await textedCode("07700 900301"));

  await expect(drawer).toHaveAttribute("data-access", "account", { timeout: 20_000 });
  await expect(drawer.getByTestId("account-invoices")).toContainText("No invoices yet");
  expect(await waitingSignup(admin, "gail@gable.example")).toBeUndefined();
  await drawer.getByTestId("account-tab-signin").click();
  await expect(drawer.getByTestId("account-email")).toHaveText("gail@gable.example");

  const mine = await context.request.get(`/api/t/${trade.urlKey}/account`);
  expect(mine.status()).toBe(200);
  expect(await mine.json()).toMatchObject({ viewer: "tradesman", account: { email: "gail@gable.example" }, bank: null, invoices: [] });
  await page.keyboard.press("Escape");

  // Signing out drops both the account and the PIN on this phone.
  await page.getByTestId("trade-lock").click();
  await expect(page.getByTestId("pin-gate")).toBeVisible();
  // With an account, their link asks them to sign in, not for the PIN.
  const door = page.getByTestId("gate-account");
  await expect(door).toBeVisible();
  await expect(page.getByTestId("gate-use-pin")).toBeVisible();

  // A wrong password says so without saying which half was wrong.
  await door.getByLabel("Email").fill("gail@gable.example");
  await door.getByLabel("Password", { exact: true }).fill("not my password");
  await door.getByTestId("signin-submit").click();
  await expect(door.getByTestId("signin-error")).toHaveText("That email or password isn't right.");

  // The right one lands on their own map, with no PIN asked for.
  await door.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await door.getByTestId("signin-submit").click();
  await page.waitForURL(`**/t/${trade.urlKey}`);
  await mapReady(page);
  await expect(page.getByTestId("pin-gate")).toHaveCount(0);
  await expect(page.getByTestId("trade-account")).toHaveAttribute("data-access", "account");
  await expect(page.getByTestId("trade-name")).toHaveText("Gable Plumbing");

  // Signed in, there is nothing left to create.
  const again = await context.request.post(`/api/t/${trade.urlKey}/account`, { data: { email: "another@gable.example", password: PASSWORD, name: "Gail Gable", businessName: "", phone: "07700 900301" } });
  expect(again.status()).toBe(403);

  // And nobody else holding the link and PIN can make a second account for the business.
  const other = await unlocked(browser, trade);
  await other.page.getByTestId("trade-account").click();
  await expect(other.page.getByTestId("account-drawer")).toContainText("Sign in to your account");
  const second = await other.context.request.post(`/api/t/${trade.urlKey}/account`, { data: { email: "impostor@example.com", password: PASSWORD, name: "Gail Gable", businessName: "", phone: "07700 900301" } });
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toBe("account_exists");

  // The admin can see that there is an account, and never anything that would sign in to it.
  const listed = await admin.get("/api/admin/tradesmen");
  const listedText = await listed.text();
  expect(listedText).toContain("gail@gable.example");
  expect(listedText).not.toContain("scrypt");
  expect(listedText).not.toContain(PASSWORD);
  await other.context.close();
  await context.close();
});

test("bank details are masked for the tradesman, shown in full only to the admin, and need checking again when changed", async ({ admin, adminPage, browser }) => {
  const trade = await createTradesman(admin, "Bill Banks", "Banks Roofing");
  const { page, context } = await unlocked(browser, trade);
  await createTradeAccount(page, admin, "bill@banks.example");
  const drawer = page.getByTestId("account-drawer");

  await drawer.getByTestId("account-tab-bank").click();
  await expect(drawer).toContainText("Get paid faster");
  // Nonsense is caught next to the field it's in.
  await drawer.getByLabel("Name on the account").fill("Banks Roofing Ltd");
  await drawer.getByLabel("Sort code").fill("4047");
  await drawer.getByLabel("Account number").fill("123");
  await drawer.getByTestId("save-bank").click();
  await expect(drawer).toContainText("A sort code is 6 digits");
  await expect(drawer).toContainText("An account number is 8 digits");

  // The dashes go in as it's typed.
  await drawer.getByLabel("Sort code").fill("404784");
  await expect(drawer.getByLabel("Sort code")).toHaveValue("40-47-84");
  await drawer.getByLabel("Account number").fill("70872490");
  await drawer.getByTestId("save-bank").click();
  await expect(drawer.getByTestId("masked-account")).toHaveText("40-47-84 · ••••2490");
  await expect(drawer.getByTestId("account-bank")).toHaveAttribute("data-checked", "false");
  await expect(drawer).toContainText("To be confirmed");

  // Their own view never carries the whole number.
  const own = await (await context.request.get(`/api/t/${trade.urlKey}/account`)).text();
  expect(own).toContain("••••2490");
  expect(own).not.toContain("70872490");

  // The admin is told there are details to check, and opens them to see the lot.
  const a = adminPage;
  await a.getByTestId("open-links").click();
  await a.getByTestId("tab-tradesmen").click();
  const card = a.locator(`[data-testid="tradesman-card"][data-key="${trade.urlKey}"]`);
  await expect(card.getByTestId("has-account")).toHaveAttribute("data-value", "yes");
  await expect(card.getByTestId("bank-status")).toHaveAttribute("data-value", "unchecked", { timeout: 20_000 });
  await card.getByTestId("payment-details").click();
  const details = a.locator('[data-testid="payment-details"]').last();
  await expect(details.getByTestId("bank-account-number")).toHaveText("70872490");
  await expect(details).toContainText("They entered these themselves");
  await details.getByTestId("mark-checked").click();
  await expect(details.getByTestId("bank-on-file")).toHaveAttribute("data-checked", "true");
  await a.keyboard.press("Escape");
  await expect(card.getByTestId("bank-status")).toHaveAttribute("data-value", "checked");
  // The list itself never carries the number: it is only sent when the admin opens that tradesman.
  expect(await (await admin.get("/api/admin/tradesmen")).text()).not.toContain("70872490");

  // The tradesman sees it has been confirmed...
  await drawer.getByTestId("account-tab-invoices").click();
  await drawer.getByTestId("account-tab-bank").click();
  await expect(drawer.getByTestId("account-bank")).toHaveAttribute("data-checked", "true", { timeout: 20_000 });
  // ...and changing it puts it straight back to unchecked, which is the point.
  await drawer.getByTestId("change-bank").click();
  await drawer.getByLabel("Name on the account").fill("B Banks");
  await drawer.getByLabel("Sort code").fill("20-00-00");
  await drawer.getByLabel("Account number").fill("55779911");
  await drawer.getByTestId("save-bank").click();
  await expect(drawer.getByTestId("masked-account")).toHaveText("20-00-00 · ••••9911");
  await expect(drawer.getByTestId("account-bank")).toHaveAttribute("data-checked", "false");
  await expect(card.getByTestId("bank-status")).toHaveAttribute("data-value", "unchecked", { timeout: 20_000 });
  const events = (await (await admin.get("/api/admin/activity")).json()) as { events: { summary: string }[] };
  expect(events.events.some((e) => e.summary === "Banks Roofing changed their bank details. Check with them before you next pay")).toBe(true);
  await context.close();
});

test("a tradesman accepts a job, finishes it, and watches their invoice go from owed to paid", async ({ admin, adminPage, browser }) => {
  const { trade, job } = await awardedJob(admin, "Accounts: bath tap won't turn off", "Ivy Invoice", "Invoice Plumbing", 17000, { vatMode: "plus" });
  const { page, context } = await unlocked(browser, trade);

  // The job is waiting for them under My work, with the address now it's theirs.
  await openListOnPhone(page);
  await page.getByRole("radio", { name: /My work/ }).click();
  await page.getByTestId("job-row").filter({ hasText: "bath tap" }).click();
  await page.getByTestId("open-info").click();
  const won = page.getByTestId("won-card");
  await expect(won).toHaveAttribute("data-status", "awarded");
  await expect(won).toContainText("Your price of £170 was accepted");

  // Accept: the admin's board sees it move to In progress.
  await bookIn(page);
  await expect(won).toHaveAttribute("data-status", "in_progress");
  await expect(won).toContainText("You're on this job at £170");
  await expect.poll(async () => (await feed(admin)).jobs.find((j) => j.id === job.id)?.status).toBe("in_progress");

  // Finished: asks first, then completes the job and raises the invoice.
  await won.getByTestId("finish-job").click();
  await page.getByRole("button", { name: "Yes, it's finished" }).click();
  await expect(won).toHaveAttribute("data-status", "completed");
  expect((await feed(admin)).jobs.find((j) => j.id === job.id)).toMatchObject({ status: "completed", invoice: { status: "due" } });

  // The invoice is behind their account. With only a PIN they are offered one.
  await won.getByTestId("see-invoice").click();
  const drawer = page.getByTestId("account-drawer");
  await expect(drawer).toHaveAttribute("data-access", "pin");
  await drawer.getByLabel("Email").fill("ivy@invoice.example");
  await drawer.getByLabel("Choose a password").fill(PASSWORD);
  await drawer.getByTestId("signup-submit").click();
  await enterCodes(page, admin, "ivy@invoice.example", "07700 900300");
  await expect(drawer).toHaveAttribute("data-access", "account", { timeout: 20_000 });

  const invoice = drawer.getByTestId("my-invoice");
  await expect(invoice).toHaveAttribute("data-status", "due");
  await expect(invoice).toContainText("£204");
  await expect(invoice).toContainText("£170 plus £34 VAT");
  await expect(drawer.getByTestId("owed-to-me")).toHaveText("£204");
  await expect(drawer).toContainText("We don't have your bank details yet");

  // They can put their own invoice number on it.
  await invoice.getByTestId("your-ref").click();
  await invoice.getByLabel("Your own invoice number").fill("IP-0042");
  await invoice.getByRole("button", { name: "Save" }).click();
  await expect(invoice.getByTestId("your-ref")).toHaveText("Your ref IP-0042");

  // The admin pays from the Invoices tab; the tradesman's list follows.
  const a = adminPage;
  await a.getByTestId("admin-menu").click();
  await a.getByTestId("menu-invoices").click();
  const card = a.locator('[data-testid="invoice-card"]').filter({ hasText: "Invoice Plumbing" });
  await expect(card).toHaveAttribute("data-status", "due");
  await expect(card).toContainText("their ref IP-0042");
  await expect(card).toContainText("No bank details on file yet");
  // Other tests have paid invoices of their own, so the totals are compared before and after.
  const pounds = async (id: string) => Number((await a.getByTestId(id).innerText()).replace(/[£,]/g, ""));
  const before = { due: await pounds("sum-due"), paid: await pounds("sum-paid") };
  await card.getByTestId("record-payment").click();
  const pay = a.getByTestId("payment-dialog");
  await expect(pay.getByTestId("payment-amount")).toHaveText("£204");
  await pay.getByLabel("Reference").fill("SLEAK IVY 1");
  // No before and after photos were sent for this one, so it has to be said that it is being paid anyway.
  await expect(pay.getByTestId("photos-check")).toHaveAttribute("data-in", "false");
  await expect(pay.getByTestId("confirm-payment")).toBeDisabled();
  await pay.getByTestId("pay-anyway").click({ position: { x: 22, y: 22 } });
  await pay.getByTestId("confirm-payment").click();
  await expect(card).toHaveAttribute("data-status", "paid");
  await expect(card).toContainText("Reference SLEAK IVY 1");
  await expect.poll(() => pounds("sum-paid")).toBe(before.paid + 204);
  expect(await pounds("sum-due")).toBe(before.due - 204);

  // Back on the tradesman's phone: close their account panel and open it again from the job.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await won.getByTestId("see-invoice").click();
  await expect(drawer.getByTestId("my-invoice")).toHaveAttribute("data-status", "paid", { timeout: 20_000 });
  await expect(drawer.getByTestId("my-invoice")).toContainText("Ref SLEAK IVY 1");
  await expect(drawer.getByTestId("owed-to-me")).toHaveText("£0");
  await expect(drawer.getByTestId("paid-to-me")).toHaveText("£204");

  // A second job, finished with its photos submitted: now the invoice itself can be sent, made for them or their own.
  const second = await createJob(admin, "Accounts: shower tray leaks");
  await moveJob(admin, second.id, "awarded", { quoteId: await addPrice(admin, second.id, trade.id, 12000) });
  const theirs = `/api/t/${trade.urlKey}`;
  for (const action of ["confirm", "finish"]) expect((await admin.post(`${theirs}/jobs/${second.id}/progress`, { data: { action } })).status()).toBe(200);
  const send = drawer.getByTestId("my-invoice").filter({ hasText: "shower tray" }).getByTestId("send-invoice");
  await expect(send).toContainText("Add your before and after photos or videos", { timeout: 20_000 });
  await expect(send.getByTestId("make-invoice")).toHaveCount(0);
  for (const phase of ["before", "after"]) {
    const upload = (name:string) => admin.post(`${theirs}/jobs/${second.id}/photos?phase=${phase}`, { data: readFileSync(path.join(SEED_MEDIA, name)), headers: { "content-type": "image/jpeg" } });
    if (phase==="after") expect((await upload("leak-tap.jpg")).status()).toBe(409);
    const sent = await upload(phase==="before"?"leak-tap.jpg":"gutter.jpg");
    expect(sent.status()).toBe(201);
  }
  expect((await admin.post(`${theirs}/jobs/${second.id}/progress`, { data: { action: "submit_work" } })).status()).toBe(200);
  const { profile } = (await (await admin.get(`${theirs}/account`)).json()) as { profile: Record<string, string> };
  expect((await admin.put(`${theirs}/account/profile`, { data: { ...profile, address: "1 Valve Street, Testtown" } })).status()).toBe(200);
  await expect(send.getByTestId("make-invoice")).toBeVisible({ timeout: 20_000 });
  await send.getByTestId("make-invoice").click();
  await expect(send).toHaveAttribute("data-sent", "true");
  const sentCard = a.locator('[data-testid="invoice-card"]').filter({ hasText: "shower tray" });
  await expect(sentCard.getByTestId("sent-invoice")).toContainText("Auto-generated invoice", { timeout: 15_000 });
  await send.getByTestId("upload-invoice-file").setInputFiles({ name: "mine.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 my own invoice") });
  await expect(sentCard.getByTestId("sent-invoice")).toContainText("Their own invoice", { timeout: 15_000 });
  await context.close();
});

test("a tradesman who can't do a job after all hands it back, and it goes out for prices again", async ({ admin, browser }) => {
  const mine = await createTradesman(admin, "Harry Handback", "Handback Joinery");
  const theirs = await createTradesman(admin, "Olive Other", "Other Joinery");
  const job = await createJob(admin, "Accounts: door won't close");
  const myQuote = await addPrice(admin, job.id, mine.id, 9000);
  const theirQuote = await addPrice(admin, job.id, theirs.id, 12000);
  await moveJob(admin, job.id, "awarded", { quoteId: myQuote });

  const { page, context } = await unlocked(browser, mine);
  await openListOnPhone(page);
  await page.getByRole("radio", { name: /My work/ }).click();
  await page.getByTestId("job-row").filter({ hasText: "door won't close" }).click();
  await page.getByTestId("open-info").click();
  await page.getByTestId("hand-back").click();
  await page.getByRole("button", { name: "Hand it back" }).click();

  // It's no longer theirs: the address has gone and so has the job from My work.
  await expect(page.getByTestId("won-card")).toHaveCount(0);
  await expect.poll(async () => (await feed(admin)).jobs.find((j) => j.id === job.id)?.status).toBe("open");
  const after = (await feed(admin)).jobs.find((j) => j.id === job.id)!;
  expect(after.quotes.find((q) => q.id === myQuote)?.status).toBe("withdrawn");
  expect(after.quotes.find((q) => q.id === theirQuote)?.status).toBe("submitted");

  // Somebody who never had the job can't accept, finish or hand it back.
  const cheeky = await context.request.post(`/api/t/${mine.urlKey}/jobs/${job.id}/progress`, { data: { action: "finish" } });
  expect(cheeky.status()).toBe(409);
  expect((await cheeky.json()).error).toBe("not_yours");
  await context.close();
});

test("the admin can make a reset link, switch an account off and remove it, but never sees a password", async ({ admin, adminPage, browser }) => {
  const trade = await createTradesman(admin, "Rita Reset", "Reset Tiling", { phone: "07700 900302" });
  const first = await unlocked(browser, trade);
  await createTradeAccount(first.page, admin, "rita@reset.example", "07700 900302");
  await first.page.keyboard.press("Escape");

  // Accounts tab: who has one, and what can be done about it.
  const a = adminPage;
  await a.getByTestId("admin-menu").click();
  await a.getByTestId("menu-accounts").click();
  const card = a.locator('[data-testid="account-card"][data-email="rita@reset.example"]');
  await expect(card).toHaveAttribute("data-kind", "tradesman");
  await expect(card).toContainText("Reset Tiling");
  await card.getByTestId("account-menu").click();
  await a.getByTestId("account-reset").click();
  await expect(card.getByTestId("reset-link")).toContainText("It isn't shown again");
  const resetUrl = await card.getByTestId("reset-url").innerText();
  expect(resetUrl).toMatch(/\/account\/reset\/[A-Za-z0-9]{32}$/);

  // Rita opens it on another device, chooses a new password and is straight in.
  const second = await visitor(browser, { mobile: true });
  await second.page.goto(resetUrl);
  const reset = second.page.getByTestId("reset-door");
  await expect(reset).toHaveAttribute("data-ready", "true");
  await expect(reset).toContainText("Hi Rita");
  await expect(reset).toContainText("rita@reset.example");
  await reset.getByLabel("New password").fill("short");
  await reset.getByTestId("reset-submit").click();
  await expect(reset).toContainText("Use at least 8 characters");
  await reset.getByLabel("New password").fill("a brand new phrase");
  await reset.getByTestId("reset-submit").click();
  await second.page.waitForURL(`**/t/${trade.urlKey}`);
  await mapReady(second.page);
  await expect(second.page.getByTestId("trade-account")).toHaveAttribute("data-access", "account");

  // The old password is dead and the phone that was signed in with it is signed out of the account.
  const stale = await first.context.request.get(`/api/t/${trade.urlKey}/account`);
  expect(stale.status()).toBe(403);
  const old = await first.context.request.post("/api/account/signin", { data: { email: "rita@reset.example", password: PASSWORD } });
  expect(old.status()).toBe(401);

  // The link worked once. A second go finds nothing.
  const third = await visitor(browser, { mobile: true });
  await third.page.goto(resetUrl);
  await expect(third.page.getByTestId("reset-dead")).toContainText("This link can't be used");
  const junk = await third.context.request.post("/api/account/reset", { data: { token: "x".repeat(32), password: "a brand new phrase" } });
  expect(junk.status()).toBe(410);
  await third.context.close();

  // Switched off: signed out everywhere and can't sign in, but the link and PIN still work.
  await card.getByTestId("account-menu").click();
  await a.getByTestId("account-toggle").click();
  await expect(card).toContainText("Switched off");
  expect((await second.context.request.get(`/api/t/${trade.urlKey}/account`)).status()).toBe(401);
  const off = await second.context.request.post("/api/account/signin", { data: { email: "rita@reset.example", password: "a brand new phrase" } });
  expect(off.status()).toBe(403);
  expect((await first.context.request.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(200);

  // Removed: only the sign-in goes. The tradesman stays, and can make an account again.
  await card.getByTestId("account-menu").click();
  await a.getByTestId("account-delete").click();
  await a.getByRole("button", { name: "Remove account" }).click();
  await expect(card).toHaveCount(0);
  const tradesmen = (await (await admin.get("/api/admin/tradesmen")).json()) as { tradesmen: { id: string; account: unknown }[] };
  expect(tradesmen.tradesmen.find((t) => t.id === trade.id)).toMatchObject({ account: null });
  await first.page.reload();
  await mapReady(first.page);
  await createTradeAccount(first.page, admin, "rita@reset.example", "07700 900302");

  // Nothing the admin was ever sent could be used to sign in as her.
  const accounts = await (await admin.get("/api/admin/accounts")).text();
  expect(accounts).not.toContain("scrypt");
  expect(accounts).not.toContain("a brand new phrase");
  await second.context.close();
  await first.context.close();
});

test("a customer saves their details from their link, then posts another job with no link at all", async ({ admin, browser }) => {
  test.setTimeout(150_000);
  const link = await createLink(admin, "Cora Customer");
  const { page, context } = await visitor(browser, { mobile: true });
  const sent = await context.request.post(`/api/c/${link.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(context.request, link.token)] } });
  expect(sent.status(), await sent.text()).toBe(201);
  const firstJob = (await sent.json()) as { id: string };

  // An account can't be made from a link that hasn't been used yet: there'd be nothing to tie it to.
  const unused = await createLink(admin, "Nobody Yet");
  const early = await context.request.post(`/api/c/${unused.token}/account`, { data: { email: "early@example.com", password: PASSWORD, name: "Nobody Yet", phone: "07700 900556" } });
  expect(early.status()).toBe(409);

  // Their tracking page offers it, with what they typed for the job already filled in.
  await page.goto(`/c/${link.token}`);
  await mapReady(page);
  await openListOnPhone(page);
  const offer = page.getByTestId("account-offer");
  await expect(offer).toHaveAttribute("data-state", "none");
  await expect(offer).toContainText("Save your details");
  await offer.click();
  const form = page.getByTestId("signup-form");
  await expect(form.getByLabel("Your name")).toHaveValue("Cora Customer");
  // Her text goes to the mobile she gave with her job. It is shown, not asked for again.
  await expect(form.getByTestId("signup-mobile-on-file")).toContainText("07••• •••555");
  await expect(form.getByLabel("Mobile")).toHaveCount(0);
  await form.getByLabel("Email").fill("cora@example.com");
  await form.getByLabel("Choose a password").fill(PASSWORD);
  await form.getByTestId("signup-submit").click();
  await enterCodes(page, admin, "cora@example.com", "07700 900555");

  // They land on their own page, with the job they already sent on it.
  await page.waitForURL("**/account");
  await mapReady(page);
  await openListOnPhone(page);
  await expect(page.getByTestId("job-row")).toHaveCount(1);
  await expect(page.getByTestId("job-row")).toContainText("Kitchen tap dripping");
  await page.getByTestId("mobile-sheet").getByRole("button").first().click();

  // Post a job: the same form as a link gives, with their name and number already in.
  await page.getByTestId("post-job").click();
  const wizard = page.getByTestId("wizard");
  await expect(wizard).toHaveAttribute("data-ready", "true");
  await page.getByTestId("category-electrical").click();
  await page.getByLabel("Give it a short title").fill("Hall light keeps tripping");
  await page.getByLabel("Describe the job").fill("The hall light trips the fuse board every time it rains.");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("upload-input").setInputFiles([path.join(SEED_MEDIA, "fuse-board.jpg")]);
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId("wizard-next").click();
  await page.getByLabel("Postcode of the property").fill("ls1 4ap");
  await page.getByTestId("postcode-find").click();
  await expect(page.getByTestId("postcode-found")).toContainText("Leeds");
  await page.getByTestId("timeframe-week").click();
  await page.getByTestId("budget-100-250").click();
  await page.getByTestId("wizard-next").click();
  await expect(page.getByLabel("Your name")).toHaveValue("Cora Customer");
  await expect(page.getByLabel("Mobile number")).toHaveValue("07700 900555");
  await page.getByTestId("wizard-next").click();
  await expect(wizard).toContainText("Signed in as cora@example.com");
  await page.getByTestId("tick-accurate").click({ position: { x: 22, y: 22 } });
  await page.getByTestId("wizard-send").click();

  await expect(page.getByTestId("sent-banner")).toContainText("That's sent, Cora.");
  await mapReady(page);
  // A moment after it is sent the map points at the new job, and on a phone its card docks at the
  // foot of the screen, in place of the list. Wait for that rather than race it, then put it away.
  const sentCard = page.getByTestId("job-popup");
  await expect(sentCard).toContainText("Hall light keeps tripping");
  await sentCard.getByRole("button", { name: "Close" }).click();
  await expect(sentCard).toBeHidden();
  await openListOnPhone(page);
  await expect(page.getByTestId("job-row")).toHaveCount(2);

  // It's on the admin's map like any other, marked as coming from her account, with its photo.
  const jobs = (await feed(admin)).jobs;
  const posted = jobs.find((j) => j.title === "Hall light keeps tripping")!;
  expect(posted).toMatchObject({ status: "open", source: "customer", linkId: null });
  expect(posted.customerAccountId).toBe(jobs.find((j) => j.id === firstJob.id)?.customerAccountId);
  expect(posted.customerAccountId).not.toBeNull();
  const mineFeed = (await (await context.request.get("/api/my/feed")).json()) as { jobs: { id: string; media: { url: string }[] }[] };
  const photo = mineFeed.jobs.find((j) => j.id === posted.id)!.media[0].url;
  expect(photo.startsWith("/api/my/media/")).toBe(true);
  expect((await context.request.get(photo)).status()).toBe(200);

  // The old link now knows it's her, and just points at her jobs.
  await page.goto(`/c/${link.token}`);
  await mapReady(page);
  await openListOnPhone(page);
  await expect(page.getByTestId("account-offer")).toHaveAttribute("data-state", "signed_in");

  // Sign out, and the same link on the same phone asks her to sign in instead.
  await page.goto("/account");
  await mapReady(page);
  await page.getByTestId("customer-account").click();
  await page.getByTestId("customer-signout").click();
  await expect(page.getByTestId("account-door")).toHaveAttribute("data-ready", "true");
  expect((await context.request.get("/api/my/feed")).status()).toBe(401);
  // Nobody else can read her photo once she's signed out, link or no link.
  expect((await context.request.get(photo)).status()).toBe(401);

  // The page has a side for each kind of account; hers is the customer's.
  await expect(page.getByTestId("door-tradesman")).toContainText("Reasons why");
  await page.getByTestId("door-open-customer").click();
  await page.getByLabel("Email").fill("CORA@example.com");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByTestId("signin-submit").click();
  await mapReady(page);
  await openListOnPhone(page);
  await expect(page.getByTestId("job-row")).toHaveCount(2);

  // A price is accepted for her. Signed in, on her phone and on a computer, ticking the boxes moves nothing.
  const ticky = await createTradesman(admin, "Tess Tick", "Tick Electrical");
  await moveJob(admin, posted.id, "awarded", { quoteId: await addPrice(admin, posted.id, ticky.id, 9000) });
  const computer = await visitor(browser);
  expect((await computer.context.request.post("/api/account/signin", { data: { email: "cora@example.com", password: PASSWORD } })).status()).toBe(200);
  await computer.page.goto("/account");
  await mapReady(computer.page);
  for (const [view, tap] of [[page, true], [computer.page, false]] as const) {
    await view.getByTestId("job-row").filter({ hasText: "Hall light" }).click();
    await view.getByTestId("open-info").click();
    const confirm = view.getByTestId("job-detail").getByTestId("confirm-terms");
    await confirm.getByTestId("paying-household").click();
    await tickEveryWay(confirm.getByTestId("agree-block"), tap);
  }
  await computer.context.close();
  await context.close();
});
