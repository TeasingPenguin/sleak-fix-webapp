import { checkNewWork } from "./conduct";
import type { CustomerJobInput, LinkInput } from "@/lib/schemas";
import { PHOTOS_NEEDED } from "@/lib/scope";
import type { CustomerLinkDTO, LinkStatus } from "@/lib/types";
import { recordPosted, type Signer } from "./agreements";
import type { Db, JobRow, LinkRow } from "./db";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId, newLinkToken } from "./ids";
import { attachMedia, createJob, getJob } from "./jobs";

const HOUR = 3_600_000;

/**
 * A customer's job needs a photo or video. Give it how many were really put on
 * the job, not how many were asked for: an id that isn't theirs adds nothing.
 */
function requirePictures(attached: number): void {
  if (attached === 0) throw badRequest(PHOTOS_NEEDED, { mediaIds: PHOTOS_NEEDED });
}

/**
 * Where a customer link stands right now.
 *
 * Revoked beats everything. A link that has been used to post a job stays
 * "used" for good, and from then on works as that customer's tracking page;
 * the expiry date only ever governs whether a new job can still be posted.
 */
export function linkStatus(row: Pick<LinkRow, "revoked_at" | "job_id" | "used_at" | "expires_at">, now: number): LinkStatus {
  if (row.revoked_at) return "revoked";
  if (row.job_id || row.used_at) return "used";
  if (row.expires_at <= now) return "expired";
  return "active";
}

export function getLink(db: Db, id: string): LinkRow | undefined {
  return db.prepare("SELECT * FROM customer_links WHERE id = ?").get(id) as LinkRow | undefined;
}

export function getLinkByToken(db: Db, token: string): LinkRow | undefined {
  if (!/^[A-Za-z0-9]{16,64}$/.test(token)) return undefined;
  return db.prepare("SELECT * FROM customer_links WHERE token = ?").get(token) as LinkRow | undefined;
}

export function createLink(db: Db, input: LinkInput, now: number, options: { isDemo?: boolean; createdAt?: number } = {}): LinkRow {
  const id = newId();
  const createdAt = options.createdAt ?? now;
  db.prepare(
    `INSERT INTO customer_links (id, token, customer_name, customer_phone, customer_email, note, expires_at, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    newLinkToken(),
    input.customerName,
    input.customerPhone,
    input.customerEmail,
    input.note,
    createdAt + input.expiresInHours * HOUR,
    options.isDemo ? 1 : 0,
    createdAt,
  );
  logEvent(
    db,
    { type: "link.created", actor: "admin", linkId: id, summary: input.customerName ? `Job link created for ${input.customerName}` : "Job link created" },
    createdAt,
  );
  return getLink(db, id) as LinkRow;
}

/**
 * Gives the customer of a job the admin entered by hand a link to follow it.
 * The link starts life already "used", so it can only show that job.
 */
export function createTrackingLink(db: Db, job: JobRow, now: number): LinkRow {
  if (job.link_id) {
    const existing = getLink(db, job.link_id);
    if (existing) return existing;
  }
  const id = newId();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO customer_links (id, token, customer_name, customer_phone, customer_email, note, expires_at, job_id, used_at, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, 'Tracking link', ?, ?, ?, ?, ?)`,
    ).run(id, newLinkToken(), job.customer_name, job.customer_phone, job.customer_email, now, job.id, now, job.is_demo, now);
    db.prepare("UPDATE jobs SET link_id = ? WHERE id = ?").run(id, job.id);
  })();
  return getLink(db, id) as LinkRow;
}

export function patchLink(db: Db, id: string, action: "revoke" | "restore" | "extend", now: number, hours = 168): LinkRow {
  const link = getLink(db, id);
  if (!link) throw notFound("That link no longer exists.");
  if (action === "revoke") {
    db.prepare("UPDATE customer_links SET revoked_at = ? WHERE id = ?").run(now, id);
    // Revoking it is saying whoever holds it shouldn't. An account they were part-way through making from it goes too.
    db.prepare("DELETE FROM signups WHERE link_id = ?").run(id);
  } else if (action === "restore") {
    db.prepare("UPDATE customer_links SET revoked_at = NULL WHERE id = ?").run(id);
  } else {
    if (link.job_id) throw conflict("This link has already been used, so there's nothing to extend.");
    db.prepare("UPDATE customer_links SET expires_at = ? WHERE id = ?").run(now + hours * HOUR, id);
  }
  return getLink(db, id) as LinkRow;
}

export function deleteLink(db: Db, id: string): void {
  const result = db.prepare("DELETE FROM customer_links WHERE id = ?").run(id);
  if (result.changes === 0) throw notFound("That link no longer exists.");
}

/** Counts a visit, at most once a minute so a refresh doesn't inflate it. */
export function recordOpen(db: Db, link: LinkRow, now: number): void {
  if (link.last_opened_at && now - link.last_opened_at < 60_000) return;
  db.prepare(
    "UPDATE customer_links SET open_count = open_count + 1, first_opened_at = COALESCE(first_opened_at, ?), last_opened_at = ? WHERE id = ?",
  ).run(now, now, link.id);
  if (!link.first_opened_at) {
    logEvent(
      db,
      { type: "link.opened", actor: "customer", linkId: link.id, summary: link.customer_name ? `${link.customer_name} opened their job link` : "A customer opened their job link" },
      now,
    );
  }
}

