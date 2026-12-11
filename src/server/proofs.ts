import { bioView } from "./biometric";
import { LINK_KIND_IDS, LINK_KINDS, OWN_FIGURES } from "@/lib/categories";
import { SETUP_NEEDED, type SetupItem } from "@/lib/setup";
import { portfolioItems } from "./portfolio";
import { tradesmanSummary } from "./reviews";
import { formatIsoDay } from "@/lib/format";
import { addDays, isIsoDay, ukDay } from "@/lib/late";
import type { Found, InsuranceView, LinkKind, ProofCheck, ProofWhat, TradeLinkDTO, TradeProfileView, TrustDTO } from "@/lib/types";
import type { Db, TradeLinkRow, TradesmanRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { decideIdUnseen, idCheckView } from "./idchecks";
import { canSearch, fetchOne, LookupFailed, typedChoice, type Fetcher } from "./lookups";

// The tick itself is given and taken away where the pictures are checked. It is offered from here
// too, because this is where everything else about a profile is.
export { setIdVerified } from "./idchecks";

/**
 * A tradesman's profile: the things a customer can weigh one price against
 * another by. A photo, whether their ID has been checked, their Google and
 * Facebook reviews, and how long their company has been going.
 *
 * Two rules keep it honest.
 *
 * Figures are never taken from a browser. Picking a search result sends back
 * only its id, and the stars, the count and the date are read from the
 * service again here. Where there is no service they are typed in: by the
 * admin, or (for `OWN_FIGURES`) by the tradesman, whose figures wait for the
 * admin to approve them like anything else they add.
 *
 * And a customer is only shown what the admin has checked. Anybody can point
 * at a well-reviewed business that isn't theirs, so a link a tradesman adds
 * themselves waits, the way bank details do, until the admin has confirmed it
 * is really them. A photo waits too: a picture can carry a business name or a
 * phone number as easily as words can, and a customer is not told who a price
 * is from until the job is theirs. What the admin adds is taken as checked.
 */

type Env = Record<string, string | undefined>;
type By = "tradesman" | "admin";
const tradeName = (t: Pick<TradesmanRow, "name" | "business_name">) => t.business_name || t.name;

export function isLinkKind(value: unknown): value is LinkKind {
  return typeof value === "string" && (LINK_KIND_IDS as readonly string[]).includes(value);
}

export function linksFor(db: Db, tradesmanId: string): TradeLinkRow[] {
  const rows = db.prepare("SELECT * FROM trade_links WHERE tradesman_id = ?").all(tradesmanId) as TradeLinkRow[];
  return LINK_KIND_IDS.flatMap((kind) => rows.filter((r) => r.kind === kind));
}

/** Whole years between a day and now. */
export function yearsSince(isoDay: string | null, now: number): number | null {
  if (!isoDay) return null;
  const then = Date.parse(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(then) || then > now) return null;
  const a = new Date(then);
  const b = new Date(now);
  let years = b.getUTCFullYear() - a.getUTCFullYear();
  if (b.getUTCMonth() < a.getUTCMonth() || (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate())) years--;
  return Math.max(0, years);
}

export function linkDTO(row: TradeLinkRow, now: number): TradeLinkDTO {
  return {
    kind: row.kind as LinkKind,
    name: row.name,
    detail: row.detail,
    url: row.url,
    status: row.status,
    rating: row.rating,
    reviewCount: row.review_count,
    foundedOn: row.founded_on,
    years: yearsSince(row.founded_on, now),
    source: row.source === "lookup" ? "lookup" : "typed",
    addedBy: row.added_by === "admin" ? "admin" : "tradesman",
    checked: row.checked_at !== null,
    // A typed name has no address to go to: that is what marks it as still to be found.
    toFind: row.source !== "lookup" && row.url === "",
    town: row.town,
    fetchedAt: row.fetched_at,
    updatedAt: row.updated_at,
  };
}

/**
 * A link's address is shown to the admin as something to press, so only a
 * plain https one is ever kept, whatever a service (or somebody posing as
 * one) sends back.
 */
export const safeUrl = (url: string): string => (/^https:\/\/[^\s"'<>\\]{1,490}$/.test(url) ? url : "");

/** Where something a service found is, as it is stored: both halves of the position or neither, and its town. */
function placed(found: Found): { lat: number | null; lng: number | null; town: string } {
  const both = typeof found.lat === "number" && typeof found.lng === "number";
  return { lat: both ? (found.lat ?? null) : null, lng: both ? (found.lng ?? null) : null, town: (found.town ?? "").slice(0, 80) };
}

function save(db: Db, tradesmanId: string, kind: LinkKind, found: Found, by: By, source: "lookup" | "typed", now: number): void {
  db.prepare(
    `INSERT INTO trade_links (tradesman_id, kind, external_id, name, detail, url, status, rating, review_count, founded_on, lat, lng, town, source, added_by, checked_at, fetched_at, created_at, updated_at)
     VALUES (@tradesman_id, @kind, @external_id, @name, @detail, @url, @status, @rating, @review_count, @founded_on, @lat, @lng, @town, @source, @added_by, @checked_at, @fetched_at, @now, @now)
     ON CONFLICT(tradesman_id, kind) DO UPDATE SET external_id = excluded.external_id, name = excluded.name, detail = excluded.detail, url = excluded.url, status = excluded.status,
       rating = excluded.rating, review_count = excluded.review_count, founded_on = excluded.founded_on, lat = excluded.lat, lng = excluded.lng, town = excluded.town,
       source = excluded.source, added_by = excluded.added_by, checked_at = excluded.checked_at, fetched_at = excluded.fetched_at, updated_at = excluded.updated_at, refused_reason = ''`,
  ).run({
    tradesman_id: tradesmanId,
    kind,
    external_id: found.id,
    name: found.name.slice(0, 160),
    detail: found.detail.slice(0, 240),
    url: safeUrl(found.url),
    status: found.status.slice(0, 40),
    rating: found.rating,
    review_count: found.reviewCount,
    founded_on: found.foundedOn,
    ...placed(found),
    source,
    added_by: by,
    // The admin picking it is the admin vouching for it.
    checked_at: by === "admin" ? now : null,
    fetched_at: source === "lookup" ? now : null,
    now,
  });
}

/**
 * Sets one of a tradesman's proofs from what they picked. `pick` is the id of
 * a search result, or (where nothing can be searched) the link or number they
 * typed. Either way the details are worked out here, not taken from them.
 */
export async function chooseLink(
  db: Db,
  tradesman: TradesmanRow,
  kind: LinkKind,
  pick: string,
  by: By,
  now: number,
  env: Env = process.env,
  fetcher: Fetcher = fetch,
): Promise<TradeLinkRow> {
  let found: Found | null;
  const searched = canSearch(kind, env);
  if (searched) {
    try {
      found = await fetchOne(kind, pick, env, fetcher);
    } catch (error) {
      if (error instanceof LookupFailed) throw conflict(`${LINK_KINDS[kind].label} couldn't be reached just now. Try again in a minute.`, "lookup_failed");
      throw error;
    }
    if (!found) throw notFound(`That isn't on ${LINK_KINDS[kind].label} any more. Search again.`);
  } else {
    found = typedChoice(kind, pick);
    if (!found) throw badRequest(kind === "company" ? "Type the company's name, or its number." : `Type the business's name, or paste its ${LINK_KINDS[kind].label} link.`);
  }
  db.transaction(() => {
    save(db, tradesman.id, kind, found, by, searched ? "lookup" : "typed", now);
    if (by === "tradesman") {
      const what = `${LINK_KINDS[kind].label} ${kind === "company" ? "company" : "page"}`;
      // A name on its own is a job for the admin: nothing can be checked until the real thing has been found.
      const summary = found.url === "" && !searched ? `${tradeName(tradesman)} gave the name of their ${what}. Find it for them under Tradesmen` : `${tradeName(tradesman)} added their ${what}. Check it's really theirs under Tradesmen`;
      logEvent(db, { type: "tradesman.link", actor: "tradesman", tradesmanId: tradesman.id, summary }, now);
    }
  })();
  return db.prepare("SELECT * FROM trade_links WHERE tradesman_id = ? AND kind = ?").get(tradesman.id, kind) as TradeLinkRow;
}

export function removeLink(db: Db, tradesmanId: string, kind: LinkKind): void {
  db.prepare("DELETE FROM trade_links WHERE tradesman_id = ? AND kind = ?").run(tradesmanId, kind);
}

/** The admin confirming a link a tradesman added really is theirs. From then on customers are shown it. */
export function checkLink(db: Db, tradesmanId: string, kind: LinkKind, checked: boolean, now: number): void {
  const done = db.prepare("UPDATE trade_links SET checked_at = ?, refused_reason = '', updated_at = ? WHERE tradesman_id = ? AND kind = ?").run(checked ? now : null, now, tradesmanId, kind);
  if (done.changes === 0) throw notFound("There's nothing there to check.");
}

export type Figures = { rating?: number | null; reviewCount?: number | null; foundedOn?: string | null };

/**
 * Figures typed in by hand. The admin's can be for any link, and typing them
 * is also vouching for it, so `seen` says which version they were looking at.
 */
export function setFigures(db: Db, tradesmanId: string, kind: LinkKind, figures: Figures, now: number, seen?: number): void {
  saveFigures(db, tradesmanId, kind, figures, "admin", now, seen);
}

/**
 * The tradesman's own figures, for the kinds they may type and never over
 * ones a service gave. They take the link back to waiting, so a customer sees
 * neither the new figures nor the old until the admin has approved them.
 */
export function proposeFigures(db: Db, tradesman: TradesmanRow, kind: LinkKind, figures: Omit<Figures, "foundedOn">, seen: number, now: number): void {
  const row = linksFor(db, tradesman.id).find((l) => l.kind === kind);
  if (!OWN_FIGURES.includes(kind) || row?.source === "lookup") throw badRequest(`${LINK_KINDS[kind].label}'s details can't be typed in.`);
  // Saved again with nothing different, an approved link stays approved.
  if (row && row.updated_at === seen && row.checked_at !== null && row.rating === figures.rating && row.review_count === figures.reviewCount) return;
  db.transaction(() => {
    saveFigures(db, tradesman.id, kind, { rating: figures.rating, reviewCount: figures.reviewCount }, "tradesman", now, seen);
    logEvent(db, { type: "tradesman.link", actor: "tradesman", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} changed their ${LINK_KINDS[kind].label} figures. Check them against the page under Tradesmen` }, now);
  })();
}

function saveFigures(db: Db, tradesmanId: string, kind: LinkKind, figures: Figures, by: By, now: number, seen?: number): void {
  const row = db.prepare("SELECT * FROM trade_links WHERE tradesman_id = ? AND kind = ?").get(tradesmanId, kind) as TradeLinkRow | undefined;
  if (!row) throw notFound("Add the link first, then its figures.");
  if (seen !== undefined && row.updated_at !== seen) throw conflict("This has changed since you opened it. Have another look, then try again.", "changed");
  const rating = figures.rating === undefined ? row.rating : figures.rating;
  const reviews = figures.reviewCount === undefined ? row.review_count : figures.reviewCount;
  const founded = figures.foundedOn === undefined ? row.founded_on : figures.foundedOn;
  if (kind !== "company" && rating === null && reviews === null) throw badRequest("Enter the stars, the number of reviews, or both.", { rating: "Enter one or both" });
  if (rating !== null && (!Number.isFinite(rating) || rating < 0 || rating > 5)) throw badRequest("Stars go from 0 to 5.", { rating: "Stars go from 0 to 5" });
  if (reviews !== null && (!Number.isInteger(reviews) || reviews < 0 || reviews > 1_000_000)) throw badRequest("Enter how many reviews as a whole number.", { reviewCount: "Enter a whole number" });
  if (founded !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(founded) || Number.isNaN(Date.parse(`${founded}T00:00:00Z`)) || Date.parse(`${founded}T00:00:00Z`) > now)) {
    throw badRequest("Enter the day the company was incorporated.", { foundedOn: "Enter a real date in the past" });
  }
  db.prepare("UPDATE trade_links SET rating = ?, review_count = ?, founded_on = ?, status = CASE WHEN kind = 'company' AND status = '' THEN 'active' ELSE status END, source = 'typed', checked_at = ?, refused_reason = '', updated_at = ? WHERE tradesman_id = ? AND kind = ?").run(
    rating === null ? null : Math.round(rating * 10) / 10,
    reviews,
    founded,
    by === "admin" ? now : null,
    // Always a new version, even within the same millisecond, so a decision on the old one can't land on this.
    Math.max(now, row.updated_at + 1),
    tradesmanId,
    kind,
  );
}

/**
 * Stores which file is a tradesman's photo. Returns the file it replaced, for
 * deleting. One the tradesman adds waits for the admin to look at it before
 * any customer is shown it; one the admin adds has been looked at already.
 */
export function setPhoto(db: Db, tradesmanId: string, fileKey: string | null, by: By, now: number): string | null {
  const row = db.prepare("SELECT photo_key, name, business_name FROM tradesmen WHERE id = ?").get(tradesmanId) as { photo_key: string | null; name: string; business_name: string } | undefined;
  if (!row) throw notFound("That tradesman no longer exists.");
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET photo_key = ?, photo_updated_at = ?, photo_checked_at = ?, photo_refused_reason = '', updated_at = ? WHERE id = ?").run(fileKey, fileKey ? now : null, fileKey && by === "admin" ? now : null, now, tradesmanId);
    if (fileKey && by === "tradesman") {
      logEvent(db, { type: "tradesman.photo", actor: "tradesman", tradesmanId, summary: `${tradeName(row)} added a photo. Have a look at it under Tradesmen before customers see it` }, now);
    }
  })();
  return row.photo_key;
}

/** The admin passing a photo a tradesman added (a face, and nothing that says who they are), or taking that back. */
export function checkPhoto(db: Db, tradesmanId: string, checked: boolean, now: number): void {
  const done = db.prepare("UPDATE tradesmen SET photo_checked_at = ?, photo_refused_reason = '', updated_at = ? WHERE id = ? AND photo_key IS NOT NULL").run(checked ? now : null, now, tradesmanId);
  if (done.changes === 0) throw notFound("There's no photo there to check.");
}

/* ------------------------------ public liability insurance ------------------------------ */

/**
 * Public liability insurance: who it is with, how much it covers and the day
 * it runs out, with a photo of the certificate for the admin to hold them
 * against. It works like everything else on a profile. What a tradesman adds
 * waits for the admin; what the admin adds is taken as checked; and a customer
 * is shown a tick only for cover that has been checked and hasn't run out.
 * The day it runs out, the tick goes by itself: nobody has to remember.
 */
export type InsuranceInput = { insurer: string; coverPounds: number | null; expiresOn: string };

/** The longest a policy can be said to run: a little over three years, which covers any real one and stops a typing slip. */
const LONGEST_COVER_DAYS = 1_100;
/** The most cover anybody can claim, in pounds. */
export const MAX_COVER_POUNDS = 50_000_000;

type Cover = Pick<TradesmanRow, "pl_insurer" | "pl_cover_pounds" | "pl_expires_on" | "pl_doc_key" | "pl_updated_at" | "pl_added_by" | "pl_checked_at" | "pl_refused_reason">;

const hasCover = (t: Cover): boolean => t.pl_expires_on !== null || t.pl_doc_key !== null || t.pl_insurer !== "";
const coverRunning = (t: Pick<Cover, "pl_expires_on">, today: string): boolean => t.pl_expires_on !== null && t.pl_expires_on >= today;
/** A new version number for the cover, later than the last even within the same millisecond, so a decision on the old one can't land on this. */
const nextVersion = (t: Pick<Cover, "pl_updated_at">, now: number): number => Math.max(now, (t.pl_updated_at ?? 0) + 1);

const freshCover = (db: Db, id: string): TradesmanRow => {
  const row = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(id) as TradesmanRow | undefined;
  if (!row) throw notFound("That tradesman no longer exists.");
  return row;
};

/** Saves the details of somebody's cover. A tradesman's wait for the admin; saved again with nothing different, approved cover stays approved. */
export function setInsurance(db: Db, tradesmanId: string, input: InsuranceInput, by: By, now: number): void {
  const row = freshCover(db, tradesmanId);
  const insurer = input.insurer.trim().slice(0, 100);
  const today = ukDay(now);
  if (insurer.length < 2) throw badRequest("Enter who the insurance is with.", { insurer: "Enter the insurer's name" });
  if (input.coverPounds !== null && (!Number.isInteger(input.coverPounds) || input.coverPounds < 1 || input.coverPounds > MAX_COVER_POUNDS)) throw badRequest("Enter how much the policy covers, in pounds.", { coverPounds: "Enter the cover in pounds" });
  if (!isIsoDay(input.expiresOn)) throw badRequest("Enter the day the cover runs out.", { expiresOn: "Enter the day it runs out" });
  if (input.expiresOn < today) throw badRequest("That cover has already run out. Enter the details of the current policy.", { expiresOn: "That date has passed" });
  if (input.expiresOn > addDays(today, LONGEST_COVER_DAYS)) throw badRequest("That date is a long way off. Check the year.", { expiresOn: "Check the year" });

  const same = row.pl_insurer === insurer && row.pl_cover_pounds === input.coverPounds && row.pl_expires_on === input.expiresOn;
  if (same && (by === "tradesman" || row.pl_checked_at !== null)) return;
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET pl_insurer = ?, pl_cover_pounds = ?, pl_expires_on = ?, pl_updated_at = ?, pl_added_by = ?, pl_checked_at = ?, pl_refused_reason = '', updated_at = ? WHERE id = ?").run(
      insurer,
      input.coverPounds,
      input.expiresOn,
      nextVersion(row, now),
      by,
      // The admin typing it in is the admin vouching for it.
      by === "admin" ? now : null,
      now,
      tradesmanId,
    );
    if (by === "tradesman") logEvent(db, { type: "tradesman.insurance", actor: "tradesman", tradesmanId, summary: `${tradeName(row)} added their public liability insurance. Check it against the certificate under Tradesmen` }, now);
  })();
}

/** Stores which file is the photo of their certificate, and returns the one it replaced. A new one from the tradesman goes back to waiting. */
export function setInsuranceDoc(db: Db, tradesmanId: string, fileKey: string, by: By, now: number): string | null {
  const row = freshCover(db, tradesmanId);
  db.prepare("UPDATE tradesmen SET pl_doc_key = ?, pl_updated_at = ?, pl_added_by = COALESCE(pl_added_by, ?), pl_checked_at = ?, pl_refused_reason = '', updated_at = ? WHERE id = ?").run(fileKey, nextVersion(row, now), by, by === "admin" ? row.pl_checked_at : null, now, tradesmanId);
  return row.pl_doc_key;
}

/** Takes somebody's insurance off their profile altogether. Returns the certificate's file, for deleting. */
export function removeInsurance(db: Db, tradesmanId: string, now: number): string | null {
  const row = freshCover(db, tradesmanId);
  db.prepare("UPDATE tradesmen SET pl_insurer = '', pl_cover_pounds = NULL, pl_expires_on = NULL, pl_doc_key = NULL, pl_updated_at = ?, pl_added_by = NULL, pl_checked_at = NULL, pl_refused_reason = '', updated_at = ? WHERE id = ?").run(nextVersion(row, now), now, tradesmanId);
  return row.pl_doc_key;
}

/**
 * Somebody's cover as they, or the admin, see it. The certificate's address is
 * only ever given to the admin: like a picture of ID, its owner is told it has
 * arrived and is not sent it back.
 */
export function insuranceView(t: Cover & Pick<TradesmanRow, "id">, viewer: By, now: number): InsuranceView {
  return {
    insurer: t.pl_insurer,
    coverPounds: t.pl_cover_pounds,
    expiresOn: t.pl_expires_on,
    hasDoc: t.pl_doc_key !== null,
    docUrl: viewer === "admin" && t.pl_doc_key ? `/api/admin/tradesmen/${t.id}/insurance?v=${t.pl_updated_at ?? 0}` : null,
    checked: t.pl_checked_at !== null && !t.pl_refused_reason,
    expired: t.pl_expires_on !== null && !coverRunning(t, ukDay(now)),
    addedBy: t.pl_added_by === "admin" ? "admin" : t.pl_added_by === "tradesman" ? "tradesman" : null,
    seen: t.pl_updated_at ?? 0,
  };
}

/** What a customer is told of somebody's cover: that it has been checked and is running, and how much it is for. Null otherwise. */
export function insuredFor(t: Partial<Cover>, now: number): TrustDTO["insured"] {
  if (t.pl_checked_at == null || t.pl_refused_reason || !t.pl_expires_on || !coverRunning({ pl_expires_on: t.pl_expires_on }, ukDay(now))) return null;
  return { coverPounds: t.pl_cover_pounds ?? null };
}

/** What a tradesman is told when the admin says no. */
export const DO_AGAIN: Record<Exclude<ProofWhat, "id">, string> = {
  photo: "Please add a different photo. It should show your face clearly, with no name, logo or number in it.",
  insurance: "We couldn't confirm your public liability insurance. Please check the details and send a clear photo of your certificate, or get in touch.",
  google: "We couldn't confirm this Google listing is yours. Please find the right one, or get in touch.",
  facebook: "We couldn't confirm this Facebook page or its figures. Please check both are right, or get in touch.",
  yell: "We couldn't confirm this Yell listing or its figures. Please check both are right, or get in touch.",
  company: "We couldn't confirm this company is yours. Please find the right one, or get in touch.",
};

/** Why a customer would be shown nothing of a link even once it is checked, or null when there is something to show. The same rules as `trustOf`. */
function nothingToShow(link: TradeLinkRow): string | null {
  if (link.kind !== "company") return link.rating === null && link.review_count === null ? "Add the figures first, so there's something for customers to see." : null;
  if (link.status !== "" && link.status !== "active") return "That company isn't active, so customers can't be shown it.";
  return link.founded_on === null ? "Add the date it was incorporated first." : null;
}

/** Where each of the things the admin checks stands, for the admin and for the tradesman themselves. */
export function checksFor(db: Db, tradesman: TradesmanRow, now: number = Date.now()): ProofCheck[] {
  const id = idCheckView(db, tradesman);
  const links = linksFor(db, tradesman.id);
  const ranOut = tradesman.pl_expires_on !== null && !coverRunning(tradesman, ukDay(now));
  return [
    { what: "id", state: tradesman.id_verified_at !== null ? "yes" : id.state === "sent_back" ? "no" : id.state === "none" ? "none" : "waiting", reason: id.reason, seen: 0 },
    {
      what: "photo",
      state: !tradesman.photo_key ? "none" : tradesman.photo_refused_reason ? "no" : tradesman.photo_checked_at !== null ? "yes" : "waiting",
      reason: tradesman.photo_refused_reason,
      seen: tradesman.photo_updated_at ?? 0,
    },
    {
      what: "insurance",
      // Cover that has run out is back to waiting, with a reason: there is something for them to do, and nothing for a customer to be shown.
      state: !hasCover(tradesman) ? "none" : tradesman.pl_refused_reason ? "no" : tradesman.pl_checked_at !== null && !ranOut ? "yes" : "waiting",
      reason: tradesman.pl_refused_reason || (ranOut ? `Your public liability insurance ran out on ${formatIsoDay(tradesman.pl_expires_on as string)}. Please add the new policy and a photo of its certificate.` : ""),
      seen: tradesman.pl_updated_at ?? 0,
    },
    ...LINK_KIND_IDS.map((kind): ProofCheck => {
      const link = links.find((l) => l.kind === kind);
      if (!link) return { what: kind, state: "none", reason: "", seen: 0 };
      return { what: kind, state: link.refused_reason ? "no" : link.checked_at !== null && !nothingToShow(link) ? "yes" : "waiting", reason: link.refused_reason, seen: link.updated_at };
    }),
  ];
}

/**
 * The admin's yes or no to any one of the five, wherever it is pressed. A no
 * takes it away from customers and tells the tradesman to do it again;
 * "clear" goes back to undecided. `seen` is which version the admin was
 * looking at: if the tradesman has changed it since, nothing is decided.
 */
export function decideProof(db: Db, tradesman: TradesmanRow, what: ProofWhat, decision: "yes" | "no" | "clear", seen: number, now: number): void {
  if (what === "id") return decideIdUnseen(db, tradesman, decision, now);
  if (what === "insurance") return decideInsurance(db, tradesman.id, decision, seen, now);
  db.transaction(() => {
    const link = what === "photo" ? undefined : linksFor(db, tradesman.id).find((l) => l.kind === what);
    const current = getPhoto(db, tradesman.id);
    if (what === "photo" ? !current?.photo_key : !link) throw notFound("There's nothing there to check.");
    const version = link ? link.updated_at : (current?.photo_updated_at ?? 0);
    if (version !== seen) throw conflict("This has changed since you opened it. Have another look, then choose.", "changed");
    const why = decision === "yes" && link ? nothingToShow(link) : null;
    if (why) throw conflict(why, "nothing_to_show");
    const checkedAt = decision === "yes" ? now : null;
    const reason = decision === "no" ? DO_AGAIN[what] : "";
    if (what === "photo") db.prepare("UPDATE tradesmen SET photo_checked_at = ?, photo_refused_reason = ?, updated_at = ? WHERE id = ?").run(checkedAt, reason, now, tradesman.id);
    else db.prepare("UPDATE trade_links SET checked_at = ?, refused_reason = ? WHERE tradesman_id = ? AND kind = ?").run(checkedAt, reason, tradesman.id, what);
    if (decision === "no") {
      const named = what === "photo" ? "photo" : LINK_KINDS[what].label;
      logEvent(db, { type: "tradesman.sent_back", actor: "admin", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} was asked to do their ${named} again` }, now);
    }
  })();
}

const getPhoto = (db: Db, id: string) => db.prepare("SELECT photo_key, photo_updated_at FROM tradesmen WHERE id = ?").get(id) as Pick<TradesmanRow, "photo_key" | "photo_updated_at"> | undefined;

/** The same yes or no, for their insurance. Yes is refused for cover with no end date or one that has passed: a customer would be shown nothing. */
function decideInsurance(db: Db, tradesmanId: string, decision: "yes" | "no" | "clear", seen: number, now: number): void {
  db.transaction(() => {
    const row = freshCover(db, tradesmanId);
    if (!hasCover(row)) throw notFound("There's nothing there to check.");
    if ((row.pl_updated_at ?? 0) !== seen) throw conflict("This has changed since you opened it. Have another look, then choose.", "changed");
    if (decision === "yes" && !row.pl_expires_on) throw conflict("Add the day the cover runs out first, so customers aren't shown it after that.", "nothing_to_show");
    if (decision === "yes" && !coverRunning(row, ukDay(now))) throw conflict("That cover has run out. Ask them for the new certificate.", "nothing_to_show");
    db.prepare("UPDATE tradesmen SET pl_checked_at = ?, pl_refused_reason = ?, updated_at = ? WHERE id = ?").run(decision === "yes" ? now : null, decision === "no" ? DO_AGAIN.insurance : "", now, tradesmanId);
    if (decision === "no") logEvent(db, { type: "tradesman.sent_back", actor: "admin", tradesmanId, summary: `${tradeName(row)} was asked to do their public liability insurance again` }, now);
  })();
}

/** How long figures read from a service are trusted before they are read again. */
export const FIGURES_FRESH_MS = 7 * 86_400_000;

/**
 * Reads the figures again for links whose figures came from a service and are
 * more than a week old, a few at a time. A link that has gone from the service
 * keeps what it had. Returns how many were refreshed.
 */
export async function refreshLinks(db: Db, now: number, env: Env = process.env, fetcher: Fetcher = fetch, limit = 5): Promise<number> {
  const stale = db
    .prepare("SELECT * FROM trade_links WHERE source = 'lookup' AND external_id != '' AND (fetched_at IS NULL OR fetched_at < ?) ORDER BY fetched_at LIMIT ?")
    .all(now - FIGURES_FRESH_MS, limit) as TradeLinkRow[];
  let refreshed = 0;
  for (const row of stale) {
    const kind = row.kind as LinkKind;
    if (!canSearch(kind, env)) continue;
    try {
      const found = await fetchOne(kind, row.external_id, env, fetcher);
      if (found) {
        const at = placed(found);
        db.prepare("UPDATE trade_links SET name = ?, detail = ?, url = ?, status = ?, rating = ?, review_count = ?, founded_on = ?, lat = ?, lng = ?, town = ?, fetched_at = ? WHERE tradesman_id = ? AND kind = ? AND external_id = ?").run(
          found.name.slice(0, 160),
          found.detail.slice(0, 240),
          safeUrl(found.url),
          found.status.slice(0, 40),
          found.rating,
          found.reviewCount,
          found.foundedOn,
          at.lat,
          at.lng,
          at.town,
          now,
          row.tradesman_id,
          kind,
          row.external_id,
        );
        refreshed++;
      } else {
        // Gone from the service: don't keep asking every time.
        db.prepare("UPDATE trade_links SET fetched_at = ? WHERE tradesman_id = ? AND kind = ?").run(now, row.tradesman_id, kind);
      }
    } catch {
      // The service is having a bad moment. What is on file stays, and it is tried again next time.
    }
  }
  return refreshed;
}

/** How often the stale ones are looked for. */
const REFRESH_EVERY_MS = 60 * 60_000;
const lastRefresh = new WeakMap<Db, number>();

/**
 * `refreshLinks`, at most once an hour however often it is asked for. The
 * admin's own screen asks every few seconds, which is what keeps this going
 * without a timer of its own. Nothing waits for it: it reads in the
 * background and whoever looks next gets the newer figures.
 */
export function refreshLinksNowAndThen(db: Db, now: number, env: Env = process.env, fetcher: Fetcher = fetch): boolean {
  if (now - (lastRefresh.get(db) ?? 0) < REFRESH_EVERY_MS) return false;
  lastRefresh.set(db, now);
  void refreshLinks(db, now, env, fetcher).catch((error) => console.error("[links] refresh failed", error));
  return true;
}

/**
 * What a customer may be shown about a tradesman, built from scratch so that
 * nothing which names them can come along: no business name, no link, no id.
 * `photoUrl` is given by the caller, because the address a photo is served
 * from depends on who is looking.
 */
export function trustOf(
  db: Db,
  tradesman: Pick<TradesmanRow, "id" | "photo_key" | "photo_checked_at" | "id_verified_at" | "bio_verified_at"> & Partial<Pick<TradesmanRow, "name" | "business_name" | "pl_checked_at" | "pl_expires_on" | "pl_cover_pounds" | "pl_refused_reason">>,
  photoUrl: string | null,
  now: number,
  /** Whether `photoUrl` is the address of the blurred copy: true for a price a customer hasn't accepted yet. */
  soft = false,
  /** The addresses of their passed portfolio photos, under the price's own address. */
  portfolio: string[] = [],
  /** Where their Sleak Fix reviews can be read, under the price's own address. */
  reviewsUrl: string | null = null,
): TrustDTO {
  const checked = linksFor(db, tradesman.id).filter((l) => l.checked_at !== null);
  const reviews = (kind: LinkKind) => {
    const link = checked.find((l) => l.kind === kind);
    return link && (link.rating !== null || link.review_count !== null) ? { rating: link.rating, reviews: link.review_count } : null;
  };
  const company = checked.find((l) => l.kind === "company");
  const shown = tradesman.photo_key && tradesman.photo_checked_at !== null ? photoUrl : null;
  return {
    photoUrl: shown,
    photoSoft: shown !== null && soft,
    initial: initialOf(tradesman.business_name || tradesman.name || ""),
    idVerified: tradesman.id_verified_at !== null,
    bioVerified: tradesman.bio_verified_at !== null,
    insured: insuredFor(tradesman, now),
    google: reviews("google"),
    facebook: reviews("facebook"),
    yell: reviews("yell"),
    // A company that has been struck off is not a reason to trust anybody.
    companyYears: company && (company.status === "" || company.status === "active") ? yearsSince(company.founded_on, now) : null,
    portfolio,
    sleak: tradesmanSummary(db, tradesman.id),
    reviewsUrl,
  };
}

/**
 * The one letter of a name a customer is shown before the job is theirs: its
 * first letter or digit, as a capital. A name that opens with a bracket or a
 * quotation mark is still known by the letter after it.
 */
export function initialOf(name: string): string {
  const first = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? "";
  const capital = first.toUpperCase();
  // A few letters become two when made capital (ß is one). It stays one letter, whatever the alphabet.
  return [...capital].length === 1 ? capital : first;
}

/**
 * A photo's address with a mark that changes when the photo does, so a browser never shows the old one.
 * `soft` asks for the blurred copy. It is part of the address so that the blurred copy and the clear
 * one are never mistaken for each other by a browser that has kept one of them.
 */
export const photoAddress = (prefix: string, tradesman: Pick<TradesmanRow, "photo_key" | "photo_updated_at">, soft = false): string | null =>
  tradesman.photo_key ? `${prefix}/photo?v=${tradesman.photo_updated_at ?? 0}${soft ? "&soft=1" : ""}` : null;

/** A tradesman's profile as they, or the admin for them, fill it in. */
export function profileView(db: Db, tradesman: TradesmanRow, viewer: By, now: number, env: Env = process.env): TradeProfileView {
  const prefix = `/api/t/${tradesman.url_key}/profile`;
  const photoUrl = photoAddress(prefix, tradesman);
  return {
    viewer,
    checks: checksFor(db, tradesman, now),
    insurance: insuranceView(tradesman, viewer, now),
    photoUrl,
    photoChecked: tradesman.photo_key !== null && tradesman.photo_checked_at !== null,
    idVerified: tradesman.id_verified_at !== null,
    idVerifiedAt: tradesman.id_verified_at,
    idCheck: idCheckView(db, tradesman),
    bio: bioView(db, tradesman, env),
    links: linksFor(db, tradesman.id).map((row) => linkDTO(row, now)),
    canSearch: { google: canSearch("google", env), facebook: canSearch("facebook", env), yell: canSearch("yell", env), company: canSearch("company", env) },
    // What a customer sees while they are still choosing: the blurred copy and the first letter.
    shown: trustOf(db, tradesman, photoAddress(prefix, tradesman, true), now, true, portfolioItems(db, tradesman.id, prefix).filter((p) => p.state === "yes").map((p) => p.url), `${prefix}/reviews`),
    portfolio: portfolioItems(db, tradesman.id, prefix),
  };
}

/**
 * The photo a customer may load for one of the prices on their job, or null.
 * They may only when the admin has passed the photo, and the price is one
 * they are being shown to choose from (the job is open and its prices are on
 * show), or it is the one that was accepted. While they are choosing it is
 * the blurred copy they get (`soft`); the clear photo is for the tradesman
 * whose price they have accepted, and nobody else's.
 */
export function photoForPrice(db: Db, jobId: string, quoteId: string): { key: string; soft: boolean } | null {
  const row = db
    .prepare(
      `SELECT t.photo_key AS key, t.photo_checked_at AS checked, q.status AS quote_status, j.status AS job_status, j.show_prices AS shown, j.awarded_quote_id AS winner
       FROM quotes q JOIN jobs j ON j.id = q.job_id JOIN tradesmen t ON t.id = q.tradesman_id
       WHERE q.id = ? AND q.job_id = ?`,
    )
    .get(quoteId, jobId) as { key: string | null; checked: number | null; quote_status: string; job_status: string; shown: number; winner: string | null } | undefined;
  if (!row || !row.key || row.checked === null) return null;
  const onOffer = row.shown === 1 && row.job_status === "open" && row.quote_status === "submitted";
  const theirs = row.winner === quoteId && row.quote_status === "accepted" && ["awarded", "in_progress", "completed"].includes(row.job_status);
  return theirs ? { key: row.key, soft: false } : onOffer ? { key: row.key, soft: true } : null;
}

/**
 * For a tradesman who signed themselves up: which of `SETUP_ITEMS` they have
 * added, and whether that's enough to see jobs. Null for anyone the admin
 * added, who never has to. ID counts once both pictures are in, or the tick is given.
 */
export function setupOf(db: Db, t: Pick<TradesmanRow, "id" | "self_joined_at" | "photo_key" | "pl_doc_key" | "id_verified_at">): { have: SetupItem[]; needed: number; done: boolean } | null {
  if (t.self_joined_at === null) return null;
  const have: SetupItem[] = [];
  const idIn = t.id_verified_at !== null || Boolean(db.prepare("SELECT 1 FROM id_checks WHERE tradesman_id = ? AND ready_at IS NOT NULL").get(t.id));
  if (idIn) have.push("id");
  if (t.photo_key) have.push("photo");
  if (t.pl_doc_key) have.push("insurance");
  const kinds = new Set((db.prepare("SELECT kind FROM trade_links WHERE tradesman_id = ? AND (external_id != '' OR url != '' OR name != '')").all(t.id) as { kind: string }[]).map((r) => r.kind));
  for (const kind of ["google", "facebook", "yell"] as const) if (kinds.has(kind)) have.push(kind);
  return { have, needed: SETUP_NEEDED, done: have.length >= SETUP_NEEDED };
}

/** Whether a tradesman is still to add enough to their profile before seeing jobs. */
export function waitingForSetup(db: Db, tradesmanId: string): boolean {
  const t = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(tradesmanId) as TradesmanRow | undefined;
  const setup = t ? setupOf(db, t) : null;
  return setup !== null && !setup.done;
}
