import { describe, expect, it } from "vitest";
import { quoteSchema } from "@/lib/schemas";
import type { Db, JobRow, TradesmanRow } from "@/server/db";
import { APPROX_MAX_METRES, APPROX_MIN_METRES, approximate, haversineMiles } from "@/server/geo";
import { deleteJob, getJob, insertMedia, setJobStatus, updateJob } from "@/server/jobs";
import { createLink, getLink, submitJobViaLink } from "@/server/links";
import { awardQuote, deleteQuote, getQuote, quoteFor, repairAwards, submitQuote, withdrawQuote } from "@/server/quotes";
import { deleteTradesman, updateTradesman } from "@/server/tradesmen";
import { adminFeed, canTradesmanSee, customerFeed, tradeFeed, tradeGate } from "@/server/views";
import { addJob, addTradesman, JOB, makeDb, NOW, QUOTE, SECRET, usedLink } from "./helpers";

const METRES_PER_MILE = 1609.344;

function setup() {
  const db = makeDb();
  const job = addJob(db);
  const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
  const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
  return { db, job, dan, chris };
}

const quote = (db: Db, job: JobRow, who: TradesmanRow, amountPence = QUOTE.amountPence, by: "tradesman" | "admin" = "tradesman") =>
  submitQuote(db, { job: getJob(db, job.id)!, tradesman: who, input: { ...QUOTE, amountPence }, by }, NOW);

describe("sending a price", () => {
  it("stores one price per tradesman per job, and a second send revises it", () => {
    const { db, job, dan } = setup();
    const first = quote(db, job, dan, 9500);
    const second = quote(db, job, dan, 8500);
    expect(second.id).toBe(first.id);
    expect(second.amount_pence).toBe(8500);
    expect(second.revision).toBe(2);
    expect(db.prepare("SELECT COUNT(*) AS n FROM quotes").get()).toEqual({ n: 1 });
  });

  it("records whether the tradesman or the admin entered it", () => {
    const { db, job, dan, chris } = setup();
    expect(quote(db, job, dan).submitted_by).toBe("tradesman");
    expect(quote(db, job, chris, 12000, "admin").submitted_by).toBe("admin");
  });

  it.each(["paused", "completed", "archived"] as const)("is refused on a %s job", (status) => {
    const { db, job, dan } = setup();
    setJobStatus(db, job.id, status, NOW);
    expect(() => quote(db, job, dan)).toThrowError();
    expect(quoteFor(db, job.id, dan.id)).toBeUndefined();
  });

  it("is refused once the job has been awarded, so prices can't be changed afterwards", () => {
    const { db, job, dan, chris } = setup();
    const winning = quote(db, job, dan, 9500);
    quote(db, job, chris, 12000);
    awardQuote(db, job.id, winning.id, NOW);
    expect(() => quote(db, job, chris, 5000)).toThrowError(/no longer open/);
    expect(() => quote(db, job, dan, 20000)).toThrowError(/no longer open/);
    expect(getQuote(db, winning.id)?.amount_pence).toBe(9500);
  });

  it("is refused for a tradesman who has been switched off", () => {
    const { db, job, dan } = setup();
    const off = updateTradesman(db, dan.id, { active: false }, NOW);
    expect(() => quote(db, job, off)).toThrowError(/switched off/);
  });

  it("can be withdrawn while the job is open, and sent again", () => {
    const { db, job, dan } = setup();
    quote(db, job, dan);
    expect(withdrawQuote(db, getJob(db, job.id)!, dan, "tradesman", NOW).status).toBe("withdrawn");
    expect(() => withdrawQuote(db, getJob(db, job.id)!, dan, "tradesman", NOW)).toThrowError(/no price to withdraw/);
    const again = quote(db, job, dan, 7000);
    expect(again.status).toBe("submitted");
    expect(again.amount_pence).toBe(7000);
  });

  it("can't be withdrawn after the job is awarded", () => {
    const { db, job, dan } = setup();
    const q = quote(db, job, dan);
    awardQuote(db, job.id, q.id, NOW);
    expect(() => withdrawQuote(db, getJob(db, job.id)!, dan, "tradesman", NOW)).toThrowError(/moved on/);
  });

  it("validates the numbers", () => {
    expect(quoteSchema.safeParse(QUOTE).success).toBe(true);
    expect(quoteSchema.safeParse({ ...QUOTE, amountPence: 0 }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, amountPence: -500 }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, amountPence: 95.5 }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, amountPence: 99_999_999_999 }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, startDate: "next tuesday" }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, startDate: "2026-13-45" }).success).toBe(false);
    expect(quoteSchema.safeParse({ ...QUOTE, startDate: null }).success).toBe(true);
    expect(quoteSchema.safeParse({ ...QUOTE, vatMode: "maybe" }).success).toBe(false);
  });
});

