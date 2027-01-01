import { formatIsoDay } from "@/lib/format";
import { addDays, isIsoDay, ukDay } from "@/lib/late";
import { isClockTime, ukMoment, visitWords } from "@/lib/visit";
import type { StartDTO } from "@/lib/types";
import { customerToConfirm, noWorkBefore } from "./agreements";
import type { Db, JobRow } from "./db";
import { badRequest, conflict } from "./errors";
import { logEvent, type Actor } from "./events";
import { requireJob } from "./jobs";
import { calendarFor } from "./visits";

/**
 * Agreeing when the tradesman arrives. Either side suggests a day and a time,
 * and it is only agreed when the other says yes to exactly that, or suggests
 * another. All that passes between them is a date and a time: no message, so no way to swap numbers.
 *
 * A date never gets round the customer's 14 days. If they chose to wait, no
 * day inside them can be suggested or agreed.
 */

export type StartParty = "customer" | "tradesman";

/** How far ahead a start can be agreed. Past this it is a typing slip. */
export const START_WITHIN_DAYS = 365;

const open = (job: JobRow) => Boolean(job.awarded_quote_id) && (job.status === "awarded" || job.status === "in_progress");

function requireOpen(db: Db, job: JobRow): void {
  if (!open(job)) throw conflict("A start date can be agreed once a price is accepted, until the work is finished.", "no_start");
  // Until they have, they haven't said whether work may start inside their 14 days.
  if (customerToConfirm(db, job)) throw conflict("The customer has to confirm the terms before a start date can be agreed.", "confirm_first");
}

function checkWhen(job: JobRow, day: string, time: string, now: number): void {
  const today = ukDay(now);
  if (!isIsoDay(day) || day < today) throw badRequest("Choose today or a later day.", { startOn: "Choose today or a later day" });
  if (day > addDays(today, START_WITHIN_DAYS)) throw badRequest("Choose a day within the next year.", { startOn: "Choose a day within the next year" });
  if (!isClockTime(time)) throw badRequest("Choose a time.", { startTime: "Choose a time" });
  if (ukMoment(day, time) <= now) throw badRequest("That time has passed. Choose a later one.", { startTime: "Choose a later time" });
  const earliest = noWorkBefore(job, today);
  if (earliest && day < earliest) throw conflict(`The work can't start before ${formatIsoDay(earliest)}, because the customer chose to wait until their days to cancel are up.`, "too_soon");
}

/** What either side is told. `you` says whether the suggestion is the viewer's own. */
export function startFor(db: Db, job: JobRow, viewer: StartParty, calendarFileUrl: string): StartDTO | null {
  if (!open(job) || customerToConfirm(db, job)) return null;
  return { on: job.start_on, time: job.start_time, agreed: job.start_agreed_at !== null, yours: job.start_by === viewer, calendar: calendarFor(job, viewer, calendarFileUrl) };
}

/** A day and an arrival time, as they are in the UK. */
export type When = { day: string; time: string };

/** Suggests a day and time, replacing whatever was suggested or agreed before. The other side has to say yes to it. */
export function suggestStart(db: Db, jobId: string, by: StartParty, when: When, now: number, actor: Actor = by): JobRow {
  const { day, time } = when;
  return db.transaction((): JobRow => {
    const job = requireJob(db, jobId);
    requireOpen(db, job);
    checkWhen(job, day, time, now);
    // Suggesting the other side's own day back to them would undo their suggestion and leave nobody's answer.
    if (job.start_on === day && job.start_time === time) {
      if (job.start_agreed_at !== null || job.start_by === by) return job;
      return agreeStart(db, jobId, by, when, now, actor);
    }
    db.prepare("UPDATE jobs SET start_on = ?, start_time = ?, start_by = ?, start_agreed_at = NULL, updated_at = ? WHERE id = ?").run(day, time, by, now, jobId);
    logEvent(db, { type: "job.start_suggested", actor, jobId, summary: `The ${by} suggested ${visitWords(day, time)} for ${job.ref}${job.start_agreed_at !== null ? ". The time agreed before no longer stands" : ""}` }, now);
    return requireJob(db, jobId);
  })();
}

/** Says yes to the day the other side suggested. `saw` is what was on screen, so nobody agrees to one that has just changed. */
export function agreeStart(db: Db, jobId: string, by: StartParty, saw: When, now: number, actor: Actor = by): JobRow {
  return db.transaction((): JobRow => {
    const job = requireJob(db, jobId);
    requireOpen(db, job);
    if (job.start_on !== saw.day || job.start_time !== saw.time) throw conflict("The date or time has changed. Have another look.", "changed");
    if (job.start_agreed_at !== null) return job;
    if (job.start_by === by) throw conflict("You suggested this time. The other side has to agree to it.", "your_own");
    checkWhen(job, saw.day, saw.time, now);
    if (
      db
        .prepare(
          "SELECT 1 FROM jobs other JOIN quotes q ON q.id=other.awarded_quote_id WHERE other.id!=? AND other.status='in_progress' AND other.start_agreed_at IS NOT NULL AND other.start_on=? AND other.start_time=? AND q.tradesman_id=(SELECT tradesman_id FROM quotes WHERE id=?)",
        )
        .get(jobId, saw.day, saw.time, job.awarded_quote_id)
    )
      throw conflict("This tradesperson already has a visit at that time. Suggest another time.", "visit_clash");
    db.prepare("UPDATE jobs SET start_agreed_at = ?, updated_at = ? WHERE id = ?").run(now, now, jobId);
    logEvent(db, { type: "job.start_agreed", actor, jobId, summary: `${job.ref} visit agreed: ${visitWords(saw.day, saw.time)}` }, now);
    return requireJob(db, jobId);
  })();
}
