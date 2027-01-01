import { BRAND } from "@/lib/brand";
import type { VisitTextDTO } from "@/lib/types";
import { calendarFile, googleCalendarUrl, ukMoment, visitWords, type CalendarEntry } from "@/lib/visit";
import type { Db, JobRow, TradesmanRow } from "./db";
import { notFound } from "./errors";
import { rateTake } from "./guard";
import { newId } from "./ids";
import { deliverText, senderFor, type Person, type TextDelivery } from "./notify";
import { mobileOnFile } from "./signups";
import type { StartParty } from "./startdate";

/**
 * Once a visit is booked: the calendar entry each side can save, and the texts
 * each side gets (when it is booked, an hour before, and ten minutes before).
 *
 * A visit is booked while the tradesman has taken the job on and both sides
 * have agreed the same day and arrival time. Suggesting another time, handing
 * the job back, finishing, archiving or reopening it all mean it isn't, and
 * that is looked at again at the moment each text is due, so a cancelled
 * visit reminds nobody. Nothing has to remember to cancel anything.
 *
 * Each text is written down before it is sent, under a key only one can have.
 * So it goes at most once, even if the server restarts part-way: a missing
 * reminder is better than the same one over and over.
 */

const MINUTE = 60_000;
const HOUR_BEFORE = 60 * MINUTE;
const TEN_BEFORE = 10 * MINUTE;
/** An hour's reminder this late (the server was down, say) would be wrong about the time, so it isn't sent. */
const HOUR_REMINDER_UNTIL = 45 * MINUTE;

/** The most confirmations one side of one job is texted in a day, however often a time is changed and agreed. */
export const CONFIRMATIONS_A_DAY = 4;
/** The most visit texts one number gets in a day, and that go out altogether. */
export const TEXTS_PER_PHONE_A_DAY = 40;
export const VISIT_TEXTS_A_DAY = 300;

export type VisitTextKind = "booked" | "hour" | "ten";

/** When a job's visit is, if one is booked. `agreedAt` tells one booking from the next. */
export function bookedVisit(job: JobRow): { at: number; day: string; time: string; agreedAt: number } | null {
  if (job.status !== "in_progress" || !job.awarded_quote_id || !job.start_on || !job.start_time || job.start_agreed_at === null) return null;
  return { at: ukMoment(job.start_on, job.start_time), day: job.start_on, time: job.start_time, agreedAt: job.start_agreed_at };
}

/* ---------------------------------- calendars ---------------------------------- */

/** What goes in either side's calendar. Both are allowed the address: it is the customer's own, and the tradesman has the job. */
function entryFor(job: JobRow, viewer: StartParty, db?: Db): CalendarEntry | null {
  const visit = bookedVisit(job);
  if (!visit) return null;
  return {
    uid: `${job.id}-${viewer}@sleakfix.com`,
    at: visit.at,
    minutes: (db?.prepare("SELECT minutes FROM slots WHERE job=?").get(job.id) as { minutes: number } | undefined)?.minutes,
    changedAt: visit.agreedAt,
    title: `${BRAND.name}: ${job.title}`,
    details: `${viewer === "customer" ? "Your tradesman arrives" : "Arrive"} at ${visit.time}. Job ${job.ref}. Check ${BRAND.name} for any changes: this entry doesn't update by itself.`,
    location: [job.address_line, job.postcode].filter(Boolean).join(", "),
  };
}

/** The two ways to save a visit: Google's own page, and a file for every other calendar. `file` is where this viewer gets theirs. */
export function calendarFor(job: JobRow, viewer: StartParty, file: string, db?: Db): { google: string; file: string } | null {
  const entry = entryFor(job, viewer, db);
  return entry ? { google: googleCalendarUrl(entry), file } : null;
}

/** The calendar file itself, as a download. The caller has already checked whose it is. */
export function calendarResponse(job: JobRow, viewer: StartParty, db?: Db): Response {
  const entry = entryFor(job, viewer, db);
  if (!entry) throw notFound("There's no booked visit to add.");
  return new Response(calendarFile(entry), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${job.ref}.ics"`, "cache-control": "private, no-store" },
  });
}

/* ------------------------------------ texts ------------------------------------ */

/** Nothing anybody typed goes in one: only the job's reference and when the visit is. */
export function visitText(kind: VisitTextKind, party: StartParty, visit: { day: string; time: string; ref: string }): string {
  const when = visitWords(visit.day, visit.time);
  const what = party === "customer" ? `your ${BRAND.name} visit (${visit.ref})` : `your ${BRAND.name} job ${visit.ref}`;
  if (kind === "booked") return `Booked: ${what} is on ${when}. Need to change it? Use your ${BRAND.name} page.`;
  return `Reminder: ${what} is in about ${kind === "hour" ? "1 hour" : "10 minutes"}, on ${when}.`;
}

/**
 * Which texts are due. Once a visit is booked the confirmation comes first,
 * and any reminder whose time has already come is `skipped`, not sent on top
 * of it: somebody told a moment ago doesn't need reminding.
 */
export function dueTexts(at: number, now: number, done: ReadonlySet<VisitTextKind>): { send: VisitTextKind | null; skip: VisitTextKind[] } {
  if (now >= at) return { send: null, skip: [] };
  const left = at - now;
  const passed = (["hour", "ten"] as const).filter((kind) => !done.has(kind) && left <= (kind === "hour" ? HOUR_BEFORE : TEN_BEFORE));
  if (!done.has("booked")) return { send: "booked", skip: passed };
  if (passed.includes("ten")) return { send: "ten", skip: passed.filter((kind) => kind !== "ten") };
  if (passed.includes("hour")) return left > HOUR_REMINDER_UNTIL ? { send: "hour", skip: [] } : { send: null, skip: ["hour"] };
  return { send: null, skip: [] };
}

