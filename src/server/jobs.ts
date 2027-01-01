import type { JobStatus } from "@/lib/categories";
import { normalisePostcode, outcodeOf } from "@/lib/format";
import { LIMITS } from "@/lib/schemas";
import { scopeProblem } from "@/lib/scope";
import { restoredStatus } from "@/lib/stages";
import type { Db, JobRow, MediaRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent, type Actor } from "./events";
import { approximate, round6 } from "./geo";
import { newId } from "./ids";
import { workPhotoFiles } from "./workphotos";

export type JobData = {
  title: string;
  description: string;
  category: string;
  timeframe: string;
  budgetMin: number | null;
  budgetMax: number | null;
  propertyType: string | null;
  customerType: string | null;
  accessNotes: string;
  /** What the customer wants done, and what they want left out. */
  scopeIn?: string;
  scopeOut?: string;
  adminNotes?: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  preferredContact: string | null;
  addressLine: string;
  postcode: string;
  town: string;
  areaLabel: string;
  lat: number;
  lng: number;
  status?: JobStatus;
  /** What the customer is being charged, in pence. The admin's own figure. */
  customerPricePence?: number | null;
  /** Whether the customer is shown the prices and may accept one themselves. On unless said otherwise. */
  showPrices?: boolean;
};

export function getJob(db: Db, id: string): JobRow | undefined {
  return db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
}

export function requireJob(db: Db, id: string): JobRow {
  const job = getJob(db, id);
  if (!job) throw notFound("That job no longer exists.");
  return job;
}

/** Job references count up from SF-1001 and are never reused. */
function nextRef(db: Db): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'job_seq'").get() as { value: string } | undefined;
  const next = (row ? Number(row.value) : 1000) + 1;
  db.prepare("INSERT INTO meta (key, value) VALUES ('job_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(next));
  return `SF-${next}`;
}

/** One of the customer's two lists, refused if it holds a way to get in touch: every tradesman pricing the job reads it. */
function checkedScope(text: string, field: "scopeIn" | "scopeOut"): string {
  const clean = text.trim();
  const problem = scopeProblem(clean, "customer");
  if (problem) throw badRequest(`${problem} from what you want included and left out.`, { [field]: problem });
  return clean;
}

function cleanPostcode(postcode: string): string {
  return normalisePostcode(postcode) ?? postcode.trim().toUpperCase();
}

/**
 * Creates a job. The pin tradesmen see is worked out here, once, from the real
 * location plus the server secret, and stored alongside it.
 */
export function createJob(
  db: Db,
  data: JobData,
  options: { now: number; secret: string; source: "admin" | "customer"; linkId?: string | null; customerAccountId?: string | null; isDemo?: boolean; createdAt?: number },
): JobRow {
  const id = newId();
  const { now, secret } = options;
  const createdAt = options.createdAt ?? now;
  const postcode = cleanPostcode(data.postcode);
  const lat = round6(data.lat);
  const lng = round6(data.lng);
  const approx = approximate(lat, lng, `${secret}:${id}`);

  db.prepare(
    `INSERT INTO jobs (id, ref, title, description, category, timeframe, budget_min, budget_max, property_type, customer_type,
       access_notes, admin_notes, customer_name, customer_phone, customer_email, preferred_contact, address_line, postcode,
       outcode, town, area_label, lat, lng, approx_lat, approx_lng, status, source, link_id, is_demo, created_at, updated_at,
       customer_price_pence, customer_account_id, status_changed_at, show_prices, scope_in, scope_out)
     VALUES (@id, @ref, @title, @description, @category, @timeframe, @budget_min, @budget_max, @property_type, @customer_type,
       @access_notes, @admin_notes, @customer_name, @customer_phone, @customer_email, @preferred_contact, @address_line, @postcode,
       @outcode, @town, @area_label, @lat, @lng, @approx_lat, @approx_lng, @status, @source, @link_id, @is_demo, @created_at, @updated_at,
       @customer_price_pence, @customer_account_id, @created_at, @show_prices, @scope_in, @scope_out)`,
  ).run({
    id,
    ref: nextRef(db),
    title: data.title,
    description: data.description,
    category: data.category,
    timeframe: data.timeframe,
    budget_min: data.budgetMin,
    budget_max: data.budgetMax,
    property_type: data.propertyType,
    customer_type: data.customerType,
    access_notes: data.accessNotes,
    admin_notes: data.adminNotes ?? "",
    customer_name: data.customerName,
    customer_phone: data.customerPhone,
    customer_email: data.customerEmail,
    preferred_contact: data.preferredContact,
    address_line: data.addressLine,
    postcode,
    outcode: outcodeOf(postcode),
    town: data.town,
    area_label: data.areaLabel || data.town,
    lat,
    lng,
    approx_lat: approx.lat,
    approx_lng: approx.lng,
    status: data.status ?? "open",
    source: options.source,
    link_id: options.linkId ?? null,
    is_demo: options.isDemo ? 1 : 0,
    created_at: createdAt,
    updated_at: createdAt,
    customer_price_pence: data.customerPricePence ?? null,
    customer_account_id: options.customerAccountId ?? null,
    show_prices: data.showPrices === false ? 0 : 1,
    scope_in: checkedScope(data.scopeIn ?? "", "scopeIn"),
    scope_out: checkedScope(data.scopeOut ?? "", "scopeOut"),
  });
  return requireJob(db, id);
}

