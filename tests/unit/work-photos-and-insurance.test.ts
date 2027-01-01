import { describe, expect, it } from "vitest";
import { acceptWithTerms } from "@/server/agreements";
import type { Db } from "@/server/db";
import { listEvents } from "@/server/events";
import { invoiceForJob, invoicesForTradesman, listInvoices, payInvoice } from "@/server/invoices";
import { deleteJob, requireJob } from "@/server/jobs";
import { getLink } from "@/server/links";
import { confirmJob, finishJob, moveJob } from "@/server/pipeline";
import { checksFor, decideProof, insuranceView, profileView, removeInsurance, setInsurance, setInsuranceDoc, trustOf } from "@/server/proofs";
import { deleteTradesman, getTradesman, listTradesmen } from "@/server/tradesmen";
import { adminFeed, customerLinkState, tradeFeed } from "@/server/views";
import { addWorkPhoto, assertRoomForWorkPhoto, removeWorkPhoto, WORK_PHOTOS_EACH, workPhotoCount, workPhotoFiles } from "@/server/workphotos";
import { ACCEPTED, addQuote, addTradesman, addWorkPhotos, BOOKED, DAY, makeDb, NOW, SECRET, SIGNER, usedLink } from "./helpers";

// Two things a tradesman adds that matter to money and to trust: photos of the work, without which
// they aren't paid, and their public liability insurance, which a customer is shown a tick for only
// once the admin has checked it and only while it is still running.

const PAYMENT = { paidAt: NOW, ref: "SLEAK SF-1001" };

/** A job that is Dan's to do, with Chris having priced it too and lost. */
function underWay(db: Db) {
  const { link, job } = usedLink(db);
  const dan = addTradesman(db).row;
  const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
  const quote = addQuote(db, job, dan);
  addQuote(db, job, chris, { amountPence: 12_000 });
  acceptWithTerms(db, job.id, quote.id, 13_300, {...ACCEPTED,ticked:ACCEPTED.ticked.map(t=>t==="wait"?"early":t)}, SIGNER, NOW);
  confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
  return { link, dan, chris, job: requireJob(db, job.id) };
}

const photo = (phase: "before" | "after", n = 1) => ({ phase, mime: "image/jpeg", fileKey: `2026-11/${phase}${n}.work.jpg`, bytes: 2048 });

