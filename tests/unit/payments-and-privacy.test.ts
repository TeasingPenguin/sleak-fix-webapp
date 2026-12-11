import { describe, expect, it } from "vitest";
import { maskAccountNumber, normaliseAccountNumber, normaliseSortCode } from "@/lib/money";
import { bankSchema, tradeProfileSchema } from "@/lib/schemas";
import { createCustomerAccount } from "@/server/accounts";
import type { Db } from "@/server/db";
import { listEvents } from "@/server/events";
import { attachMedia, getJob, insertMedia, pendingMedia, requireJob, updateJob, type MediaOwner } from "@/server/jobs";
import { submitJobViaAccount } from "@/server/links";
import { moveJob } from "@/server/pipeline";
import { hasDemoData, removeDemoData, seedDemo } from "@/server/seed";
import { bankAdminView, bankView, clearBank, getTradesman, listTradesmen, markBankChecked, readBank, setBank, updateProfile } from "@/server/tradesmen";
import { adminFeed, customerAccountFeed, customerLinkState, tradeAccountView, tradeFeed, tradePaymentView } from "@/server/views";
import { addTradesman, awardedJob, CUSTOMER_INPUT, DAY, HOUR, makeDb, NOW, PASSWORD, quickAccount, SECRET, SIGNER, tempDir, usedLink } from "./helpers";

const BANK = { accountName: "Hartley Plumbing Ltd", sortCode: "40-47-84", accountNumber: "70872490" };
// About who is sent what once a payment is on record, so it says "pay anyway". The photos rule has tests of its own.
const PAYMENT = { paidAt: NOW, ref: "SLEAK SF-1001", withoutPhotos: true };

async function customerAccount(db: Db, name = "Priya Shah", email = "priya@example.com") {
  const { link, job } = usedLink(db, name);
  const account = await createCustomerAccount(db, { linkId: link.id, jobId: job.id, isDemo: false, email, password: PASSWORD, name, phone: "07700 900163" }, NOW);
  return { link, job, account };
}

function upload(db: Db, owner: MediaOwner, name: string) {
  return insertMedia(db, { kind: "image", mime: "image/jpeg", fileKey: `2026/11/${name}.jpg`, bytes: 1000, width: 800, height: 600, duration: null, originalName: `${name}.jpg`, owner }, NOW);
}

describe("bank details as typed", () => {
  it("sort codes are tidied into one shape however they were written", () => {
    expect(normaliseSortCode("404784")).toBe("40-47-84");
    expect(normaliseSortCode("40 47 84")).toBe("40-47-84");
    expect(normaliseSortCode(" 40-47-84 ".trim())).toBe("40-47-84");
    expect(normaliseSortCode("40478")).toBeNull();
    expect(normaliseSortCode("4047845")).toBeNull();
    expect(normaliseSortCode("40-47-8a")).toBeNull();
  });

  it("account numbers are eight digits, with older short ones padded out", () => {
    expect(normaliseAccountNumber("70872490")).toBe("70872490");
    expect(normaliseAccountNumber("7087 2490")).toBe("70872490");
    expect(normaliseAccountNumber("872490")).toBe("00872490");
    expect(normaliseAccountNumber("12345")).toBeNull();
    expect(normaliseAccountNumber("123456789")).toBeNull();
    expect(maskAccountNumber("70872490")).toBe("••••2490");
  });

  it("the form's rules tidy what is saved and say what's wrong in plain words", () => {
    expect(bankSchema.parse({ accountName: "  Hartley Plumbing Ltd ", sortCode: "404784", accountNumber: "7087 2490" })).toEqual(BANK);
    const bad = bankSchema.safeParse({ accountName: "H", sortCode: "12", accountNumber: "abc" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.message)).toEqual(["Enter the name on the account", "A sort code is 6 digits", "An account number is 8 digits"]);
  });

  it("VAT numbers and UTRs are optional, but have to look right when given", () => {
    const base = { name: "Dan Hartley", businessName: "", phone: "", email: "", address: "", basePostcode: "" };
    expect(tradeProfileSchema.parse({ ...base, vatNumber: "gb 123 4567 89", utr: "12345 67890" })).toMatchObject({ vatNumber: "GB123456789", utr: "1234567890" });
    expect(tradeProfileSchema.parse({ ...base, vatNumber: "", utr: "" })).toMatchObject({ vatNumber: "", utr: "" });
    expect(tradeProfileSchema.safeParse({ ...base, vatNumber: "12345", utr: "" }).success).toBe(false);
    expect(tradeProfileSchema.safeParse({ ...base, vatNumber: "", utr: "123" }).success).toBe(false);
  });
});

