import { describe, expect, it, vi } from "vitest";
import { ACCEPT_IDS } from "@/lib/terms";
import { scopeProblem } from "@/lib/scope";
import { calendarFile, googleCalendarUrl, isClockTime, ukMoment } from "@/lib/visit";
import { acceptWithTerms } from "@/server/agreements";
import type { Db } from "@/server/db";
import { changeScope, requireJob, setJobStatus, updateJob } from "@/server/jobs";
import { deliverText, type Fetcher } from "@/server/notify";
import { confirmJob, finishJob, handBackJob } from "@/server/pipeline";
import { agreeStart, suggestStart } from "@/server/startdate";
import { adminFeed, customerLinkState, tradeFeed } from "@/server/views";
import { createLink, getLink, submitJobViaLink } from "@/server/links";
import { CONFIRMATIONS_A_DAY, dueTexts, sendVisitTexts, visitText } from "@/server/visits";
import { ACCEPTED, CUSTOMER_INPUT, addQuote, addTradesman, BOOKED, makeDb, NOW, SECRET, SIGNER, usedLink } from "./helpers";

const MIN = 60_000;
const HOUR = 60 * MIN;
const WHEN = { day: "2026-12-08", time: "14:30" };
const AT = ukMoment(WHEN.day, WHEN.time);

/** A job taken on, with a visit both sides have agreed. */
function booked(db: Db, options: { bookIn?: boolean } = {}) {
  const { link, job } = usedLink(db);
  const dan = addTradesman(db).row;
  const quote = addQuote(db, job, dan);
  acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "household", ticked: [...ACCEPT_IDS, "early"] }, SIGNER, NOW);
  suggestStart(db, job.id, "customer", WHEN, NOW);
  agreeStart(db, job.id, "tradesman", WHEN, NOW);
  if (options.bookIn !== false) confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
  return { link, dan, job: requireJob(db, job.id) };
}

function phone() {
  const texts: string[] = [];
  return { texts, send: async (_to: string, text: string) => (texts.push(text), "sent" as const) };
}

describe("when a visit is", () => {
  it("is UK time, in winter, in summer and around the clocks changing", () => {
    expect(new Date(ukMoment("2026-12-08", "09:00")).toISOString()).toBe("2026-12-08T09:00:00.000Z");
    expect(new Date(ukMoment("2027-07-08", "09:00")).toISOString()).toBe("2027-07-08T08:00:00.000Z");
    // The clocks go forward on 28 March 2027 and back on 31 October.
    expect(new Date(ukMoment("2027-03-28", "00:30")).toISOString()).toBe("2027-03-28T00:30:00.000Z");
    expect(new Date(ukMoment("2027-03-28", "09:00")).toISOString()).toBe("2027-03-28T08:00:00.000Z");
    expect(new Date(ukMoment("2027-10-31", "00:30")).toISOString()).toBe("2027-10-30T23:30:00.000Z");
    expect(new Date(ukMoment("2027-10-31", "09:00")).toISOString()).toBe("2027-10-31T09:00:00.000Z");
    for (const bad of ["24:00", "9:00", "09:60", "", null]) expect(isClockTime(bad)).toBe(false);
  });
});

