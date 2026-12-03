import { describe, expect, it } from "vitest";
import { ACCEPT_IDS, acceptWording, BOOK_IDS, bookStatements, DEFAULT_PAY_TERMS, postStatements, TERMS_VERSION } from "@/lib/terms";
import { acceptWithTerms, agreementsByJob, confirmTerms, customerAgreement, customerToConfirm, noWorkBefore, tradesmanAgreement, tradesmanToConfirm } from "@/server/agreements";
import type { AgreementRow, Db } from "@/server/db";
import { getJob, insertMedia, type MediaOwner, requireJob, setJobStatus } from "@/server/jobs";
import { createLink, getLink, submitJobViaLink } from "@/server/links";
import { agreeToJob, confirmJob } from "@/server/pipeline";
import { awardQuote } from "@/server/quotes";
import { adminFeed, customerLinkState, tradeFeed } from "@/server/views";
import { ACCEPTED, addQuote, addTradesman, BOOKED, CUSTOMER_INPUT, DAY, makeDb, NOW, SECRET, SIGNER, usedLink } from "./helpers";

// Who agreed to what. The rule under all of it: a box is only ever ticked by the person it belongs to.
// The admin can accept a price or book a job in for somebody, and that person is then asked themselves.

const rows = (db: Db, jobId: string) => db.prepare("SELECT * FROM agreements WHERE job_id = ? ORDER BY created_at, rowid").all(jobId) as AgreementRow[];
const wording = (row: AgreementRow) => JSON.parse(row.wording) as { ticked: { id: string; text: string }[]; told: { id: string; text: string }[]; payingAs?: string; earlyStart?: boolean; pay?: unknown };

/** A job sent through a link, with one price on it at £95 from the tradesman, £133 to the customer. */
function priced(db: Db) {
  const { link, job } = usedLink(db);
  const dan = addTradesman(db).row;
  const quote = addQuote(db, job, dan);
  return { link, job, dan, quote };
}

/** A photo uploaded and not on a job yet. */
const picture = (db: Db, owner: MediaOwner) =>
  insertMedia(db, { kind: "image", mime: "image/jpeg", fileKey: `2026/12/${Math.random()}.jpg`, bytes: 10, width: null, height: null, duration: null, originalName: "", owner }, NOW).id;

