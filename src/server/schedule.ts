import { ukDay } from "@/lib/late";
import { ukMoment } from "@/lib/visit";
import { conflict } from "./errors";
import type { Db } from "./db";
export function appointments(db: Db) {
  return db
    .prepare(
      `SELECT j.id AS job,j.ref,j.start_on AS day,j.start_time AS time,j.start_agreed_at AS agreed,q.tradesman_id AS trade,coalesce(s.crew,'') AS crew,lower(trim(coalesce(c.van,''))) AS van,coalesce(s.minutes,60) AS minutes,coalesce(s.travel,0) AS travel FROM jobs j JOIN quotes q ON q.id=j.awarded_quote_id LEFT JOIN slots s ON s.job=j.id LEFT JOIN crews c ON c.id=s.crew WHERE j.status IN ('awarded','in_progress')`,
    )
    .all() as { job: string; ref: string; day: string; time: string; agreed: number; trade: string; crew: string; van: string; minutes: number; travel: number }[];
}
// A blank crew reserves the whole business. Travel belongs before arrival.
export function checkSlot(db: Db, id: string, day: string, time: string) {
  const list = appointments(db),
    slot = list.find((j) => j.job === id);
  if (!slot) throw conflict("Refresh the appointment.");
  const start = ukMoment(day, time);
  const end = start + slot.minutes * 60000;
  if (
    db
      .prepare("SELECT 1 FROM holidays WHERE trade=? AND (crew='' OR ?='' OR crew=?) AND first<=? AND last>=?")
      .get(slot.trade, slot.crew, slot.crew, ukDay(end - 1), ukDay(start - slot.travel * 60000))
  )
    throw conflict("The crew is unavailable on this day.");
  for (const j of list) {
    if (j.job === id || !j.agreed || j.trade !== slot.trade || !j.time || !j.day || (j.crew && slot.crew && j.crew !== slot.crew && (!slot.van || j.van !== slot.van))) continue;
    const at = ukMoment(j.day, j.time);
    if (start - slot.travel * 60000 < at + j.minutes * 60000 && at - j.travel * 60000 < end)
      throw conflict("This tradesperson already has a visit at that time, including travel. Suggest another time.", "visit_clash");
  }
}
