import { PORTFOLIO_BOX } from "@/lib/terms";
import type { PortfolioItem } from "@/lib/types";
import type { Db, PortfolioPhotoRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";

/**
 * A tradesman's portfolio: photos of work they have done. A customer sees
 * them beside the tradesman's price, under the price's own address, so they
 * still don't learn whose it is. A picture can name somebody as easily as
 * words can, so each one waits for the admin to pass it, and can't be sent at
 * all until the tradesman has ticked a box saying there is nothing like that
 * in it. The words they ticked are kept with the photo.
 */

export const PORTFOLIO_MAX = 12;

type By = "tradesman" | "admin";

const rowsFor = (db: Db, tradesmanId: string) => db.prepare("SELECT * FROM portfolio_photos WHERE tradesman_id = ? ORDER BY created_at, id").all(tradesmanId) as PortfolioPhotoRow[];

/** Checked before the file is read, so nothing is stored for somebody who hasn't ticked the box or has no room. */
export function assertCanAdd(db: Db, tradesmanId: string, agreed: string | null): void {
  if (agreed !== PORTFOLIO_BOX.id) throw badRequest("Tick the box to say there's nothing personal in the photo first.");
  if (rowsFor(db, tradesmanId).length >= PORTFOLIO_MAX) throw conflict(`That's ${PORTFOLIO_MAX} photos, the most a portfolio holds. Remove one to add another.`, "full");
}

/** Adds a stored photo. One the admin adds is passed already; a tradesman's waits. */
export function addPortfolioPhoto(db: Db, tradesmanId: string, fileKey: string, by: By, now: number): PortfolioPhotoRow {
  return db.transaction(() => {
    if (rowsFor(db, tradesmanId).length >= PORTFOLIO_MAX) throw conflict(`That's ${PORTFOLIO_MAX} photos, the most a portfolio holds.`, "full");
    const id = newId();
    db.prepare("INSERT INTO portfolio_photos (id, tradesman_id, file_key, agreed_text, checked_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, tradesmanId, fileKey, PORTFOLIO_BOX.text, by === "admin" ? now : null, now);
    if (by === "tradesman") logEvent(db, { type: "tradesman.portfolio", actor: "tradesman", tradesmanId, summary: "A tradesman added a photo to their portfolio. Have a look at it before customers see it" }, now);
    return db.prepare("SELECT * FROM portfolio_photos WHERE id = ?").get(id) as PortfolioPhotoRow;
  })();
}

export function getPortfolioPhoto(db: Db, tradesmanId: string, photoId: string): PortfolioPhotoRow {
  const row = db.prepare("SELECT * FROM portfolio_photos WHERE id = ? AND tradesman_id = ?").get(photoId, tradesmanId) as PortfolioPhotoRow | undefined;
  if (!row) throw notFound("That photo isn't there.");
  return row;
}

/** Removes one, by its owner or the admin. Hands the file back for the route to delete. */
export function removePortfolioPhoto(db: Db, tradesmanId: string, photoId: string): string {
  const row = getPortfolioPhoto(db, tradesmanId, photoId);
  db.prepare("DELETE FROM portfolio_photos WHERE id = ?").run(row.id);
  return row.file_key;
}

/** The admin's yes or no. No needs a reason, which the tradesman is shown; yes clears it. */
export function decidePortfolioPhoto(db: Db, tradesmanId: string, photoId: string, yes: boolean, reason: string, now: number): void {
  getPortfolioPhoto(db, tradesmanId, photoId);
  const why = reason.trim();
  if (!yes && why.length < 3) throw badRequest("Say why, so they know what to change.");
  db.prepare("UPDATE portfolio_photos SET checked_at = ?, refused_reason = ? WHERE id = ?").run(yes ? now : null, yes ? "" : why.slice(0, 300), photoId);
}

/** Every photo, for the tradesman and the admin, each at its owner's address. */
export function portfolioItems(db: Db, tradesmanId: string, prefix: string): PortfolioItem[] {
  return rowsFor(db, tradesmanId).map((row) => ({
    id: row.id,
    url: `${prefix}/portfolio/${row.id}`,
    state: row.checked_at !== null ? "yes" : row.refused_reason ? "no" : "waiting",
    reason: row.refused_reason,
    createdAt: row.created_at,
  }));
}

/** The ids of the photos a customer may be shown: passed by the admin, and nothing else. */
export function passedIds(db: Db, tradesmanId: string): string[] {
  return (db.prepare("SELECT id FROM portfolio_photos WHERE tradesman_id = ? AND checked_at IS NOT NULL ORDER BY created_at, id").all(tradesmanId) as { id: string }[]).map((r) => r.id);
}

/**
 * The file for one portfolio photo on one of the prices on a customer's job,
 * or null. The same rule as the price's own photo (`photoForPrice`): the price
 * is on offer, or it is the one they accepted. Only passed photos, and only
 * that tradesman's.
 */
export function portfolioForPrice(db: Db, jobId: string, quoteId: string, photoId: string): string | null {
  const row = db
    .prepare(
      `SELECT p.file_key AS key, q.status AS quote_status, j.status AS job_status, j.show_prices AS shown, j.awarded_quote_id AS winner
       FROM quotes q JOIN jobs j ON j.id = q.job_id JOIN portfolio_photos p ON p.tradesman_id = q.tradesman_id
       WHERE q.id = ? AND q.job_id = ? AND p.id = ? AND p.checked_at IS NOT NULL`,
    )
    .get(quoteId, jobId, photoId) as { key: string; quote_status: string; job_status: string; shown: number; winner: string | null } | undefined;
  if (!row) return null;
  const onOffer = row.shown === 1 && row.job_status === "open" && row.quote_status === "submitted";
  const theirs = row.winner === quoteId && row.quote_status === "accepted" && ["awarded", "in_progress", "completed"].includes(row.job_status);
  return onOffer || theirs ? row.key : null;
}