describe("sending a job", () => {
  it("needs a photo or video of the customer's own, and leaves nothing behind without", () => {
    const db = makeDb();
    const mine = createLink(db, { customerName: "Priya Shah", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    const other = createLink(db, { customerName: "Mark Turner", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    const theirs = picture(db, { linkId: other.id });
    const refused = expect.objectContaining({ status: 400, fields: { mediaIds: expect.stringContaining("at least one photo or video") } });
    for (const mediaIds of [[], ["nope"], [theirs]]) {
      const input = { ...CUSTOMER_INPUT, mediaIds, agree: ["accurate"] };
      expect(() => submitJobViaLink(db, mine.id, input, NOW, SECRET, null, SIGNER)).toThrowError(refused);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM agreements").get()).toEqual({ n: 0 });
    expect(getLink(db, mine.id)?.job_id).toBeNull();
  });

  it("needs its box ticked, and without it no job is made and the link is still good", () => {
    const db = makeDb();
    const link = createLink(db, { customerName: "Priya Shah", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    expect(() => submitJobViaLink(db, link.id, { ...CUSTOMER_INPUT, agree: [] }, NOW, SECRET, null, SIGNER)).toThrowError(expect.objectContaining({ code: "agree_first" }));
    expect(db.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    expect(getLink(db, link.id)?.job_id).toBeNull();
  });

  it("writes down the sentence they ticked, word for word, with when and how", () => {
    const db = makeDb();
    const link = createLink(db, { customerName: "Priya Shah", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    const photo = picture(db, { linkId: link.id });
    const job = submitJobViaLink(db, link.id, { ...CUSTOMER_INPUT, mediaIds: [photo], agree: ["accurate"] }, NOW, SECRET, null, SIGNER);
    const [made] = rows(db, job.id);
    expect(made).toMatchObject({ party: "customer", stage: "post", terms_version: TERMS_VERSION, via: "link", address: "203.0.113.9", created_at: NOW });
    expect(wording(made).ticked).toEqual(postStatements());
  });

  it("is not written down at all when it wasn't the customer who sent it", () => {
    const db = makeDb();
    const link = createLink(db, { customerName: "Priya Shah", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    // No signer: the admin filling the form in for somebody. The job is made; nothing is recorded as agreed.
    const job = submitJobViaLink(db, link.id, { ...CUSTOMER_INPUT, agree: [] }, NOW, SECRET);
    expect(rows(db, job.id)).toEqual([]);
  });
});

describe("a customer accepting a price", () => {
  it("has to tick all six boxes: with one missing nothing is accepted and nothing is recorded", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    for (const ticked of [[], ["terms"], ["terms", "contract"], ["contract", "pay", "direct", "early"], ["terms", "contract", "pay", "early"]]) {
      expect(() => acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "household", ticked }, SIGNER, NOW)).toThrowError(expect.objectContaining({ code: "agree_first" }));
    }
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null });
    expect(rows(db, job.id)).toEqual([]);
  });

  it("is accepted and written down together, at the figure on their screen", () => {
    const db = makeDb();
    const { job, quote, dan } = priced(db);
    const done = acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW + 1000);
    expect(done).toMatchObject({ status: "awarded", awarded_quote_id: quote.id, accepted_by: "customer", paying_as: "household", early_start: 0 });
    const made = customerAgreement(db, done) as AgreementRow;
    expect(made).toMatchObject({ party: "customer", stage: "accept", quote_id: quote.id, tradesman_id: dan.id, amount_pence: 13_300, via: "link" });
    const kept = wording(made);
    // Every sentence as it was shown, built on the server from the figure and how they are paying.
    const shown = acceptWording(13_300, "household", DEFAULT_PAY_TERMS, "2026-11-27", true);
    // The six boxes, and the one way they chose for the work to start.
    expect(kept.ticked).toEqual([...shown.required, shown.start[1]]);
    expect(kept.ticked.at(-1)?.text).toBe("Wait until my 14 days to cancel are up. Nobody is sent out, and no materials are bought, before Sat 12 Dec.");
    expect(kept.told.slice(0, shown.notes.length)).toEqual(shown.notes);
    // And both sides' lists as they stood.
    expect(kept.told.slice(shown.notes.length).map((s) => s.id)).toEqual(["asked", "askedin", "askedout", "offeredin", "offeredout"]);
    expect(kept.told.at(-2)?.text).toBe("The price includes: The work described");
    expect(kept).toMatchObject({ payingAs: "household", earlyStart: false, pay: DEFAULT_PAY_TERMS });
    expect(customerToConfirm(db, done)).toBe(false);
  });

  it("can't have words put in their mouth: only ids are taken, and unknown ones are ignored", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "household", ticked: [...ACCEPT_IDS, "wait", "norefunds", "waiver"] }, SIGNER, NOW);
    const kept = wording(rows(db, job.id)[0]);
    expect(kept.ticked.map((s) => s.id)).toEqual([...ACCEPT_IDS, "wait"]);
    expect(JSON.stringify(kept)).not.toMatch(/norefunds|waiver/);
  });

  it("is told the new figure, and nothing is agreed, if the price moved while they were looking", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    expect(() => acceptWithTerms(db, job.id, quote.id, 12_000, ACCEPTED, SIGNER, NOW)).toThrowError(expect.objectContaining({ code: "price_changed" }));
    expect(requireJob(db, job.id).status).toBe("open");
    expect(rows(db, job.id)).toEqual([]);
  });

  it("a private customer has to say when the work should start: with no answer, or both, nothing is accepted", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    for (const ticked of [[...ACCEPT_IDS], [...ACCEPT_IDS, "early", "wait"], [...ACCEPT_IDS, "soon"]]) {
      expect(() => acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "household", ticked }, SIGNER, NOW)).toThrowError(expect.objectContaining({ code: "agree_first", message: "Say when you'd like the work to start." }));
    }
    // The acceptance is undone along with it: the job is still open and nothing is on record.
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null, accepted_at: null });
    expect(rows(db, job.id)).toEqual([]);
  });

  it("asking for an early start is their choice, and without it no work starts for fourteen days", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    const waited = acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    // Accepted on 27 November: they can cancel up to and including 11 December, so work can start on the 12th.
    expect(noWorkBefore(waited, "2026-11-27")).toBe("2026-12-12");
    expect(noWorkBefore(waited, "2026-12-11")).toBe("2026-12-12");
    expect(noWorkBefore(waited, "2026-12-12")).toBeNull();

    const other = makeDb();
    const second = priced(other);
    const early = acceptWithTerms(other, second.job.id, second.quote.id, 13_300, { payingAs: "household", ticked: [...ACCEPT_IDS, "early"] }, SIGNER, NOW);
    expect(early.early_start).toBe(1);
    expect(noWorkBefore(early, "2026-11-27")).toBeNull();
    expect(wording(rows(other, second.job.id)[0])).toMatchObject({ earlyStart: true });
    expect(wording(rows(other, second.job.id)[0]).ticked.map((s) => s.id)).toEqual([...ACCEPT_IDS, "early"]);
  });

  it("a business has no cooling-off to wait out, and is never recorded as asking to start early", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    const done = acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "business", ticked: [...ACCEPT_IDS, "early"] }, SIGNER, NOW);
    expect(done).toMatchObject({ paying_as: "business", early_start: null });
    expect(noWorkBefore(done, "2026-11-27")).toBeNull();
    const kept = wording(rows(db, job.id)[0]);
    expect(kept.ticked.map((s) => s.id)).toEqual([...ACCEPT_IDS]);
    expect(kept.told.find((s) => s.id === "late")?.text).toContain("8% a year above");
  });
});