export type JobPatch = Partial<Omit<JobData, "status">>;

const COLUMN: Record<keyof JobPatch, string> = {
  title: "title",
  description: "description",
  category: "category",
  timeframe: "timeframe",
  budgetMin: "budget_min",
  budgetMax: "budget_max",
  propertyType: "property_type",
  customerType: "customer_type",
  accessNotes: "access_notes",
  scopeIn: "scope_in",
  scopeOut: "scope_out",
  adminNotes: "admin_notes",
  customerName: "customer_name",
  customerPhone: "customer_phone",
  customerEmail: "customer_email",
  preferredContact: "preferred_contact",
  addressLine: "address_line",
  postcode: "postcode",
  town: "town",
  areaLabel: "area_label",
  lat: "lat",
  lng: "lng",
  customerPricePence: "customer_price_pence",
  showPrices: "show_prices",
};

/** Changes the details of a job. Status has its own function because it has rules. */
export function updateJob(db: Db, id: string, patch: JobPatch, now: number, secret: string): JobRow {
  const job = requireJob(db, id);
  const scopeIn = checkedScope(patch.scopeIn ?? job.scope_in, "scopeIn");
  const scopeOut = checkedScope(patch.scopeOut ?? job.scope_out, "scopeOut");
  const scopeChanged = scopeIn !== job.scope_in || scopeOut !== job.scope_out;
  // Once a price is accepted, the lists are part of what was agreed.
  if (scopeChanged && job.awarded_quote_id) throw conflict("What's included was agreed with the price, so it can't be changed now. Agree any extra work in writing.", "scope_agreed");
  const sets: string[] = scopeChanged ? ["scope_version = scope_version + 1"] : [];
  const values: Record<string, unknown> = { id, updated_at: now };

  for (const key of Object.keys(COLUMN) as (keyof JobPatch)[]) {
    const value = patch[key];
    if (value === undefined) continue;
    sets.push(`${COLUMN[key]} = @${COLUMN[key]}`);
    values[COLUMN[key]] =
      key === "postcode" ? cleanPostcode(value as string) : key === "lat" || key === "lng" ? round6(value as number) : key === "showPrices" ? (value ? 1 : 0) : key === "scopeIn" ? scopeIn : key === "scopeOut" ? scopeOut : value;
  }

  const budgetMin = patch.budgetMin === undefined ? job.budget_min : patch.budgetMin;
  const budgetMax = patch.budgetMax === undefined ? job.budget_max : patch.budgetMax;
  if (budgetMin != null && budgetMax != null && budgetMin > budgetMax) {
    throw badRequest("The top of the budget is lower than the bottom.", { budgetMax: "The top of the budget is lower than the bottom" });
  }

  if (patch.postcode !== undefined) {
    sets.push("outcode = @outcode");
    values.outcode = outcodeOf(cleanPostcode(patch.postcode));
  }
  if (patch.lat !== undefined || patch.lng !== undefined) {
    const lat = round6(patch.lat ?? job.lat);
    const lng = round6(patch.lng ?? job.lng);
    // Only re-derive the public pin when the job has actually moved.
    if (lat !== job.lat || lng !== job.lng) {
      const approx = approximate(lat, lng, `${secret}:${id}`);
      sets.push("approx_lat = @approx_lat", "approx_lng = @approx_lng");
      values.approx_lat = approx.lat;
      values.approx_lng = approx.lng;
    }
  }

  if (sets.length > 0) {
    db.prepare(`UPDATE jobs SET ${sets.join(", ")}, updated_at = @updated_at WHERE id = @id`).run(values);
  }
  return requireJob(db, id);
}