describe("saving a visit to a calendar", () => {
  const entry = { uid: "a@b", at: AT, changedAt: NOW, title: "Tap, sink; pipe\r\nATTENDEE:mailto:x@example.com", details: "é".repeat(120), location: "1 High St" };

  it("makes a file nothing typed can add lines to, with no line too long", () => {
    const file = calendarFile(entry);
    expect(file).toContain("DTSTART:20261208T143000Z\r\nDTEND:20261208T153000Z");
    expect(file).toContain("SUMMARY:Tap\\, sink\\; pipe\\nATTENDEE");
    expect(file).not.toMatch(/^ATTENDEE/m);
    for (const line of file.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(file.replace(/\r\n /g, "")).toContain("é".repeat(120));
  });

  it("makes a Google link that can only ever go to Google", () => {
    const url = new URL(googleCalendarUrl(entry));
    expect(url.origin).toBe("https://calendar.google.com");
    expect(url.searchParams.get("dates")).toBe("20261208T143000Z/20261208T153000Z");
  });

  it("is only there once it's booked, and only for the two sides", () => {
    const db = makeDb();
    const { link, dan, job } = booked(db, { bookIn: false });
    const trade = () => tradeFeed(db, dan, NOW).jobs.find((j) => j.id === job.id)?.start;
    expect(trade()).toMatchObject({ agreed: true, calendar: null });
    confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
    expect(trade()?.calendar?.file).toBe(`/api/t/${dan.url_key}/jobs/${job.id}/calendar`);
    const state = customerLinkState(db, getLink(db, link.id)!, NOW);
    expect(state.status === "used" && state.job.start?.calendar?.file).toBe(`/api/c/${link.token}/calendar`);
  });
});

describe("which text is due", () => {
  const none = new Set<never>();
  it("is the booking, then an hour before, then ten minutes before, then nothing", () => {
    expect(dueTexts(AT, AT - 24 * HOUR, none)).toEqual({ send: "booked", skip: [] });
    const told = new Set(["booked"] as const);
    expect(dueTexts(AT, AT - HOUR - 1, told).send).toBeNull();
    expect(dueTexts(AT, AT - HOUR, told).send).toBe("hour");
    expect(dueTexts(AT, AT - 10 * MIN, new Set(["booked", "hour"] as const)).send).toBe("ten");
    expect(dueTexts(AT, AT, none).send).toBeNull();
  });

  it("doesn't remind somebody who has only just been told, or send one that is badly late", () => {
    expect(dueTexts(AT, AT - 30 * MIN, none)).toEqual({ send: "booked", skip: ["hour"] });
    expect(dueTexts(AT, AT - 5 * MIN, none)).toEqual({ send: "booked", skip: ["hour", "ten"] });
    expect(dueTexts(AT, AT - 30 * MIN, new Set(["booked"] as const))).toEqual({ send: null, skip: ["hour"] });
    expect(dueTexts(AT, AT - 5 * MIN, new Set(["booked"] as const))).toEqual({ send: "ten", skip: ["hour"] });
  });

  it("says when, and carries nothing anybody typed", () => {
    expect(visitText("booked", "customer", { ...WHEN, ref: "SF-1001" })).toBe("Booked: your Sleak Fix visit (SF-1001) is on Tue 8 Dec at 14:30. Need to change it? Use your Sleak Fix page.");
    expect(visitText("hour", "tradesman", { ...WHEN, ref: "SF-1001" })).toBe("Reminder: your Sleak Fix job SF-1001 is in about 1 hour, on Tue 8 Dec at 14:30.");
  });
});

describe("sending them", () => {
  it("goes to both sides, each text once, however often and from however many places it is looked for", async () => {
    const db = makeDb();
    const { job } = booked(db);
    const { texts, send } = phone();
    await Promise.all([1, 2, 3].map(() => sendVisitTexts(db, NOW + 1000, send)));
    expect(texts).toHaveLength(2);
    for (const before of [HOUR, 59 * MIN, 10 * MIN, 9 * MIN, 0, -HOUR]) await Promise.all([sendVisitTexts(db, AT - before, send), sendVisitTexts(db, AT - before, send)]);
    expect(texts).toHaveLength(6);
    expect(texts.filter((t) => t.includes("1 hour"))).toHaveLength(2);
    expect(texts.filter((t) => t.includes("10 minutes"))).toHaveLength(2);
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)?.visitTexts.map((t) => t.status)).toEqual(Array(6).fill("sent"));
  });

  it("waits until the tradesman has booked the job in", async () => {
    const db = makeDb();
    booked(db, { bookIn: false });
    const { texts, send } = phone();
    await sendVisitTexts(db, NOW + 1000, send);
    expect(texts).toEqual([]);
  });

  it("stops however the visit is called off", async () => {
    const ways: [string, (db: Db, made: ReturnType<typeof booked>) => unknown][] = [
      ["another time suggested", (db, { job }) => suggestStart(db, job.id, "customer", { day: "2026-12-09", time: "09:00" }, NOW + 5000)],
      ["handed back", (db, { job, dan }) => handBackJob(db, job, dan, "tradesman", NOW + 5000)],
      ["finished", (db, { job, dan }) => finishJob(db, job, dan, "tradesman", NOW + 5000)],
      ["archived", (db, { job }) => setJobStatus(db, job.id, "archived", NOW + 5000)],
      ["reopened", (db, { job }) => setJobStatus(db, job.id, "open", NOW + 5000)],
      ["tradesman switched off", (db, { dan }) => db.prepare("UPDATE tradesmen SET active = 0 WHERE id = ?").run(dan.id)],
      ["a demo", (db) => db.prepare("UPDATE jobs SET is_demo = 1").run()],
    ];
    for (const [how, cancel] of ways) {
      const db = makeDb();
      const made = booked(db);
      const { texts, send } = phone();
      await sendVisitTexts(db, NOW + 1000, send);
      expect(texts, how).toHaveLength(2);
      cancel(db, made);
      for (const before of [HOUR, 10 * MIN]) await sendVisitTexts(db, AT - before, send);
      expect(texts, how).toHaveLength(2);
    }
  });

  it("starts again for a new time, up to a limit on how often one side is told it's booked", async () => {
    const db = makeDb();
    const { job } = booked(db);
    const { texts, send } = phone();
    await sendVisitTexts(db, NOW + 1, send);
    for (let n = 1; n <= CONFIRMATIONS_A_DAY + 2; n++) {
      const when = { day: "2026-12-09", time: `1${n}:00` };
      suggestStart(db, job.id, "customer", when, NOW + n * 1000);
      agreeStart(db, job.id, "tradesman", when, NOW + n * 1000 + 1);
      await sendVisitTexts(db, NOW + n * 1000 + 2, send);
    }
    expect(texts).toHaveLength(CONFIRMATIONS_A_DAY * 2);
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)?.visitTexts.map((t) => t.status)).toEqual(["limit", "limit"]);
    // Reminders aren't held back by that.
    await sendVisitTexts(db, ukMoment("2026-12-09", "16:00") - HOUR, send);
    expect(texts.filter((t) => t.startsWith("Reminder"))).toHaveLength(2);
  });

  it("is written down, and not tried again, when it fails or there's no mobile", async () => {
    const db = makeDb();
    const { job, dan } = booked(db);
    db.prepare("UPDATE tradesmen SET phone = '' WHERE id = ?").run(dan.id);
    const send = vi.fn(async (): Promise<"sent"> => Promise.reject(new Error("down")));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let n = 0; n < 3; n++) await sendVisitTexts(db, NOW + n, send);
    quiet.mockRestore();
    expect(send).toHaveBeenCalledTimes(1);
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)?.visitTexts.map((t) => [t.party, t.status])).toEqual([["customer", "failed"], ["tradesman", "no_mobile"]]);
  });

  it("through GoHighLevel, somebody new is added with the sign-up tag and nothing but their name and mobile", async () => {
    const asked: { url: string; body: Record<string, unknown> | null }[] = [];
    const fetcher: Fetcher = async (url, init = {}) => {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      asked.push({ url, body });
      if (url.includes("/search/duplicate")) return new Response(JSON.stringify({ contact: null }));
      if (url.endsWith("/contacts/")) return new Response(JSON.stringify({ contact: { id: "c1", phone: "+447700900163" } }));
      return new Response(JSON.stringify({}));
    };
    const env = { GHL_API_TOKEN: "t", GHL_LOCATION_ID: "L", GHL_ADD_CONTACTS: "1", GHL_CHECK_AFTER_MS: "0" };
    expect(await deliverText("07700 900163", "Booked", { name: "Priya", email: "", phone: "07700 900163" }, env, fetcher)).toBe("sent");
    expect(asked.find((a) => a.url.endsWith("/contacts/"))?.body).toEqual({ locationId: "L", name: "Priya", phone: "+447700900163", tags: ["sleakfix sign up"], source: "Sleak Fix" });
    expect(asked.at(-1)?.body).toEqual({ type: "SMS", contactId: "c1", message: "Booked" });
    expect(asked.some((a) => a.url.includes("email"))).toBe(false);
    expect(await deliverText("07700 900163", "Booked", { name: "P", email: "", phone: "07700 900163" }, {}, fetcher)).toBe("off");
  });
});