describe("picking a winner", () => {
  it("accepts one price, declines the rest and awards the job", () => {
    const { db, job, dan, chris } = setup();
    const a = quote(db, job, dan, 9500);
    const b = quote(db, job, chris, 12000);
    const awarded = awardQuote(db, job.id, a.id, NOW);
    expect(awarded.status).toBe("awarded");
    expect(awarded.awarded_quote_id).toBe(a.id);
    expect(getQuote(db, a.id)?.status).toBe("accepted");
    expect(getQuote(db, b.id)?.status).toBe("declined");
  });

  it("leaves a withdrawn price withdrawn, and won't accept one", () => {
    const { db, job, dan, chris } = setup();
    const a = quote(db, job, dan);
    const b = quote(db, job, chris);
    withdrawQuote(db, getJob(db, job.id)!, chris, "tradesman", NOW);
    expect(() => awardQuote(db, job.id, b.id, NOW)).toThrowError(/withdrawn/);
    awardQuote(db, job.id, a.id, NOW);
    expect(getQuote(db, b.id)?.status).toBe("withdrawn");
  });

  it("won't award twice, or accept a price from another job", () => {
    const { db, job, dan, chris } = setup();
    const a = quote(db, job, dan);
    const b = quote(db, job, chris);
    awardQuote(db, job.id, a.id, NOW);
    expect(() => awardQuote(db, job.id, b.id, NOW)).toThrowError(/already been awarded/);

    const other = addJob(db, { title: "A different job" });
    const elsewhere = quote(db, other, dan);
    expect(() => awardQuote(db, job.id, elsewhere.id, NOW)).toThrowError(/isn't on this job/);
  });

  it("reopening hands every price back as live so the admin can choose again", () => {
    const { db, job, dan, chris } = setup();
    const a = quote(db, job, dan);
    const b = quote(db, job, chris);
    awardQuote(db, job.id, a.id, NOW);
    const reopened = setJobStatus(db, job.id, "open", NOW);
    expect(reopened.status).toBe("open");
    expect(reopened.awarded_quote_id).toBeNull();
    expect(getQuote(db, a.id)?.status).toBe("submitted");
    expect(getQuote(db, b.id)?.status).toBe("submitted");
    expect(awardQuote(db, job.id, b.id, NOW).awarded_quote_id).toBe(b.id);
  });

  it("an awarded job can be completed and archived without losing its winner", () => {
    const { db, job, dan } = setup();
    const a = quote(db, job, dan);
    awardQuote(db, job.id, a.id, NOW);
    expect(setJobStatus(db, job.id, "completed", NOW).awarded_quote_id).toBe(a.id);
    expect(setJobStatus(db, job.id, "archived", NOW).awarded_quote_id).toBe(a.id);
    expect(setJobStatus(db, job.id, "awarded", NOW).status).toBe("awarded");
    expect(getQuote(db, a.id)?.status).toBe("accepted");
  });

  it("a job with no winner can't be set to awarded directly", () => {
    const { db, job } = setup();
    expect(() => setJobStatus(db, job.id, "awarded", NOW)).toThrowError(/Accept a price/);
  });

  it("deleting the accepted price reopens the job", () => {
    const { db, job, dan, chris } = setup();
    const a = quote(db, job, dan);
    const b = quote(db, job, chris);
    awardQuote(db, job.id, a.id, NOW);
    const after = deleteQuote(db, a.id, NOW);
    expect(after.status).toBe("open");
    expect(after.awarded_quote_id).toBeNull();
    expect(getQuote(db, b.id)?.status).toBe("submitted");
  });

  it("deleting a job removes its prices and reports its files for cleanup", () => {
    const { db, job, dan } = setup();
    quote(db, job, dan);
    insertMedia(
      db,
      { kind: "image", mime: "image/jpeg", fileKey: "2026/11/a.jpg", bytes: 1, width: 1, height: 1, duration: null, originalName: "a.jpg", owner: { jobId: job.id, sort: 0 } },
      NOW,
    );
    expect(deleteJob(db, job.id, NOW)).toEqual(["2026/11/a.jpg"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM quotes").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM media").get()).toEqual({ n: 0 });
  });
});

describe("when a winner disappears", () => {
  it("deleting the tradesman who won reopens the job for everyone else", () => {
    const { db, job, dan, chris } = setup();
    const winning = quote(db, job, dan);
    const other = quote(db, job, chris, 12000);
    awardQuote(db, job.id, winning.id, NOW);

    deleteTradesman(db, dan.id, () => repairAwards(db, NOW));
    const after = getJob(db, job.id)!;
    expect(after.status).toBe("open");
    expect(after.awarded_quote_id).toBeNull();
    expect(getQuote(db, winning.id)).toBeUndefined();
    expect(getQuote(db, other.id)?.status).toBe("submitted");
    // The admin's view of it is consistent: one live price, nobody marked as the winner.
    const seen = adminFeed(db, NOW).jobs[0];
    expect(seen.quotes.map((q) => q.status)).toEqual(["submitted"]);
    expect(seen.awardedQuoteId).toBeNull();
  });

  it("a finished job stays finished, it just forgets who did it", () => {
    const { db, job, dan } = setup();
    const winning = quote(db, job, dan);
    awardQuote(db, job.id, winning.id, NOW);
    setJobStatus(db, job.id, "completed", NOW);

    deleteTradesman(db, dan.id, () => repairAwards(db, NOW));
    const after = getJob(db, job.id)!;
    expect(after.status).toBe("completed");
    expect(after.awarded_quote_id).toBeNull();
  });

  it("leaves jobs with a living winner alone", () => {
    const { db, job, dan, chris } = setup();
    const winning = quote(db, job, dan);
    awardQuote(db, job.id, winning.id, NOW);
    deleteTradesman(db, chris.id, () => repairAwards(db, NOW));
    expect(repairAwards(db, NOW)).toBe(0);
    expect(getJob(db, job.id)?.awarded_quote_id).toBe(winning.id);
  });

  it("deleting someone who doesn't exist changes nothing", () => {
    const { db } = setup();
    expect(() => deleteTradesman(db, "nope")).toThrowError(/no longer exists/);
  });
});

describe("the approximate pin", () => {
  it("lands between 180 and 420 metres from the real address", () => {
    for (let i = 0; i < 500; i++) {
      const p = approximate(JOB.lat, JOB.lng, `seed-${i}`);
      const metres = haversineMiles({ lat: JOB.lat, lng: JOB.lng }, p) * METRES_PER_MILE;
      expect(metres).toBeGreaterThan(APPROX_MIN_METRES - 2);
      expect(metres).toBeLessThan(APPROX_MAX_METRES + 2);
    }
  });

  it("is the same every time for one job, and different between jobs", () => {
    expect(approximate(JOB.lat, JOB.lng, "a")).toEqual(approximate(JOB.lat, JOB.lng, "a"));
    expect(approximate(JOB.lat, JOB.lng, "a")).not.toEqual(approximate(JOB.lat, JOB.lng, "b"));
  });

  it("scatters in all directions, so the offsets don't share an obvious bias", () => {
    let north = 0;
    let east = 0;
    for (let i = 0; i < 400; i++) {
      const p = approximate(JOB.lat, JOB.lng, `k${i}`);
      if (p.lat > JOB.lat) north++;
      if (p.lng > JOB.lng) east++;
    }
    expect(north).toBeGreaterThan(140);
    expect(north).toBeLessThan(260);
    expect(east).toBeGreaterThan(140);
    expect(east).toBeLessThan(260);
  });

  it("is only recalculated when the job actually moves", () => {
    const db = makeDb();
    const job = addJob(db);
    const renamed = updateJob(db, job.id, { title: "New title", lat: job.lat, lng: job.lng }, NOW, SECRET);
    expect([renamed.approx_lat, renamed.approx_lng]).toEqual([job.approx_lat, job.approx_lng]);
    const moved = updateJob(db, job.id, { lat: 53.5, lng: -2.2 }, NOW, SECRET);
    expect([moved.approx_lat, moved.approx_lng]).not.toEqual([job.approx_lat, job.approx_lng]);
  });
});

describe("what a tradesman can see", () => {
  /** Everything about the customer that must stay private until the job is theirs. */
  const SECRETS = [JOB.customerName, "Priya", "Shah", JOB.customerPhone, JOB.customerEmail, JOB.addressLine, "Demo Street", JOB.postcode, "9FU", "BLUEBIRD", "friend of the family"];

  it("gets no customer details, no address and not the real location", () => {
    const { db, job, dan } = setup();
    const feed = tradeFeed(db, dan, NOW);
    const text = JSON.stringify(feed);
    for (const secret of SECRETS) expect(text, `leaked "${secret}"`).not.toContain(secret);

    const seen = feed.jobs[0];
    expect([seen.lat, seen.lng]).not.toEqual([job.lat, job.lng]);
    expect(seen.approximate).toBe(true);
    expect(seen.award).toBeNull();
    expect([seen.lat, seen.lng]).toEqual([job.approx_lat, job.approx_lng]);
    // They do get enough to price the job.
    expect(seen.title).toBe(JOB.title);
    expect(seen.description).toBe(JOB.description);
    expect(seen.outcode).toBe("M21");
    expect(seen.areaLabel).toBe("Chorlton, Manchester");
    expect(seen.budgetMax).toBe(150);
  });

  it("never sees anybody else's price, or that anyone else has priced it", () => {
    const { db, job, dan, chris } = setup();
    quote(db, job, dan, 9500);
    quote(db, job, chris, 12345);
    const text = JSON.stringify(tradeFeed(db, dan, NOW));
    expect(text).not.toContain("12345");
    expect(text).not.toContain("Dobson");
    expect(text).not.toContain(chris.id);
    expect(tradeFeed(db, dan, NOW).jobs[0].myQuote?.amountPence).toBe(9500);
    expect(tradeFeed(db, chris, NOW).jobs[0].myQuote?.amountPence).toBe(12345);
  });

  it("is given the address and access notes once the job is theirs, and only then", () => {
    const { db, job, dan, chris } = setup();
    const winning = quote(db, job, dan);
    quote(db, job, chris, 12000);
    awardQuote(db, job.id, winning.id, NOW);

    db.prepare("INSERT INTO crews VALUES('first',?,'North team','Van Six')").run(dan.id);
    db.prepare("INSERT INTO slots VALUES(?,?,'first',90,20)").run(job.id,winning.id);
    const won = tradeFeed(db, dan, NOW).jobs[0];
    expect(won.won).toBe(true);
    expect(won.dispatch).toEqual({crew:"North team",van:"Van Six",minutes:90,travel:20});
    expect(won.approximate).toBe(false);
    expect([won.lat, won.lng]).toEqual([job.lat, job.lng]);
    expect(won.award).toEqual({ addressLine: JOB.addressLine, postcode: JOB.postcode, customerName: "Priya", accessNotes: JOB.accessNotes });
    // Still no phone, email, surname or admin notes: the admin stays the point of contact.
    const wonText = JSON.stringify(won);
    for (const secret of [JOB.customerPhone, JOB.customerEmail, "Shah", "friend of the family"]) expect(wonText).not.toContain(secret);

    const lost = tradeFeed(db, chris, NOW).jobs[0];
    expect(lost.won).toBe(false);
    expect(lost.myQuote?.status).toBe("declined");
    expect(lost.dispatch).toBeNull();
    expect(lost.award).toBeNull();
    const lostText = JSON.stringify(lost);
    for (const secret of SECRETS) expect(lostText, `leaked "${secret}"`).not.toContain(secret);
    expect([lost.lat, lost.lng]).toEqual([job.approx_lat, job.approx_lng]);
  });

  it("loses the address again if the job is reopened", () => {
    const { db, job, dan } = setup();
    const winning = quote(db, job, dan);
    awardQuote(db, job.id, winning.id, NOW);
    setJobStatus(db, job.id, "open", NOW);
    const seen = tradeFeed(db, dan, NOW).jobs[0];
    expect(seen.won).toBe(false);
    expect(seen.award).toBeNull();
    expect(seen.approximate).toBe(true);
  });

  it("sees open jobs and ones they priced, but not paused or closed jobs they never priced", () => {
    const { db, job, dan, chris } = setup();
    const paused = addJob(db, { title: "Paused job" });
    const done = addJob(db, { title: "Finished job" });
    quote(db, paused, chris, 5000);
    setJobStatus(db, paused.id, "paused", NOW);
    setJobStatus(db, done.id, "completed", NOW);

    expect(tradeFeed(db, dan, NOW).jobs.map((j) => j.id)).toEqual([job.id]);
    expect(tradeFeed(db, chris, NOW).jobs.map((j) => j.id).sort()).toEqual([job.id, paused.id].sort());
    expect(canTradesmanSee(db, dan.id, getJob(db, paused.id)!)).toBe(false);
    expect(canTradesmanSee(db, chris.id, getJob(db, paused.id)!)).toBe(true);
    expect(canTradesmanSee(db, dan.id, getJob(db, done.id)!)).toBe(false);
  });

  it("is told how far each job is from their base, measured to the approximate pin", () => {
    const { db, job, dan } = setup();
    const based = updateTradesman(db, dan.id, { base: { postcode: "M20 2ET", lat: 53.430562, lng: -2.24974, label: "Didsbury, Manchester", town: "Manchester" } }, NOW);
    const seen = tradeFeed(db, based, NOW).jobs[0];
    expect(seen.distanceMiles).toBeGreaterThan(1);
    expect(seen.distanceMiles).toBeLessThan(2.5);
    expect(tradeFeed(db, dan, NOW).jobs[0].distanceMiles).toBeNull();
    expect(job.id).toBe(seen.id);
  });

  it("serves media through the tradesman's own link", () => {
    const { db, job, dan } = setup();
    const media = insertMedia(
      db,
      { kind: "image", mime: "image/jpeg", fileKey: "2026/11/a.jpg", bytes: 1, width: 1, height: 1, duration: null, originalName: "IMG_priya_house.jpg", owner: { jobId: job.id, sort: 0 } },
      NOW,
    );
    const seen = tradeFeed(db, dan, NOW).jobs[0];
    expect(seen.media[0].url).toBe(`/api/t/${dan.url_key}/media/${media.id}`);
    // Neither the path on disk nor the original file name goes to the browser.
    const text = JSON.stringify(seen);
    expect(text).not.toContain("2026/11/a.jpg");
    expect(text).not.toContain("IMG_priya_house");
  });

  it("the PIN screen reveals a first name and business, nothing else", () => {
    const { dan } = setup();
    const gate = tradeGate(dan, false, NOW);
    expect(gate).toEqual({ firstName: "Dan", businessName: "Hartley Plumbing", unlocked: false, lockedUntil: null, attemptsLeft: 5 });
    expect(JSON.stringify(gate)).not.toContain("Hartley\"");
    expect(JSON.stringify(gate)).not.toContain(dan.phone);
  });
});

describe("what a customer can see", () => {
  function customerSetup() {
    const db = makeDb();
    const link = createLink(db, { customerName: "Priya Shah", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
    const job = submitJobViaLink(
      db,
      link.id,
      {
        title: JOB.title,
        description: JOB.description,
        category: "plumbing",
        timeframe: "emergency",
        budgetMin: null,
        budgetMax: 150,
        propertyType: "house",
        customerType: "owner",
        accessNotes: JOB.accessNotes,
        customerName: JOB.customerName,
        customerPhone: JOB.customerPhone,
        customerEmail: JOB.customerEmail,
        preferredContact: "whatsapp",
        addressLine: JOB.addressLine,
        postcode: JOB.postcode,
        town: JOB.town,
        areaLabel: JOB.areaLabel,
        lat: JOB.lat,
        lng: JOB.lng,
        mediaIds: [],
        agree: [],
      },
      NOW,
      SECRET,
    );
    const other = addJob(db, { title: "Somebody else's roof", customerName: "Graham Ellis" });
    const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
    const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    return { db, link: getLink(db, link.id)!, job, other, dan, chris };
  }

  it("sees only their own job, at its real location", () => {
    const { db, link, job } = customerSetup();
    const feed = customerFeed(db, link, NOW);
    expect(feed.jobs.map((j) => j.id)).toEqual([job.id]);
    expect(JSON.stringify(feed)).not.toContain("Graham");
    expect([feed.jobs[0].lat, feed.jobs[0].lng]).toEqual([job.lat, job.lng]);
    expect(feed.jobs[0].approximate).toBe(false);
  });

  it("is told how many prices are in, never what a tradesman is paid or who sent them", () => {
    const { db, link, job, dan, chris } = customerSetup();
    quote(db, job, dan, 9512);
    quote(db, job, chris, 12034);
    withdrawQuote(db, getJob(db, job.id)!, chris, "tradesman", NOW);
    const feed = customerFeed(db, link, NOW);
    expect(feed.jobs[0].quoteCount).toBe(1);
    const text = JSON.stringify(feed);
    for (const hidden of ["9512", "12034", "Hartley", "Dobson", "Dan", "Chris", dan.phone]) expect(text).not.toContain(hidden);
    expect(feed.jobs[0].awardedTo).toBeNull();
  });

  it("learns the winning business's name once it's awarded, still without the tradesman's own price", () => {
    const { db, link, job, dan } = customerSetup();
    const q = quote(db, job, dan, 9512);
    awardQuote(db, job.id, q.id, NOW);
    const feed = customerFeed(db, link, NOW);
    expect(feed.jobs[0].awardedTo).toBe("Hartley Plumbing");
    expect(feed.jobs[0].status).toBe("awarded");
    expect(JSON.stringify(feed)).not.toContain("9512");
    expect(JSON.stringify(feed)).not.toContain(dan.phone);
  });

  it("never receives the admin's private notes", () => {
    const { db, link, job } = customerSetup();
    updateJob(db, job.id, { adminNotes: "Haggle them down" }, NOW, SECRET);
    expect(JSON.stringify(customerFeed(db, link, NOW))).not.toContain("Haggle");
  });
});

describe("what the admin can see", () => {
  it("gets everything: customer, address, both pins and every price with who sent it", () => {
    const { db, job, dan, chris } = setup();
    quote(db, job, dan, 9500);
    quote(db, job, chris, 12000);
    const seen = adminFeed(db, NOW).jobs[0];
    expect(seen.customer).toEqual({ name: JOB.customerName, phone: JOB.customerPhone, email: JOB.customerEmail, type: "owner", preferredContact: "whatsapp" });
    expect(seen.addressLine).toBe(JOB.addressLine);
    expect(seen.adminNotes).toBe(JOB.adminNotes);
    expect([seen.lat, seen.lng]).toEqual([job.lat, job.lng]);
    expect([seen.approxLat, seen.approxLng]).toEqual([job.approx_lat, job.approx_lng]);
    // Cheapest first.
    expect(seen.quotes.map((q) => [q.amountPence, q.tradesman?.businessName])).toEqual([
      [9500, "Hartley Plumbing"],
      [12000, "Dobson Fencing"],
    ]);
  });

  it("is shown unknown stored values as safe defaults instead of crashing the map", () => {
    const { db, job } = setup();
    db.prepare("UPDATE jobs SET category = 'gone', timeframe = 'whenever', status = 'mystery', property_type = 'castle' WHERE id = ?").run(job.id);
    const seen = adminFeed(db, NOW).jobs[0];
    expect([seen.category, seen.timeframe, seen.status, seen.propertyType]).toEqual(["other", "flexible", "open", null]);
  });
});

it("keeps team membership and the award's pipeline in admin views only", () => {
  const db = makeDb();
  const { link, job } = usedLink(db);
  const member = updateTradesman(db, addTradesman(db).row.id, { teamMember: true }, NOW);
  awardQuote(db, job.id, quote(db, job, member).id, NOW);
  expect(adminFeed(db, NOW).jobs[0].teamJob).toBe(true);
  for (const feed of [tradeFeed(db, member, NOW), customerFeed(db, link, NOW)]) {
    expect(JSON.stringify(feed)).not.toMatch(/teamMember|teamJob|team_member|team_job/);
  }
});