/**
 * A customer changing their own lists, while nothing has been accepted. Every
 * price given so far was for the old ones, so none can be accepted until its
 * tradesman has looked and sent it again. `seen` is the version on screen.
 */
export function changeScope(db: Db, id: string, scope: { scopeIn: string; scopeOut: string; seen: number }, now: number, secret: string): JobRow {
  return db.transaction((): JobRow => {
    const job = requireJob(db, id);
    if (job.status !== "open") throw conflict("This can only be changed while the job is open for prices.", "job_closed");
    if (job.scope_version !== scope.seen) throw conflict("This has changed since you opened it. Have another look.", "changed");
    const after = updateJob(db, id, { scopeIn: scope.scopeIn, scopeOut: scope.scopeOut }, now, secret);
    if (after.scope_version !== job.scope_version) logEvent(db, { type: "job.scope", actor: "customer", jobId: id, summary: `The customer changed what's included in ${job.ref}. Prices already sent need checking` }, now);
    return after;
  })();
}

/**
 * What a job forgets when nobody has it any more, as the `SET` part of an
 * update: who had it, who said yes to the price and when, and what was being
 * charged if that figure came from the agreement. A charge the admin typed in
 * before anything was agreed is theirs, so it is left alone. (SQLite works out
 * every right-hand side from the row as it was, so the order here is safe.)
 */
export const FORGET_WINNER =
  "team_job = 0, awarded_quote_id = NULL, accepted_by = NULL, customer_price_pence = CASE WHEN accepted_at IS NULL THEN customer_price_pence ELSE NULL END, accepted_at = NULL, " +
  // And what hung on that agreement: whether work may start early, and anything being asked for. What has been paid is a fact, and stays.
  "early_start = NULL, legacy_terms = 0, payment_asked_at = NULL, payment_due_on = NULL, late_fee_pence = 0, late_fee_note = '', " +
  // The day agreed and the work sent in were between the customer and that tradesman.
  "start_on = NULL, start_time = NULL, start_by = NULL, start_agreed_at = NULL, work_submitted_at = NULL";

/** What a job stops asking its customer for when the work turns out not to be finished after all. */
const STOP_ASKING = "payment_asked_at = NULL, payment_due_on = NULL, late_fee_pence = 0, late_fee_note = ''";

/**
 * Moves a job between statuses and keeps its prices in step.
 *
 * Awarding is done by accepting a price (`awardQuote`), not from here. Sending
 * an awarded job back to open or paused hands every price back as live, so the
 * admin can choose again. Archiving remembers where the job was, so restoring
 * it puts it back there.
 *
 * This looks after the job and its prices only. Invoices are kept in step by
 * `moveJob` in pipeline.ts, which is what the routes call.
 */