describe("bank details on file", () => {
  it("are stored encrypted: the database never holds the account number in the clear", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const saved = setBank(db, dan.id, BANK, "tradesman", NOW, SECRET);
    expect(saved.bank_enc).toBeTruthy();
    expect(JSON.stringify(saved)).not.toContain("70872490");
    expect(JSON.stringify(saved)).not.toContain("Hartley Plumbing Ltd");
    expect(readBank(saved, SECRET)).toEqual(BANK);
    // The wrong key, or the key for something else, reads nothing rather than rubbish.
    expect(readBank(saved, "a-different-secret-entirely")).toBeNull();
  });

  it("start out unchecked when the tradesman enters them, checked when the admin does", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    expect(setBank(db, dan.id, BANK, "tradesman", NOW, SECRET)).toMatchObject({ bank_checked_at: null, bank_updated_by: "tradesman", bank_updated_at: NOW });
    expect(markBankChecked(db, dan.id, NOW + HOUR).bank_checked_at).toBe(NOW + HOUR);

    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    expect(setBank(db, aisha.id, BANK, "admin", NOW, SECRET)).toMatchObject({ bank_checked_at: NOW, bank_updated_by: "admin" });
  });

  it("go back to unchecked the moment the tradesman changes them, and the admin is told", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    setBank(db, dan.id, BANK, "tradesman", NOW, SECRET);
    markBankChecked(db, dan.id, NOW);

    const changed = setBank(db, dan.id, { ...BANK, accountNumber: "11112222" }, "tradesman", NOW + DAY, SECRET);
    expect(changed).toMatchObject({ bank_checked_at: null, bank_updated_at: NOW + DAY });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing changed their bank details. Check with them before you next pay");
  });

  it("stay checked if the tradesman just saves the same details again", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    setBank(db, dan.id, BANK, "tradesman", NOW, SECRET);
    markBankChecked(db, dan.id, NOW + HOUR);
    const before = listEvents(db).length;
    expect(setBank(db, dan.id, BANK, "tradesman", NOW + DAY, SECRET)).toMatchObject({ bank_checked_at: NOW + HOUR, bank_updated_at: NOW });
    expect(listEvents(db)).toHaveLength(before);
  });

  it("are shown back to the tradesman with the account number masked, and to the admin in full", () => {
    const db = makeDb();
    const dan = setBank(db, addTradesman(db).row.id, BANK, "tradesman", NOW, SECRET);
    expect(bankView(dan, SECRET)).toEqual({ accountName: "Hartley Plumbing Ltd", sortCode: "40-47-84", accountNumberMasked: "••••2490", updatedAt: NOW, updatedBy: "tradesman", checked: false });
    expect(bankAdminView(dan, SECRET)).toEqual({ ...BANK, updatedAt: NOW, updatedBy: "tradesman", checkedAt: null });
  });

  it("can be removed, and there's nothing to check when there are none", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    expect(() => markBankChecked(db, dan.id, NOW)).toThrowError(/no bank details/);
    setBank(db, dan.id, BANK, "admin", NOW, SECRET);
    const cleared = clearBank(db, dan.id, "tradesman", NOW + HOUR);
    expect(cleared).toMatchObject({ bank_enc: null, bank_checked_at: null });
    expect(bankView(cleared, SECRET)).toBeNull();
  });
});

describe("a tradesman's saved details", () => {
  it("are theirs to change, and a change is logged for the admin", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const saved = updateProfile(db, dan.id, { phone: "07700 900999", address: "Unit 4, Mill Yard\nManchester", vatNumber: "GB123456789", utr: "1234567890" }, "tradesman", NOW);
    expect(saved).toMatchObject({ name: "Dan Hartley", business_name: "Hartley Plumbing", phone: "07700 900999", address: "Unit 4, Mill Yard\nManchester", vat_number: "GB123456789", utr: "1234567890" });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing updated their details");
  });

  it("leave everything else about the tradesman alone", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const saved = updateProfile(db, dan.id, { address: "Unit 4" }, "admin", NOW);
    expect(saved).toMatchObject({ pin_enc: dan.pin_enc, pin_version: dan.pin_version, trades: dan.trades, active: 1, url_key: dan.url_key });
  });
});