describe("a price accepted for a customer", () => {
  it("is theirs to confirm: the admin accepting writes nothing down, and they are asked", () => {
    const db = makeDb();
    const { job, quote, link } = priced(db);
    const awarded = awardQuote(db, job.id, quote.id, NOW);
    expect(rows(db, job.id)).toEqual([]);
    expect(customerToConfirm(db, awarded)).toBe(true);
    const state = customerLinkState(db, getLink(db, link.id)!, NOW);
    expect(state.status === "used" && state.job.terms).toMatchObject({ toConfirm: true, agreedAt: null, payingAs: null, cancelBy: null });
    // And the admin is told it is waiting on them.
    expect(adminFeed(db, NOW).jobs[0]).toMatchObject({ customerToConfirm: true, agreements: [] });
  });

  it("the same goes for the admin pressing accept from their preview of the customer's page", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    const awarded = awardQuote(db, job.id, quote.id, NOW, { by: "customer", sawPence: 13_300, pressedBy: "admin" });
    expect(awarded.accepted_by).toBe("admin");
    expect(customerToConfirm(db, awarded)).toBe(true);
  });

  it("is confirmed at the agreed figure only, with every box ticked, and once", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    awardQuote(db, job.id, quote.id, NOW, { by: "admin", pricePence: 15_000 });
    const awarded = requireJob(db, job.id);
    expect(() => confirmTerms(db, awarded, 13_300, ACCEPTED, SIGNER, NOW + 1000)).toThrowError(expect.objectContaining({ code: "price_changed" }));
    expect(() => confirmTerms(db, awarded, 15_000, { payingAs: "household", ticked: ["terms"] }, SIGNER, NOW + 1000)).toThrowError(expect.objectContaining({ code: "agree_first" }));
    expect(rows(db, job.id)).toEqual([]);

    const done = confirmTerms(db, awarded, 15_000, ACCEPTED, SIGNER, NOW + 2000);
    expect(done).toMatchObject({ paying_as: "household", early_start: 0 });
    expect(rows(db, job.id)).toHaveLength(1);
    expect(rows(db, job.id)[0]).toMatchObject({ stage: "accept", amount_pence: 15_000, created_at: NOW + 2000 });
    expect(customerToConfirm(db, done)).toBe(false);
    // Confirming again changes nothing.
    confirmTerms(db, done, 15_000, { payingAs: "business", ticked: [...ACCEPT_IDS] }, SIGNER, NOW + 3000);
    expect(rows(db, job.id)).toHaveLength(1);
    expect(requireJob(db, job.id).paying_as).toBe("household");
  });

  it("can't be confirmed when there is nothing agreed", () => {
    const db = makeDb();
    const { job } = priced(db);
    expect(() => confirmTerms(db, job, 13_300, ACCEPTED, SIGNER, NOW)).toThrowError(expect.objectContaining({ code: "nothing_to_confirm" }));
  });

  it("isn't asked for where the admin is handling prices themselves, or where it was agreed before there were terms", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    awardQuote(db, job.id, quote.id, NOW);
    db.prepare("UPDATE jobs SET show_prices = 0 WHERE id = ?").run(job.id);
    expect(customerToConfirm(db, requireJob(db, job.id))).toBe(false);
    db.prepare("UPDATE jobs SET show_prices = 1, legacy_terms = 1 WHERE id = ?").run(job.id);
    expect(customerToConfirm(db, requireJob(db, job.id))).toBe(false);
  });

  it("an agreement belongs to the acceptance it was made for: reopen the job and accept again, and they are asked again", () => {
    const db = makeDb();
    const { job, quote } = priced(db);
    acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    setJobStatus(db, job.id, "open", NOW + DAY);
    expect(requireJob(db, job.id)).toMatchObject({ awarded_quote_id: null, early_start: null, legacy_terms: 0 });
    const again = awardQuote(db, job.id, quote.id, NOW + 2 * DAY);
    // The old tick is still on file, and doesn't count for this.
    expect(rows(db, job.id)).toHaveLength(1);
    expect(customerAgreement(db, again)).toBeUndefined();
    expect(customerToConfirm(db, again)).toBe(true);
  });
});