describe("the two scopes", () => {
  it("the customer's is kept when they send a job, or refused with the job if it has a way to reach them", () => {
    const db = makeDb();
    const link = () => createLink(db, { customerName: "Priya", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 }, NOW).id;
    const job = submitJobViaLink(db, link(), { ...CUSTOMER_INPUT, scopeIn: "A new tap", scopeOut: "Not the sink" }, NOW, SECRET);
    expect(job).toMatchObject({ scope_in: "A new tap", scope_out: "Not the sink" });
    expect(() => submitJobViaLink(db, link(), { ...CUSTOMER_INPUT, scopeOut: "Ring 07700 900123" }, NOW, SECRET)).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it("can't carry a way to get in touch, or from a tradesman a figure or a name, and ordinary words and sizes are fine", () => {
    for (const bad of ["Ring 07700 900123", "call 0 7 7 0 0 9 0 0 1 2 3", "+44 7700 900123", "me@example.com", "see smithplumbing.co.uk", "www.example"]) expect(scopeProblem(bad, "customer"), bad).not.toBeNull();
    for (const bad of ["Plastering is £200 extra", "200 quid more", "By Hartley Plumbing", "by HARTLEY  plumbing."]) expect(scopeProblem(bad, "tradesman", ["Dan", "Hartley Plumbing"]), bad).not.toBeNull();
    for (const fine of ["Worktops 2400 x 600 x 40", "1200 600 300\n2400 1200 600", "3 coats of paint. Company waste bags", "Marking out the patio"]) expect(scopeProblem(fine, "tradesman", ["Mark", "Hartley Plumbing"]), fine).toBeNull();
    expect(scopeProblem("My budget is £200", "customer")).toBeNull();
  });

  it("a tradesman has to write one, for the version of the customer's lists they read", () => {
    const db = makeDb();
    const { job } = usedLink(db);
    const dan = addTradesman(db).row;
    expect(() => addQuote(db, job, dan, { scopeIn: "" })).toThrowError(expect.objectContaining({ fields: { scopeIn: "Say what your price includes" } }));
    expect(() => addQuote(db, job, dan, { askedVersion: undefined })).toThrowError(expect.objectContaining({ code: "scope_changed" }));
    changeScope(db, job.id, { scopeIn: "A new tap", scopeOut: "", seen: 1 }, NOW, SECRET);
    expect(() => addQuote(db, job, dan)).toThrowError(expect.objectContaining({ code: "scope_changed" }));
    expect(addQuote(db, job, dan, { askedVersion: 2 }).asked_version).toBe(2);
  });

  it("changing the customer's holds every price until it's checked, and neither changes once agreed", () => {
    const db = makeDb();
    const { job } = usedLink(db);
    const dan = addTradesman(db).row;
    const quote = addQuote(db, job, dan);
    // Saving the same words changes nothing.
    changeScope(db, job.id, { scopeIn: "", scopeOut: "", seen: 1 }, NOW, SECRET);
    expect(requireJob(db, job.id).scope_version).toBe(1);
    changeScope(db, job.id, { scopeIn: "A new tap", scopeOut: "", seen: 1 }, NOW, SECRET);
    expect(tradeFeed(db, dan, NOW).jobs.find((j) => j.id === job.id)?.myQuote?.stale).toBe(true);
    const accept = (scopeSeen: number) => acceptWithTerms(db, job.id, quote.id, 13_300, { ...ACCEPTED, scopeSeen }, SIGNER, NOW);
    expect(() => accept(1)).toThrowError(expect.objectContaining({ code: "scope_changed" }));
    addQuote(db, job, dan, { askedVersion: 2, scopeIn: "Fit a new tap" });
    // Hers is checked now, but it's his that has changed since she read it.
    expect(() => accept(1)).toThrowError(expect.objectContaining({ code: "scope_changed" }));
    expect(accept(2).status).toBe("awarded");
    expect(() => updateJob(db, job.id, { scopeIn: "And a sink" }, NOW, SECRET)).toThrowError(expect.objectContaining({ code: "scope_agreed" }));
    expect(() => changeScope(db, job.id, { scopeIn: "And a sink", scopeOut: "", seen: 2 }, NOW, SECRET)).toThrowError(expect.objectContaining({ code: "job_closed" }));
  });
});