describe("who sees the money", () => {
  /** A finished, paid job with a customer price on it, and the tradesman who did it. */
  async function settled() {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    updateJob(db, job.id, { customerPricePence: 123_457 }, NOW, SECRET);
    setBank(db, tradesman.id, BANK, "tradesman", NOW, SECRET);
    moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT });
    const account = await quickAccount(db, tradesman);
    return { db, job: requireJob(db, job.id), tradesman: getTradesman(db, tradesman.id)!, account };
  }

  it("the admin sees what the customer is charged, the invoice and that the customer has an account", async () => {
    const { db, job } = await settled();
    const mine = adminFeed(db, NOW).jobs.find((j) => j.id === job.id)!;
    expect(mine.customerPricePence).toBe(123_457);
    expect(mine.invoice).toMatchObject({ number: "INV-1001", status: "paid", totalPence: 9500, paidRef: "SLEAK SF-1001" });
    expect(mine.statusChangedAt).toBe(NOW);
    expect(mine.customerAccountId).toBeNull();
  });

  it("a tradesman's map never carries what the customer is charged, an invoice, bank details or a login", async () => {
    const { db, tradesman, account } = await settled();
    const feed = tradeFeed(db, tradesman, NOW, "account");
    const text = JSON.stringify(feed);
    expect(text).not.toContain("123457");
    expect(text).not.toContain("customerPrice");
    expect(text).not.toContain("invoice");
    expect(text).not.toContain("70872490");
    expect(text).not.toContain("2490");
    expect(text).not.toContain(account.email);
    expect(feed.me).toMatchObject({ access: "account", hasAccount: true });
    // The job itself is still theirs to see.
    expect(feed.jobs[0]).toMatchObject({ won: true, status: "completed" });
  });

  it("says how they got in, so the app knows whether to offer signing in or creating an account", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    expect(tradeFeed(db, dan, NOW).me).toMatchObject({ access: "pin", hasAccount: false });
    expect(tradeFeed(db, dan, NOW, "admin").me).toMatchObject({ access: "admin", hasAccount: false });
  });

  it("a tradesman's account shows their own invoices and a masked account number, never the full one", async () => {
    const { db, tradesman, account } = await settled();
    const view = tradeAccountView(db, tradesman, "tradesman", SECRET);
    expect(view.account).toEqual({ email: account.email, createdAt: NOW });
    expect(view.invoices).toHaveLength(1);
    expect(view).toMatchObject({ duePence: 0, paidPence: 9500, viewer: "tradesman" });
    expect(view.bank).toMatchObject({ accountNumberMasked: "••••2490", checked: false });
    const text = JSON.stringify(view);
    expect(text).not.toContain("70872490");
    expect(text).not.toContain("123457");
    expect(text).not.toContain("scrypt$");
  });

  it("one tradesman's account never shows another's invoices", async () => {
    const { db } = await settled();
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    const view = tradeAccountView(db, aisha, "tradesman", SECRET);
    expect(view.invoices).toEqual([]);
    expect(view).toMatchObject({ duePence: 0, paidPence: 0, bank: null, account: null });
  });

  it("the admin gets the bank details in full, but only by opening that tradesman, never in the list", async () => {
    const { db, tradesman } = await settled();
    expect(tradePaymentView(db, tradesman, SECRET).bank).toMatchObject(BANK);

    const listed = listTradesmen(db, SECRET);
    expect(listed[0]).toMatchObject({ bank: { checked: false, updatedBy: "tradesman" }, duePence: 0, paidPence: 9500, invoiceCount: 1, account: { email: "dan@example.com", active: true } });
    const text = JSON.stringify(listed);
    expect(text).not.toContain("70872490");
    expect(text).not.toContain("Hartley Plumbing Ltd");
    expect(text).not.toContain("scrypt$");
  });
});