describe("before and after photos", () => {
  it("can only be added by the tradesman whose job it is", () => {
    const db = makeDb();
    const { job, dan, chris } = underWay(db);
    const added = addWorkPhoto(db, job, dan, photo("before"), "tradesman", NOW);
    expect(added).toMatchObject({ job_id: job.id, tradesman_id: dan.id, phase: "before", added_by: "tradesman" });
    // Chris priced the same job and didn't get it.
    expect(() => addWorkPhoto(db, job, chris, photo("before", 2), "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "not_yours" }));
    expect(() => assertRoomForWorkPhoto(db, job, chris, "after")).toThrowError(expect.objectContaining({ code: "not_yours" }));
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing added before photos to SF-1001 Leak under the kitchen sink");
  });

  it("stop at a dozen of each", () => {
    const db = makeDb();
    const { job, dan } = underWay(db);
    for (let n = 1; n <= WORK_PHOTOS_EACH; n++) addWorkPhoto(db, job, dan, photo("after", n), "tradesman", NOW);
    expect(() => addWorkPhoto(db, job, dan, photo("after", 99), "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "media_limit" }));
    // The other half still has room.
    expect(addWorkPhoto(db, job, dan, photo("before"), "tradesman", NOW).phase).toBe("before");
    expect(workPhotoCount(db, job.id, dan.id)).toEqual({ before: 1, after: WORK_PHOTOS_EACH });
  });

  it("go to the tradesman who took them and to the admin, and to nobody else", () => {
    const db = makeDb();
    const { job, dan, chris, link } = underWay(db);
    addWorkPhotos(db, job, dan);
    const mine = tradeFeed(db, dan, NOW).jobs.find((j) => j.id === job.id);
    expect(mine?.work?.before).toHaveLength(1);
    expect(mine?.work?.after).toHaveLength(1);
    expect(mine?.work?.before[0].url).toMatch(new RegExp(`^/api/t/${dan.url_key}/jobs/${job.id}/photos/`));

    // The tradesman who lost the job can still see the job, and none of this.
    const theirs = tradeFeed(db, chris, NOW).jobs.find((j) => j.id === job.id);
    expect(theirs).toMatchObject({ won: false, work: null });
    expect(JSON.stringify(tradeFeed(db, chris, NOW))).not.toMatch(/work\.jpg|\/photos\//);

    // Nor are they among the job's own photos, which every tradesman who can see it is sent.
    expect(mine?.media).toEqual(theirs?.media);

    // The customer isn't sent them either.
    expect(JSON.stringify(customerLinkState(db, getLink(db, link.id)!, NOW))).not.toMatch(/work\.jpg|workPhotos|\/photos\/|\/work\//);

    const seen = adminFeed(db, NOW).jobs.find((j) => j.id === job.id);
    expect(seen?.workPhotos.map((p) => [p.phase, p.addedBy])).toEqual([["before", "tradesman"], ["after", "tradesman"]]);
    expect(seen?.workPhotos[0].url).toMatch(new RegExp(`^/api/admin/jobs/${job.id}/work/`));
  });

  it("a tradesman isn't paid without one of each, unless the admin says to pay anyway", () => {
    const db = makeDb();
    const { job, dan } = underWay(db);
    finishJob(db, job, dan, "tradesman", NOW);
    const invoice = invoiceForJob(db, job.id)!;
    expect(() => payInvoice(db, invoice.id, PAYMENT, NOW)).toThrowError(expect.objectContaining({ code: "needs_photos", message: expect.stringContaining("before or after photos") }));
    addWorkPhoto(db, requireJob(db, job.id), dan, photo("before"), "tradesman", NOW);
    expect(() => payInvoice(db, invoice.id, PAYMENT, NOW)).toThrowError(expect.objectContaining({ code: "needs_photos", message: expect.stringContaining("no after photos") }));
    // Dragging the card to Paid is the same rule.
    expect(() => moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT })).toThrowError(expect.objectContaining({ code: "needs_photos" }));
    expect(invoiceForJob(db, job.id)?.status).toBe("due");

    addWorkPhoto(db, requireJob(db, job.id), dan, photo("after"), "tradesman", NOW);
    expect(payInvoice(db, invoice.id, PAYMENT, NOW).status).toBe("paid");
  });

  it("paying anyway is the admin's to choose, one payment at a time", () => {
    const db = makeDb();
    const { job, dan } = underWay(db);
    finishJob(db, job, dan, "tradesman", NOW);
    expect(payInvoice(db, invoiceForJob(db, job.id)!.id, { ...PAYMENT, withoutPhotos: true }, NOW).status).toBe("paid");
  });

  it("each invoice says how many are in, to the admin and to its own tradesman", () => {
    const db = makeDb();
    const { job, dan } = underWay(db);
    finishJob(db, job, dan, "tradesman", NOW);
    expect(listInvoices(db)[0].photos).toEqual({ before: 0, after: 0 });
    addWorkPhotos(db, requireJob(db, job.id), dan);
    addWorkPhoto(db, requireJob(db, job.id), dan, photo("after", 2), "admin", NOW);
    expect(listInvoices(db)[0].photos).toEqual({ before: 1, after: 2 });
    expect(invoicesForTradesman(db, dan.id)[0].photos).toEqual({ before: 1, after: 2 });
    expect(adminFeed(db, NOW).jobs[0].invoice?.photos).toEqual({ before: 1, after: 2 });
  });

  it("can be taken off by whoever added them until the job is paid, and are then kept as they are", () => {
    const db = makeDb();
    const { job, dan, chris } = underWay(db);
    const before = addWorkPhoto(db, job, dan, photo("before"), "tradesman", NOW);
    const after = addWorkPhoto(db, job, dan, photo("after"), "tradesman", NOW);
    expect(() => removeWorkPhoto(db, job, chris, before.id)).toThrowError(expect.objectContaining({ code: "not_yours" }));
    expect(removeWorkPhoto(db, job, dan, before.id)).toBe("2026-11/before1.work.jpg");
    expect(() => removeWorkPhoto(db, job, dan, before.id)).toThrowError(expect.objectContaining({ status: 404 }));

    addWorkPhoto(db, job, dan, photo("before", 2), "tradesman", NOW);
    finishJob(db, job, dan, "tradesman", NOW);
    payInvoice(db, invoiceForJob(db, job.id)!.id, PAYMENT, NOW);
    expect(() => removeWorkPhoto(db, requireJob(db, job.id), dan, after.id)).toThrowError(expect.objectContaining({ code: "job_closed" }));
  });

  it("go with the job when it is deleted, and stay when only their tradesman is", () => {
    const db = makeDb();
    const { job, dan } = underWay(db);
    addWorkPhotos(db, job, dan);
    expect(workPhotoFiles(db, job.id)).toHaveLength(2);
    deleteTradesman(db, dan.id);
    // The record of the job outlives the tradesman who did it.
    expect(db.prepare("SELECT COUNT(*) AS n, COUNT(tradesman_id) AS owned FROM work_photos").get()).toEqual({ n: 2, owned: 0 });
    const files = deleteJob(db, job.id, NOW);
    expect(files.filter((f) => f.endsWith(".work.jpg"))).toHaveLength(2);
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_photos").get()).toEqual({ n: 0 });
  });
});

describe("public liability insurance", () => {
  const COVER = { insurer: "Northern Mutual", coverPounds: 2_000_000, expiresOn: "2027-06-30" };
  const dan = (db: Db, id: string) => getTradesman(db, id)!;
  const shown = (db: Db, id: string, now = NOW) => trustOf(db, dan(db, id), null, now).insured;
  const check = (db: Db, id: string, now = NOW) => checksFor(db, dan(db, id), now).find((c) => c.what === "insurance")!;

  it("is one of the things the admin checks, between the photo and the listings", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    expect(checksFor(db, t, NOW).map((c) => c.what)).toEqual(["id", "photo", "insurance", "google", "facebook", "yell", "company"]);
    expect(check(db, t.id)).toMatchObject({ state: "none", reason: "" });
  });

  it("added by the tradesman, waits for the admin: a customer sees no tick until it has been checked", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "tradesman", NOW);
    expect(check(db, t.id).state).toBe("waiting");
    expect(shown(db, t.id)).toBeNull();
    expect(listEvents(db)[0].summary).toContain("added their public liability insurance");

    decideProof(db, dan(db, t.id), "insurance", "yes", check(db, t.id).seen, NOW + 1000);
    expect(check(db, t.id).state).toBe("yes");
    expect(shown(db, t.id)).toEqual({ coverPounds: 2_000_000 });
  });

  it("typed in by the admin, is taken as checked", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, { ...COVER, coverPounds: null }, "admin", NOW);
    expect(check(db, t.id).state).toBe("yes");
    expect(shown(db, t.id)).toEqual({ coverPounds: null });
  });

  it("the tick goes by itself the day after the cover runs out, and they are told to add the new policy", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "admin", NOW);
    const lastDay = Date.UTC(2027, 5, 30, 12);
    expect(shown(db, t.id, lastDay)).toEqual({ coverPounds: 2_000_000 });
    expect(shown(db, t.id, lastDay + DAY)).toBeNull();
    expect(check(db, t.id, lastDay + DAY)).toMatchObject({ state: "waiting", reason: expect.stringContaining("ran out on Wed 30 Jun") });
    // It counts among the things they have to do again, so their screen says so.
    expect(tradeFeed(db, dan(db, t.id), lastDay).me.redo).toBe(0);
    expect(tradeFeed(db, dan(db, t.id), lastDay + DAY).me.redo).toBe(1);
    // And the admin can't tick cover that has run out.
    expect(() => decideProof(db, dan(db, t.id), "insurance", "yes", check(db, t.id).seen, lastDay + DAY)).toThrowError(expect.objectContaining({ code: "nothing_to_show" }));
  });

  it("a no takes it away from customers and tells the tradesman why; it can be undone", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "admin", NOW);
    decideProof(db, dan(db, t.id), "insurance", "no", check(db, t.id).seen, NOW + 1000);
    expect(check(db, t.id)).toMatchObject({ state: "no", reason: expect.stringContaining("couldn't confirm your public liability insurance") });
    expect(shown(db, t.id)).toBeNull();
    decideProof(db, dan(db, t.id), "insurance", "clear", check(db, t.id).seen, NOW + 2000);
    expect(check(db, t.id).state).toBe("waiting");
  });

  it("a decision lands only on the version the admin was looking at", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "tradesman", NOW);
    const seen = check(db, t.id).seen;
    // They swap the policy while the admin's screen still shows the old one.
    setInsurance(db, t.id, { ...COVER, insurer: "Somebody Else Ltd" }, "tradesman", NOW);
    expect(() => decideProof(db, dan(db, t.id), "insurance", "yes", seen, NOW + 1000)).toThrowError(expect.objectContaining({ code: "changed" }));
    expect(check(db, t.id).state).toBe("waiting");
  });

  it("changed by the tradesman, goes back to waiting; saved again unchanged, stays approved", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "admin", NOW);
    setInsurance(db, t.id, COVER, "tradesman", NOW + 1000);
    expect(check(db, t.id).state).toBe("yes");
    setInsurance(db, t.id, { ...COVER, coverPounds: 5_000_000 }, "tradesman", NOW + 2000);
    expect(check(db, t.id).state).toBe("waiting");
    expect(shown(db, t.id)).toBeNull();
  });

  it("a new photo of the certificate from the tradesman goes back to waiting too, and hands back the one it replaced", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "admin", NOW);
    expect(setInsuranceDoc(db, t.id, "2026-11/first.cover.jpg", "admin", NOW + 1000)).toBeNull();
    // The admin adding the photo doesn't undo their own approval.
    expect(check(db, t.id).state).toBe("yes");
    expect(setInsuranceDoc(db, t.id, "2026-11/second.cover.jpg", "tradesman", NOW + 2000)).toBe("2026-11/first.cover.jpg");
    expect(check(db, t.id).state).toBe("waiting");
  });

  it("the certificate is the admin's to open: its owner is told it is in, and never sent it back", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "tradesman", NOW);
    setInsuranceDoc(db, t.id, "2026-11/cert.cover.jpg", "tradesman", NOW);
    const mine = insuranceView(dan(db, t.id), "tradesman", NOW);
    expect(mine).toMatchObject({ insurer: "Northern Mutual", coverPounds: 2_000_000, expiresOn: "2027-06-30", hasDoc: true, docUrl: null, checked: false, expired: false, addedBy: "tradesman" });
    expect(JSON.stringify(profileView(db, dan(db, t.id), "tradesman", NOW, {}))).not.toContain("cert.cover");
    expect(insuranceView(dan(db, t.id), "admin", NOW).docUrl).toMatch(new RegExp(`^/api/admin/tradesmen/${t.id}/insurance\\?v=`));
    expect(listTradesmen(db, SECRET)[0].insurance).toMatchObject({ hasDoc: true, checked: false });
    // Nothing of it reaches a customer but the tick and the figure.
    setInsurance(db, t.id, COVER, "admin", NOW + 1000);
    expect(JSON.stringify(trustOf(db, dan(db, t.id), null, NOW + 1000))).not.toMatch(/Northern Mutual|2027-06-30|cover\.jpg/);
  });

  it("needs a real insurer and a sensible end date", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    expect(() => setInsurance(db, t.id, { ...COVER, insurer: " " }, "tradesman", NOW)).toThrowError(expect.objectContaining({ fields: { insurer: expect.any(String) } }));
    expect(() => setInsurance(db, t.id, { ...COVER, expiresOn: "2026-11-01" }, "tradesman", NOW)).toThrowError(/already run out/);
    expect(() => setInsurance(db, t.id, { ...COVER, expiresOn: "2036-01-01" }, "tradesman", NOW)).toThrowError(/long way off/);
    expect(() => setInsurance(db, t.id, { ...COVER, expiresOn: "next year" }, "tradesman", NOW)).toThrowError(expect.objectContaining({ status: 400 }));
    expect(() => setInsurance(db, t.id, { ...COVER, coverPounds: 0 }, "tradesman", NOW)).toThrowError(expect.objectContaining({ status: 400 }));
    expect(check(db, t.id).state).toBe("none");
    // And there is nothing to say yes to until something has been added.
    expect(() => decideProof(db, dan(db, t.id), "insurance", "yes", 0, NOW)).toThrowError(expect.objectContaining({ status: 404 }));
  });

  it("can be taken off altogether, and its certificate goes with the tradesman if they are deleted", () => {
    const db = makeDb();
    const t = addTradesman(db).row;
    setInsurance(db, t.id, COVER, "admin", NOW);
    setInsuranceDoc(db, t.id, "2026-11/cert.cover.jpg", "admin", NOW);
    expect(removeInsurance(db, t.id, NOW + 1000)).toBe("2026-11/cert.cover.jpg");
    expect(check(db, t.id)).toMatchObject({ state: "none" });
    expect(shown(db, t.id)).toBeNull();

    setInsuranceDoc(db, t.id, "2026-11/again.cover.jpg", "admin", NOW + 2000);
    expect(deleteTradesman(db, t.id).files).toContain("2026-11/again.cover.jpg");
  });

  it("shows beside a price while the customer is choosing, like the ID tick", () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const t = addTradesman(db).row;
    addQuote(db, job, t);
    setInsurance(db, t.id, COVER, "admin", NOW);
    const state = customerLinkState(db, getLink(db, link.id)!, NOW);
    expect(state.status === "used" && state.job.options[0].trust.insured).toEqual({ coverPounds: 2_000_000 });
  });
});