describe("a tradesman booking a job in", () => {
  function awarded(db: Db) {
    const made = priced(db);
    acceptWithTerms(db, made.job.id, made.quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    return { ...made, job: requireJob(db, made.job.id) };
  }

  it("has to tick all five: without them the job isn't booked in", () => {
    const db = makeDb();
    const { job, dan } = awarded(db);
    expect(() => confirmJob(db, job, dan, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "agree_first" }));
    expect(() => confirmJob(db, job, dan, "tradesman", NOW, { ...BOOKED, ticked: BOOK_IDS.filter((id) => id !== "photos") })).toThrowError(expect.objectContaining({ code: "agree_first" }));
    expect(requireJob(db, job.id).status).toBe("awarded");
    expect(tradesmanAgreement(db, job)).toBeUndefined();
  });

  it("books it in and writes down all five, with their own price beside them", () => {
    const db = makeDb();
    const { job, dan, quote } = awarded(db);
    const booked = confirmJob(db, job, dan, "tradesman", NOW + 1000, BOOKED);
    expect(booked.status).toBe("in_progress");
    const made = tradesmanAgreement(db, booked) as AgreementRow;
    expect(made).toMatchObject({ party: "tradesman", stage: "book", tradesman_id: dan.id, quote_id: quote.id, amount_pence: 9_500, via: "pin" });
    expect(wording(made).ticked).toEqual(bookStatements());
    expect(tradesmanToConfirm(db, booked)).toBe(false);
  });

  it("booked in for them by the admin, the job moves and the boxes wait for the tradesman", () => {
    const db = makeDb();
    const { job, dan } = awarded(db);
    const booked = confirmJob(db, job, dan, "admin", NOW + 1000);
    expect(booked.status).toBe("in_progress");
    expect(tradesmanAgreement(db, booked)).toBeUndefined();
    expect(tradesmanToConfirm(db, booked)).toBe(true);
    expect(tradeFeed(db, dan, NOW).jobs[0]).toMatchObject({ won: true, toAgree: true });
    expect(adminFeed(db, NOW).jobs[0].tradesmanToConfirm).toBe(true);

    expect(() => agreeToJob(db, booked, dan, { ...BOOKED, ticked: ["care"] }, NOW + 2000)).toThrowError(expect.objectContaining({ code: "agree_first" }));
    agreeToJob(db, booked, dan, BOOKED, NOW + 2000);
    expect(tradesmanToConfirm(db, requireJob(db, job.id))).toBe(false);
    expect(tradeFeed(db, dan, NOW).jobs[0].toAgree).toBe(false);
    // Once is enough.
    agreeToJob(db, requireJob(db, job.id), dan, BOOKED, NOW + 3000);
    expect(rows(db, job.id).filter((r) => r.party === "tradesman")).toHaveLength(1);
  });

  it("is only ever the tradesman whose job it is", () => {
    const db = makeDb();
    const { job, dan } = awarded(db);
    const other = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    expect(() => confirmJob(db, job, other, "tradesman", NOW, BOOKED)).toThrowError(expect.objectContaining({ code: "not_yours" }));
    expect(() => agreeToJob(db, job, dan, BOOKED, NOW)).toThrowError(expect.objectContaining({ code: "not_booked" }));
    const booked = confirmJob(db, job, dan, "admin", NOW);
    expect(() => agreeToJob(db, booked, other, BOOKED, NOW)).toThrowError(expect.objectContaining({ code: "not_yours" }));
  });
});