describe("a customer's account", () => {
  it("lists every job of theirs and nobody else's, without a price in sight", async () => {
    const db = makeDb();
    const mine = await customerAccount(db);
    const theirs = await customerAccount(db, "Mark Turner", "mark@example.com");
    const second = submitJobViaAccount(db, mine.account, { ...CUSTOMER_INPUT, title: "Radiator not heating" }, NOW + HOUR, SECRET);

    // Somebody prices and wins the first one.
    const dan = addTradesman(db).row;
    db.prepare("INSERT INTO quotes (id, job_id, tradesman_id, amount_pence, status, created_at, updated_at) VALUES ('q1', ?, ?, 77700, 'submitted', ?, ?)").run(mine.job.id, dan.id, NOW, NOW);
    moveJob(db, mine.job.id, "in_progress", { now: NOW, quoteId: "q1" });
    updateJob(db, mine.job.id, { customerPricePence: 123_457 }, NOW, SECRET);

    const feed = customerAccountFeed(db, mine.account, NOW + 2 * HOUR);
    expect(feed.jobs.map((j) => j.id)).toEqual([second.id, mine.job.id]);
    expect(feed.jobs.every((j) => j.role === "customer")).toBe(true);
    expect(feed.jobs[1]).toMatchObject({ status: "in_progress", quoteCount: 1, awardedTo: "Hartley Plumbing" });

    const text = JSON.stringify(feed);
    expect(text).not.toContain(theirs.job.id);
    expect(text).not.toContain("77700");
    expect(text).not.toContain("123457");
    expect(text).not.toContain("07700 900211");
    expect(text).not.toContain("adminNotes");
  });

  it("a job posted from the account lands on the map like any other, tied to the account", async () => {
    const db = makeDb();
    const { account } = await customerAccount(db);
    const job = submitJobViaAccount(db, account, { ...CUSTOMER_INPUT, title: "Radiator not heating" }, NOW, SECRET);
    expect(getJob(db, job.id)).toMatchObject({ status: "open", source: "customer", customer_account_id: account.id, link_id: null, is_demo: 0 });
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)).toMatchObject({ customerAccountId: account.id, source: "customer", origin: { how: "account", keyName: null } });
  });

  it("serves its photos from the account's own address, not a link's", async () => {
    const db = makeDb();
    const { account, job } = await customerAccount(db);
    upload(db, { jobId: job.id, sort: 0 } as never, "sink");
    const feed = customerAccountFeed(db, account, NOW);
    expect(feed.jobs[0].media[0].url.startsWith("/api/my/media/")).toBe(true);
  });

  it("stops listing a job once the admin archives it", async () => {
    const db = makeDb();
    const { account, job } = await customerAccount(db);
    moveJob(db, job.id, "archived", { now: NOW });
    expect(customerAccountFeed(db, account, NOW).jobs).toEqual([]);
  });

  it("keeps half-finished uploads to itself: one account can't attach another's photos", async () => {
    const db = makeDb();
    const mine = await customerAccount(db);
    const theirs = await customerAccount(db, "Mark Turner", "mark@example.com");
    const myPhoto = upload(db, { accountId: mine.account.id }, "mine");
    const theirPhoto = upload(db, { accountId: theirs.account.id }, "theirs");
    expect(pendingMedia(db, { accountId: mine.account.id }).map((m) => m.id)).toEqual([myPhoto.id]);

    // A customer's job needs a photo, and somebody else's doesn't count.
    const before = db.prepare("SELECT COUNT(*) AS n FROM jobs").get();
    for (const mediaIds of [[], [theirPhoto.id]]) {
      expect(() => submitJobViaAccount(db, mine.account, { ...CUSTOMER_INPUT, mediaIds, agree: ["accurate"] }, NOW, SECRET, { ...SIGNER, via: "account" })).toThrowError(expect.objectContaining({ status: 400 }));
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual(before);

    const job = submitJobViaAccount(db, mine.account, { ...CUSTOMER_INPUT, mediaIds: [theirPhoto.id, myPhoto.id] }, NOW, SECRET);
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)?.media.map((m) => m.id)).toEqual([myPhoto.id]);
    expect(pendingMedia(db, { accountId: theirs.account.id }).map((m) => m.id)).toEqual([theirPhoto.id]);
    // And nothing stops the same check working the other way round.
    expect(attachMedia(db, job.id, [theirPhoto.id], { accountId: mine.account.id })).toBe(0);
  });

  it("the link they came in through knows whether there's an account, and whether it's signed in here", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    expect(customerLinkState(db, link, NOW)).toMatchObject({ status: "used", account: "none" });

    const account = await createCustomerAccount(db, { linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, NOW);
    expect(customerLinkState(db, link, NOW)).toMatchObject({ account: "exists" });
    expect(customerLinkState(db, link, NOW, account)).toMatchObject({ account: "signed_in" });

    const other = await customerAccount(db, "Mark Turner", "mark@example.com");
    expect(customerLinkState(db, link, NOW, other.account)).toMatchObject({ account: "exists" });
  });
});

describe("removing the demo data", () => {
  it("takes demo invoices and demo accounts with it, and leaves real ones alone", async () => {
    const db = makeDb();
    seedDemo(db, { now: NOW, secret: SECRET, uploadsRoot: tempDir(), mediaDir: "/nonexistent" });
    const demoJob = adminFeed(db, NOW).jobs.find((j) => j.quotes.length > 0)!;
    moveJob(db, demoJob.id, "completed", { now: NOW, quoteId: demoJob.quotes[0].id });
    moveJob(db, demoJob.id, "awarded", { now: NOW, quoteId: demoJob.quotes[0].id });
    moveJob(db, demoJob.id, "completed", { now: NOW });
    const demoTradesman = getTradesman(db, demoJob.quotes[0].tradesman!.id)!;
    await quickAccount(db, demoTradesman, "demo@example.com");

    const real = awardedJob(db);
    moveJob(db, real.job.id, "completed", { now: NOW });
    await quickAccount(db, real.tradesman, "real@example.com");

    expect(db.prepare("SELECT COUNT(*) AS n FROM invoices").get()).toEqual({ n: 2 });
    removeDemoData(db);
    expect(hasDemoData(db)).toBe(false);
    expect(db.prepare("SELECT number FROM invoices").all()).toHaveLength(1);
    expect(db.prepare("SELECT email FROM accounts").all()).toEqual([{ email: "real@example.com" }]);
    expect(adminFeed(db, NOW).jobs.map((j) => j.id)).toEqual([real.job.id]);
  });
});