export function setJobStatus(db: Db, id: string, status: JobStatus, now: number, by: { actor?: Actor; summary?: string } = {}): JobRow {
  const job = requireJob(db, id);
  if (job.status === status) return job;
  // Both mean somebody has the job, so they are only reachable once a price has been accepted.
  if ((status === "awarded" || status === "in_progress") && !job.awarded_quote_id) throw badRequest("Accept a price to award this job.");

  db.transaction(() => {
    const reopening = (status === "open" || status === "paused") && job.awarded_quote_id;
    // Coming out of the archive forgets where it was archived from; going in remembers it.
    const archivedFrom = status === "archived" ? job.status : null;
    if (reopening) {
      db.prepare("UPDATE quotes SET status = 'submitted', updated_at = ? WHERE job_id = ? AND status IN ('accepted', 'declined')").run(now, id);
      db.prepare(`UPDATE jobs SET status = ?, ${FORGET_WINNER}, internal_at = NULL, archived_from = ?, status_changed_at = ?, updated_at = ? WHERE id = ?`).run(status, archivedFrom, now, now, id);
    } else {
      // Going back from finished to under way takes the bill off the customer's page. Archiving keeps it, for when the job comes back.
      const unfinished = job.status === "completed" && status !== "archived" ? `, ${STOP_ASKING}` : "";
      // No longer finished, it's no longer an internal job either; archiving keeps it, for when the job comes back.
      const notInternal = status !== "completed" && status !== "archived" ? ", internal_at = NULL" : "";
      db.prepare(`UPDATE jobs SET status = ?, archived_from = ?, status_changed_at = ?, updated_at = ?${unfinished}${notInternal} WHERE id = ?`).run(status, archivedFrom, now, now, id);
    }
    if (status === "completed" && job.team_job) {
      db.prepare("UPDATE jobs SET internal_at = COALESCE(internal_at, ?) WHERE id = ?").run(now, id);
    }
    const verb: Record<JobStatus, string> = {
      open: job.status === "paused" && !job.awarded_quote_id ? "put live" : "reopened",
      paused: "paused",
      awarded: job.status === "archived" ? "restored" : "moved back to awarded",
      in_progress: "marked as in progress",
      completed: "marked complete",
      archived: "archived",
    };
    logEvent(db, { type: `job.${status}`, actor: by.actor ?? "admin", jobId: id, summary: by.summary ?? `${job.ref} ${job.title} was ${verb[status]}` }, now);
  })();
  return requireJob(db, id);
}

/** Where a job goes when it comes back out of the archive. */
export function restoreTarget(job: JobRow): JobStatus {
  return restoredStatus({ hasWinner: Boolean(job.awarded_quote_id), archivedFrom: job.archived_from });
}

/** Removes a job and everything hanging off it. Returns the files to delete from disk. */
export function deleteJob(db: Db, id: string, now: number): string[] {
  if (db.prepare("SELECT 1 FROM refunds WHERE job_id=?").get(id)) throw conflict("This job has a refund record. Archive it to keep the payment history.");
  const job = requireJob(db, id);
  const media = db.prepare("SELECT file_key, thumb_key FROM media WHERE job_id = ?").all(id) as Pick<MediaRow, "file_key" | "thumb_key">[];
  // The tradesman's before and after photos go with the job too.
  const work = workPhotoFiles(db, id);
  db.transaction(() => {
    db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    logEvent(db, { type: "job.deleted", actor: "admin", summary: `${job.ref} ${job.title} was deleted` }, now);
  })();
  return [...media.flatMap((m) => [m.file_key, m.thumb_key]).filter((k): k is string => Boolean(k)), ...work];
}

export function listJobs(db: Db): JobRow[] {
  return db.prepare("SELECT * FROM jobs ORDER BY created_at DESC, ref DESC").all() as JobRow[];
}

/* ---------------------------------- media ---------------------------------- */

export function getMedia(db: Db, id: string): MediaRow | undefined {
  return db.prepare("SELECT * FROM media WHERE id = ?").get(id) as MediaRow | undefined;
}