/** The error a customer gets when their link can't be used to post a job. */
export function linkUnusable(status: Exclude<LinkStatus, "active">): AppError {
  const message: Record<Exclude<LinkStatus, "active">, string> = {
    used: "A job has already been sent with this link.",
    expired: "This link has expired. Ask us for a new one.",
    revoked: "This link is no longer active. Ask us for a new one.",
  };
  return new AppError(status === "used" ? 409 : 410, `link_${status}`, message[status]);
}

/**
 * Posts a job through a customer link. Everything happens in one transaction,
 * and the link is re-read inside it, so two taps on "Submit" (or two tabs)
 * can't create two jobs from one link. If the customer is signed in to an
 * account, the job goes onto it. `signer` is whoever is sending it: with one,
 * the box they tick to send a job has to be ticked, and is written down.
 */
export function submitJobViaLink(db: Db, linkId: string, input: CustomerJobInput, now: number, secret: string, customerAccountId: string | null = null, signer?: Signer): JobRow {
  if (customerAccountId) checkNewWork(db, "customer:" + customerAccountId, now);
  return db.transaction((): JobRow => {
    const link = getLink(db, linkId);
    if (!link) throw notFound("This link isn't valid.");
    const status = linkStatus(link, now);
    if (status !== "active") throw linkUnusable(status);

    const job = createJob(
      db,
      {
        title: input.title,
        description: input.description,
        category: input.category,
        timeframe: input.timeframe,
        budgetMin: input.budgetMin,
        budgetMax: input.budgetMax,
        propertyType: input.propertyType,
        customerType: input.customerType,
        accessNotes: input.accessNotes,
        scopeIn: input.scopeIn,
        scopeOut: input.scopeOut,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail: input.customerEmail,
        preferredContact: input.preferredContact,
        addressLine: input.addressLine,
        postcode: input.postcode,
        town: input.town,
        areaLabel: input.areaLabel,
        lat: input.lat,
        lng: input.lng,
      },
      { now, secret, source: "customer", linkId: link.id, customerAccountId, isDemo: link.is_demo === 1 },
    );
    const attached = attachMedia(db, job.id, input.mediaIds, { linkId: link.id });
    // No signer means it's the admin filling the form in for them, who can add photos later.
    if (signer) {
      recordPosted(db, job, input.agree, signer, now);
      requirePictures(attached);
    }
    db.prepare("UPDATE customer_links SET job_id = ?, used_at = ? WHERE id = ?").run(job.id, now, link.id);
    logEvent(
      db,
      { type: "job.submitted", actor: "customer", jobId: job.id, linkId: link.id, summary: `${input.customerName} posted ${job.ref} ${job.title}` },
      now,
    );
    return job;
  })();
}

export function listLinks(db: Db, now: number): CustomerLinkDTO[] {
  const rows = db.prepare("SELECT * FROM customer_links ORDER BY created_at DESC").all() as LinkRow[];
  return rows.map((row) => toLinkDTO(db, row, now));
}

export function toLinkDTO(db: Db, row: LinkRow, now: number): CustomerLinkDTO {
  const job = row.job_id ? getJob(db, row.job_id) : undefined;
  return {
    id: row.id,
    token: row.token,
    status: linkStatus(row, now),
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email,
    note: row.note,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    usedAt: row.used_at,
    createdAt: row.created_at,
    openCount: row.open_count,
    lastOpenedAt: row.last_opened_at,
    job: job ? { id: job.id, ref: job.ref, title: job.title } : null,
    isDemo: row.is_demo === 1,
  };
}

/**
 * A signed-in customer posting a job from their account, with no link
 * involved. It lands on the map exactly as one sent through a link does.
 */
export function submitJobViaAccount(db: Db, account: { id: string; is_demo: number }, input: CustomerJobInput, now: number, secret: string, signer?: Signer): JobRow {
  checkNewWork(db, "customer:" + account.id, now);
  return db.transaction((): JobRow => {
    const job = createJob(
      db,
      {
        title: input.title,
        description: input.description,
        category: input.category,
        timeframe: input.timeframe,
        budgetMin: input.budgetMin,
        budgetMax: input.budgetMax,
        propertyType: input.propertyType,
        customerType: input.customerType,
        accessNotes: input.accessNotes,
        scopeIn: input.scopeIn,
        scopeOut: input.scopeOut,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail: input.customerEmail,
        preferredContact: input.preferredContact,
        addressLine: input.addressLine,
        postcode: input.postcode,
        town: input.town,
        areaLabel: input.areaLabel,
        lat: input.lat,
        lng: input.lng,
      },
      { now, secret, source: "customer", customerAccountId: account.id, isDemo: account.is_demo === 1 },
    );
    const attached = attachMedia(db, job.id, input.mediaIds, { accountId: account.id });
    if (signer) {
      recordPosted(db, job, input.agree, signer, now);
      requirePictures(attached);
    }
    logEvent(db, { type: "job.submitted", actor: "customer", jobId: job.id, summary: `${input.customerName} posted ${job.ref} ${job.title} from their account` }, now);
    return job;
  })();
}