type Deliver = (to: string, text: string, person: Person) => Promise<TextDelivery>;

/** The way texts really go, behind the two ceilings. Counted before it is sent, like every other limit. */
async function deliver(to: string, text: string, person: Person): Promise<TextDelivery> {
  if (!senderFor("sms")) return "off";
  if (!rateTake("visit-to", to, TEXTS_PER_PHONE_A_DAY, 24 * 60 * MINUTE) || !rateTake("visits-out", "sms", VISIT_TEXTS_A_DAY, 24 * 60 * MINUTE)) {
    console.warn("[visits] not sending a text: the day's limit has been reached.");
    return "limit";
  }
  return deliverText(to, text, person);
}

/**
 * Sends whatever is due, and says how many went. Safe to call as often as you
 * like, and from more than one place at once.
 */
export async function sendVisitTexts(db: Db, now: number, send: Deliver = deliver): Promise<number> {
  // Demo jobs and tradesmen text nobody. Nor does a job whose tradesman has been switched off: somebody has to sort that out first.
  const jobs = db
    .prepare(
      `SELECT j.id AS id, t.id AS tradesman_id FROM jobs j JOIN quotes q ON q.id = j.awarded_quote_id JOIN tradesmen t ON t.id = q.tradesman_id
       WHERE j.status = 'in_progress' AND j.start_agreed_at IS NOT NULL AND j.start_time IS NOT NULL AND j.start_on >= ?
         AND j.is_demo = 0 AND t.is_demo = 0 AND t.active = 1`,
    )
    // From the day before, so a visit just after midnight is never missed.
    .all(new Date(now - 24 * 60 * MINUTE).toISOString().slice(0, 10)) as { id: string; tradesman_id: string }[];

  const going: Promise<boolean>[] = [];
  for (const found of jobs) {
    for (const party of ["customer", "tradesman"] as const) {
      const claimed = db.transaction(() => claim(db, found, party, now))();
      if (claimed) going.push(deliverClaimed(db, claimed, send));
    }
  }
  return (await Promise.all(going)).filter(Boolean).length;
}

type Claimed = { id: string; to: string; text: string; person: Person };

/** Decides on one side's next text and writes it down, all in one go, so nothing can change in between and nobody else can send it too. */
function claim(db: Db, found: { id: string; tradesman_id: string }, party: StartParty, now: number): Claimed | null {
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(found.id) as JobRow | undefined;
  const visit = job ? bookedVisit(job) : null;
  if (!job || !visit) return null;
  const kinds = db.prepare("SELECT kind FROM visit_texts WHERE job_id = ? AND visit = ? AND party = ?").all(job.id, visit.agreedAt, party) as { kind: VisitTextKind }[];
  const { send, skip } = dueTexts(visit.at, now, new Set(kinds.map((k) => k.kind)));

  const write = (kind: VisitTextKind, status: string): string | null => {
    const id = newId();
    const done = db.prepare("INSERT OR IGNORE INTO visit_texts (id, job_id, visit, party, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, job.id, visit.agreedAt, party, kind, status, now);
    return done.changes === 1 ? id : null;
  };
  for (const kind of skip) write(kind, "skipped");
  if (!send) return null;

  const phone = mobileOnFile(db, party === "customer" ? { jobId: job.id, linkId: job.link_id } : { tradesmanId: found.tradesman_id });
  if (!phone) {
    write(send, "no_mobile");
    return null;
  }
  if (send === "booked") {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM visit_texts WHERE job_id = ? AND party = ? AND kind = 'booked' AND status != 'limit' AND created_at > ?").get(job.id, party, now - 24 * 60 * MINUTE) as { n: number };
    if (n >= CONFIRMATIONS_A_DAY) {
      write(send, "limit");
      return null;
    }
  }
  const id = write(send, "sending");
  if (!id) return null;
  const tradesman = db.prepare("SELECT name FROM tradesmen WHERE id = ?").get(found.tradesman_id) as Pick<TradesmanRow, "name">;
  // Only the mobile on file. No email: it isn't needed for a text, and theirs may not have been proved.
  const person: Person = { name: (party === "customer" ? job.customer_name : tradesman.name) || `${BRAND.name} ${party}`, email: "", phone };
  return { id, to: phone, text: visitText(send, party, { ...visit, ref: job.ref }), person };
}

async function deliverClaimed(db: Db, text: Claimed, send: Deliver): Promise<boolean> {
  let status: TextDelivery = "failed";
  try {
    status = await send(text.to, text.text, text.person);
  } catch (error) {
    console.error("[visits] a text couldn't be sent", error instanceof Error ? error.message : error);
  }
  db.prepare("UPDATE visit_texts SET status = ? WHERE id = ?").run(status, text.id);
  return status === "sent";
}

/** What became of the texts for each job's visit as it stands, for the admin. */
export function visitTextsFor(db: Db, job: JobRow): VisitTextDTO[] {
  const visit = bookedVisit(job);
  if (!visit) return [];
  return db
    .prepare("SELECT party, kind, status, created_at AS at FROM visit_texts WHERE job_id = ? AND visit = ? AND status != 'skipped' ORDER BY created_at, party")
    .all(job.id, visit.agreedAt) as VisitTextDTO[];
}