export function mediaByJob(db: Db, jobIds: string[]): Map<string, MediaRow[]> {
  const out = new Map<string, MediaRow[]>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM media WHERE job_id IN (${marks}) ORDER BY sort, created_at, id`).all(...jobIds) as MediaRow[];
  for (const row of rows) {
    const list = out.get(row.job_id as string);
    if (list) list.push(row);
    else out.set(row.job_id as string, [row]);
  }
  return out;
}

/**
 * Who an upload belongs to before it's attached to a job: a customer link, a
 * signed-in customer, or an admin draft identified by a key the browser made up.
 */
export type MediaOwner = { linkId: string } | { accountId: string } | { draftKey: string };

export function pendingMedia(db: Db, owner: MediaOwner): MediaRow[] {
  if ("linkId" in owner) return db.prepare("SELECT * FROM media WHERE job_id IS NULL AND link_id = ? ORDER BY created_at, id").all(owner.linkId) as MediaRow[];
  if ("accountId" in owner) return db.prepare("SELECT * FROM media WHERE job_id IS NULL AND account_id = ? ORDER BY created_at, id").all(owner.accountId) as MediaRow[];
  return db.prepare("SELECT * FROM media WHERE job_id IS NULL AND draft_key = ? ORDER BY created_at, id").all(owner.draftKey) as MediaRow[];
}

/** Stops one link or draft from being used to fill the disk. */
export function assertRoomFor(db: Db, kind: "image" | "video", existing: MediaRow[]): void {
  const count = existing.filter((m) => m.kind === kind).length;
  const max = kind === "image" ? LIMITS.maxImages : LIMITS.maxVideos;
  if (count >= max) {
    throw conflict(kind === "image" ? `You can add up to ${max} photos.` : `You can add up to ${max} videos.`, "media_limit");
  }
}

export function insertMedia(
  db: Db,
  media: {
    kind: "image" | "video";
    mime: string;
    fileKey: string;
    bytes: number;
    width: number | null;
    height: number | null;
    duration: number | null;
    originalName: string;
    owner: MediaOwner | { jobId: string; sort: number };
    /** Set when the file has already had its location notes blanked (see scrub.ts). */
    scrubbed?: boolean;
  },
  now: number,
): MediaRow {
  const id = newId();
  const owner = media.owner;
  db.prepare(
    `INSERT INTO media (id, job_id, link_id, account_id, draft_key, kind, mime, file_key, bytes, width, height, duration, original_name, sort, created_at, scrubbed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    "jobId" in owner ? owner.jobId : null,
    "linkId" in owner ? owner.linkId : null,
    "accountId" in owner ? owner.accountId : null,
    "draftKey" in owner ? owner.draftKey : null,
    media.kind,
    media.mime,
    media.fileKey,
    media.bytes,
    media.width,
    media.height,
    media.duration,
    media.originalName.slice(0, 200),
    "jobId" in owner ? owner.sort : 0,
    now,
    media.scrubbed ? now : null,
  );
  return getMedia(db, id) as MediaRow;
}

export function setMediaThumb(db: Db, id: string, thumbKey: string, thumbMime: string): void {
  db.prepare("UPDATE media SET thumb_key = ?, thumb_mime = ? WHERE id = ?").run(thumbKey, thumbMime, id);
}

export function removeMedia(db: Db, id: string): string[] {
  const row = getMedia(db, id);
  if (!row) return [];
  db.prepare("DELETE FROM media WHERE id = ?").run(id);
  return [row.file_key, row.thumb_key].filter((k): k is string => Boolean(k));
}

/**
 * Attaches uploads to a job, in the order given (the first becomes the cover).
 * Only uploads that belong to `owner` and aren't already on a job are taken,
 * so an id from someone else's form is silently ignored.
 */
export function attachMedia(db: Db, jobId: string, mediaIds: string[], owner: MediaOwner, startSort = 0): number {
  const mine = new Set(pendingMedia(db, owner).map((m) => m.id));
  const update = db.prepare("UPDATE media SET job_id = ?, sort = ?, draft_key = NULL WHERE id = ? AND job_id IS NULL");
  let sort = startSort;
  for (const id of mediaIds) {
    if (!mine.has(id)) continue;
    update.run(jobId, sort++, id);
  }
  return sort - startSort;
}

/** Sets the order of a job's media. Ids not on the job are ignored; ones left out go last. */
export function reorderMedia(db: Db, jobId: string, orderedIds: string[]): void {
  const current = db.prepare("SELECT id FROM media WHERE job_id = ? ORDER BY sort, created_at, id").all(jobId) as { id: string }[];
  const known = new Set(current.map((m) => m.id));
  const order = [...orderedIds.filter((id) => known.has(id)), ...current.map((m) => m.id).filter((id) => !orderedIds.includes(id))];
  const update = db.prepare("UPDATE media SET sort = ? WHERE id = ? AND job_id = ?");
  db.transaction(() => order.forEach((id, index) => update.run(index, id, jobId)))();
}

/** Uploads that never made it onto a job (abandoned forms). Returns their files for deletion. */
export function sweepOrphanMedia(db: Db, now: number, olderThanMs = 7 * 86_400_000): string[] {
  const rows = db.prepare("SELECT id, file_key, thumb_key FROM media WHERE job_id IS NULL AND created_at < ?").all(now - olderThanMs) as Pick<
    MediaRow,
    "id" | "file_key" | "thumb_key"
  >[];
  if (rows.length === 0) return [];
  const del = db.prepare("DELETE FROM media WHERE id = ?");
  db.transaction(() => rows.forEach((r) => del.run(r.id)))();
  return rows.flatMap((r) => [r.file_key, r.thumb_key]).filter((k): k is string => Boolean(k));
}

export type { Actor };