describe("who is sent what somebody agreed", () => {
  function both(db: Db) {
    const made = priced(db);
    acceptWithTerms(db, made.job.id, made.quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    confirmJob(db, requireJob(db, made.job.id), made.dan, "tradesman", NOW + 1000, BOOKED);
    return made;
  }

  it("the admin gets every agreement on the job, word for word, oldest first", () => {
    const db = makeDb();
    const { job } = both(db);
    const all = agreementsByJob(db, [job.id]).get(job.id) ?? [];
    expect(all.map((a) => [a.party, a.stage, a.what])).toEqual([
      ["customer", "accept", "Accepted the price"],
      ["tradesman", "book", "Booked it in"],
    ]);
    expect(all[0]).toMatchObject({ amountPence: 13_300, payingAs: "Private customer", earlyStart: false, via: "link", at: NOW });
    expect(all[0].ticked[1].text).toContain("£133");
    expect(all[1].ticked).toHaveLength(7);
    expect(adminFeed(db, NOW).jobs[0].agreements).toHaveLength(2);
  });

  it("a tradesman is sent nothing of the customer's: not what they ticked, not how they are paying, not what they pay", () => {
    const db = makeDb();
    const { dan } = both(db);
    const sent = JSON.stringify(tradeFeed(db, dan, NOW + 2000));
    for (const never of ["agreements", "payingAs", "household", "13300", "£133", "Private customer", "bill", "cancelBy"]) expect(sent, never).not.toContain(never);
  });

  it("the tradesman who has the job is told the day not to start before, and nobody else is", () => {
    const db = makeDb();
    const { job, dan } = both(db);
    const other = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    expect(tradeFeed(db, dan, NOW + 2000).jobs.find((j) => j.id === job.id)?.notBefore).toBe("2026-12-12");
    // Somebody who never priced it can't see a job that is no longer open at all.
    expect(tradeFeed(db, other, NOW + 2000).jobs.find((j) => j.id === job.id)).toBeUndefined();
    expect(adminFeed(db, NOW + 2000).jobs[0].notBefore).toBe("2026-12-12");
  });

  it("the customer is told when they agreed and the last day they can cancel", () => {
    const db = makeDb();
    const { link } = both(db);
    const state = customerLinkState(db, getLink(db, link.id)!, NOW + 2000);
    expect(state.status === "used" && state.job.terms).toMatchObject({ toConfirm: false, agreedAt: NOW, payingAs: "household", cancelBy: "2026-12-11" });
    // Once the fourteen days are up there is nothing to say.
    const later = customerLinkState(db, getLink(db, link.id)!, NOW + 20 * DAY);
    expect(later.status === "used" && later.job.terms.cancelBy).toBeNull();
    // And the customer's page never carries the tradesman's side of it.
    expect(JSON.stringify(state)).not.toMatch(/9500|Booked it in|reasonable care/);
  });

  it("a deleted job takes its agreements with it", () => {
    const db = makeDb();
    const { job } = both(db);
    db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
    expect(getJob(db, job.id)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM agreements").get()).toEqual({ n: 0 });
  });
});
