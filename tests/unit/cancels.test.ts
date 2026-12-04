import { describe, expect, it } from "vitest";
import { adminCancel, cancelFacts, customerCancel, decideCancel, requestCancel, tradeAgreesToCancel, tradeCancel, withdrawCancel } from "@/server/cancels";
import { requireJob } from "@/server/jobs";
import { addJob, addTradesman, awardedJob, makeDb, NOW } from "./helpers";

const DAY = 86_400_000;

describe("a customer asking to cancel", () => {
  it("only applies to a job with an accepted price, one request at a time, and cancels nothing by itself", () => {
    const db = makeDb();
    const open = addJob(db);
    expect(customerCancel(db, open, NOW)).toBeNull();
    expect(() => requestCancel(db, open.id, "", NOW)).toThrow(/can't be cancelled/);

    const { job } = awardedJob(db);
    expect(customerCancel(db, job, NOW)).toMatchObject({ state: "none", canAsk: true });
    requestCancel(db, job.id, "Found someone cheaper", NOW);
    expect(() => requestCancel(db, job.id, "", NOW)).toThrow(/already asked/);
    expect(requireJob(db, job.id).status).toBe(job.status);
    expect(customerCancel(db, job, NOW)).toMatchObject({ state: "pending", canAsk: false });
  });

  it("tells the customer it's allowed when they're inside their 14 days and nothing has started", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    db.prepare("UPDATE jobs SET accepted_at = ?, paying_as = 'household' WHERE id = ?").run(NOW - 3 * DAY, job.id);
    requestCancel(db, job.id, "", NOW);
    expect(customerCancel(db, requireJob(db, job.id), NOW)).toMatchObject({ state: "pending", likelyFine: true });
    // A visit that has been and gone means something may have started.
    db.prepare("UPDATE jobs SET status = 'in_progress', start_on = '2020-01-01', start_time = '09:00', start_agreed_at = ? WHERE id = ?").run(NOW - 2 * DAY, job.id);
    const later = requireJob(db, job.id);
    expect(customerCancel(db, later, NOW)).toMatchObject({ likelyFine: false });
    expect(cancelFacts(db, later, NOW)).toMatchObject({ within14: true, nothingStarted: false, visit: { passed: true } });
    // After 14 days it's no longer a matter of course either.
    expect(cancelFacts(db, later, NOW + 20 * DAY).within14).toBe(false);
  });

  it("is cancelled when the tradesman agrees, and only that tradesman", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    requestCancel(db, job.id, "Private reason", NOW);
    const other = addTradesman(db, "Other Person", "Other Plastering").row;
    expect(tradeCancel(db, job, other.id)).toBeNull();
    expect(() => tradeAgreesToCancel(db, job.id, other.id, NOW)).toThrow(/no request/);
    // The tradesman is told it was asked, never why.
    expect(JSON.stringify(tradeCancel(db, job, tradesman.id))).not.toContain("Private reason");
    tradeAgreesToCancel(db, job.id, tradesman.id, NOW + 1);
    const after = requireJob(db, job.id);
    expect(after.status).toBe("archived");
    expect(customerCancel(db, after, NOW)).toMatchObject({ state: "cancelled", canAsk: false });
    expect(adminCancel(db, after, NOW)).toBeNull();
  });

  it("is decided by the admin: cancelled, or turned down with a note the customer reads, after which they can ask again", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    requestCancel(db, job.id, "", NOW);
    expect(adminCancel(db, job, NOW)).toMatchObject({ reason: "" });
    expect(() => decideCancel(db, job.id, false, "", NOW)).toThrow(/Say why/);
    decideCancel(db, job.id, false, "The work is already half done.", NOW);
    const kept = requireJob(db, job.id);
    expect(kept.status).toBe(job.status);
    expect(customerCancel(db, kept, NOW)).toMatchObject({ state: "refused", canAsk: true, note: "The work is already half done." });

    requestCancel(db, job.id, "", NOW + 1);
    decideCancel(db, job.id, true, "", NOW + 2);
    expect(requireJob(db, job.id).status).toBe("archived");
  });

  it("can be taken back while it waits", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    requestCancel(db, job.id, "", NOW);
    withdrawCancel(db, job.id, NOW + 1);
    expect(customerCancel(db, job, NOW)).toMatchObject({ state: "none", canAsk: true });
    expect(() => withdrawCancel(db, job.id, NOW)).toThrow(/no request/);
  });
});
