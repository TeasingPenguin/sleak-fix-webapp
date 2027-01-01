import { CATEGORY_IDS, isCategoryId, VAT_MODE_IDS, type CategoryId, type VatMode } from "@/lib/categories";
import { slugify } from "@/lib/format";
import { invoiceTotals, maskAccountNumber } from "@/lib/money";
import type { BankAdminView, BankDetails, BankView, IdStage, ProofCheck, TradeLinkDTO, TradeProfileDTO, TradesmanDTO } from "@/lib/types";
import { decryptPin, decryptText, encryptPin, encryptText, safeEqual } from "./crypto";
import type { AccountRow, Db, InvoiceRow, TradeLinkRow, TradesmanRow } from "./db";
import { conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { whereabouts } from "./geo";
import { idStages } from "./idchecks";
import { newId, newPin, newUrlSuffix } from "./ids";
import { checksFor, insuranceView, linkDTO } from "./proofs";

/** Wrong PINs allowed before the link locks. */
export const PIN_ATTEMPTS = 5;

/**
 * How long the link locks for, by how many times it has locked in a row.
 * Guessing gets slower each round: at five tries a day, working through all
 * 10,000 PINs would take years.
 */
const LOCK_MINUTES = [15, 60, 6 * 60, 24 * 60];

export function lockDurationMs(failedAttempts: number): number {
  const round = Math.max(1, Math.floor(failedAttempts / PIN_ATTEMPTS));
  return LOCK_MINUTES[Math.min(round, LOCK_MINUTES.length) - 1] * 60_000;
}

export function parseTrades(json: string): CategoryId[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter(isCategoryId) : [];
  } catch {
    return [];
  }
}

/** `label` is "Ward, Town" for showing; `town` is the town alone, for finding people by. */
export type TradesmanBase = { postcode: string; lat: number; lng: number; label: string; town: string } | null;

export type NewTradesman = {
  name: string;
  businessName: string;
  phone: string;
  email: string;
  trades: CategoryId[];
  notes: string;
  /** Readable part of the link. Falls back to the business or personal name. */
  slug: string;
  base: TradesmanBase;
  isDemo?: boolean;
};

export function getTradesman(db: Db, id: string): TradesmanRow | undefined {
  return db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(id) as TradesmanRow | undefined;
}

export function getTradesmanByKey(db: Db, urlKey: string): TradesmanRow | undefined {
  // Keys are lowercase by construction. Anything else can't match, so don't ask.
  if (!/^[a-z0-9-]{3,80}$/.test(urlKey)) return undefined;
  return db.prepare("SELECT * FROM tradesmen WHERE url_key = ?").get(urlKey) as TradesmanRow | undefined;
}

/** Adds a tradesman and gives them a link and a PIN. Returns the PIN so it can be passed on. */
export function createTradesman(db: Db, input: NewTradesman, now: number, secret: string): { row: TradesmanRow; pin: string } {
  const id = newId();
  const pin = newPin();
  const slug = slugify(input.slug) || slugify(input.businessName) || slugify(input.name) || "trade";

  let urlKey = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `${slug}-${newUrlSuffix()}`;
    if (!db.prepare("SELECT 1 FROM tradesmen WHERE url_key = ?").get(candidate)) {
      urlKey = candidate;
      break;
    }
  }
  if (!urlKey) throw conflict("Couldn't make a unique link. Try again.");

  db.prepare(
    `INSERT INTO tradesmen (id, url_key, name, business_name, phone, email, trades, base_postcode, base_lat, base_lng,
       base_label, base_town, notes, pin_enc, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    urlKey,
    input.name,
    input.businessName,
    input.phone,
    input.email,
    JSON.stringify(input.trades),
    input.base?.postcode ?? "",
    input.base?.lat ?? null,
    input.base?.lng ?? null,
    input.base?.label ?? "",
    input.base?.town ?? "",
    input.notes,
    encryptPin(pin, secret),
    input.isDemo ? 1 : 0,
    now,
    now,
  );
  logEvent(db, { type: "tradesman.created", actor: "admin", tradesmanId: id, summary: `${input.businessName || input.name} was added as a tradesman` }, now);
  return { row: getTradesman(db, id) as TradesmanRow, pin };
}

export type TradesmanPatch = Partial<{
  name: string;
  businessName: string;
  phone: string;
  email: string;
  trades: CategoryId[];
  notes: string;
  active: boolean;
  /** `null` goes back to the usual margin. */
  teamMember: boolean;
  /** Only an explicit list may bring existing, unfinished awards into the team. */
  teamJobIds: string[];
  marginPercent: number | null;
  /** `undefined` leaves the base alone; `null` clears it. */
  base: TradesmanBase;
}>;

/** Changes what a tradesman can do, and says who changed it. Saving the same trades again changes nothing. */
export function setTrades(db: Db, tradesman: Pick<TradesmanRow, "id">, picked: CategoryId[], by: "tradesman" | "admin", now: number): CategoryId[] {
  const row = getTradesman(db, tradesman.id);
  if (!row) throw notFound("That tradesman no longer exists.");
  const next = CATEGORY_IDS.filter((id) => picked.includes(id));
  const before = parseTrades(row.trades);
  if (next.length === before.length && next.every((id) => before.includes(id))) return before;
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET trades = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(next), now, row.id);
    const name = row.business_name || row.name;
    logEvent(db, { type: "tradesman.trades", actor: by, tradesmanId: row.id, summary: by === "admin" ? `You changed ${name}'s trades` : `${name} changed their trades` }, now);
  })();
  return next;
}

export function updateTradesman(db: Db, id: string, patch: TradesmanPatch, now: number): TradesmanRow {
  if (patch.teamJobIds?.length) {
    const { teamJobIds, ...profile } = patch;
    if (profile.teamMember !== true) throw conflict("Choose Internal team member first.");
    return db.transaction(() => {
      const member = updateTradesman(db, id, profile, now);
      const include = db.prepare(`UPDATE jobs SET team_job = 1, updated_at = ?
        WHERE id = ? AND status IN ('awarded','in_progress') AND internal_at IS NULL
        AND awarded_quote_id IN (SELECT id FROM quotes WHERE tradesman_id = ? AND status = 'accepted')
        AND NOT EXISTS (SELECT 1 FROM invoices WHERE job_id = jobs.id)
        AND NOT EXISTS (SELECT 1 FROM trade_payouts WHERE job_id = jobs.id AND status IN ('sending','scheduled','sent'))`);
      for (const jobId of new Set(teamJobIds)) {
        if (!include.run(now, jobId, id).changes) throw conflict("Check the selected jobs. Only unfinished work assigned to this person without an invoice or active payout can move.");
        logEvent(db, { type: "job.team", jobId, tradesmanId: id, actor: "admin", summary: "Moved into the internal team pipeline", }, now);
      }
      return member;
    })();
  }
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");

  const next = {
    name: patch.name ?? row.name,
    business_name: patch.businessName ?? row.business_name,
    phone: patch.phone ?? row.phone,
    email: patch.email ?? row.email,
    trades: patch.trades ? JSON.stringify(patch.trades) : row.trades,
    notes: patch.notes ?? row.notes,
    active: patch.active === undefined ? row.active : patch.active ? 1 : 0,
    base_postcode: patch.base === undefined ? row.base_postcode : (patch.base?.postcode ?? ""),
    base_lat: patch.base === undefined ? row.base_lat : (patch.base?.lat ?? null),
    base_lng: patch.base === undefined ? row.base_lng : (patch.base?.lng ?? null),
    base_label: patch.base === undefined ? row.base_label : (patch.base?.label ?? ""),
    base_town: patch.base === undefined ? row.base_town : (patch.base?.town ?? ""),
  };
  db.prepare(
    `UPDATE tradesmen SET name = ?, business_name = ?, phone = ?, email = ?, trades = ?, notes = ?, active = ?, team_member = ?,
       base_postcode = ?, base_lat = ?, base_lng = ?, base_label = ?, base_town = ?, updated_at = ? WHERE id = ?`,
  ).run(
    next.name,
    next.business_name,
    next.phone,
    next.email,
    next.trades,
    next.notes,
    next.active,
    Number(patch.teamMember ?? row.team_member),
    next.base_postcode,
    next.base_lat,
    next.base_lng,
    next.base_label,
    next.base_town,
    now,
    id,
  );
  if (patch.teamMember !== undefined && patch.teamMember !== Boolean(row.team_member)) {
    logEvent(db, { type: "settings.team", actor: "admin", tradesmanId: id, summary: `${row.business_name || row.name} will take new jobs as ${patch.teamMember ? "internal team" : "a subcontractor"}` }, now);
  }
  if (patch.marginPercent !== undefined && patch.marginPercent !== row.margin_percent) {
    db.prepare("UPDATE tradesmen SET margin_percent = ? WHERE id = ?").run(patch.marginPercent, id);
    logEvent(db, { type: "settings.margin", actor: "admin", tradesmanId: id, summary: patch.marginPercent === null ? `${row.business_name || row.name} went back to the usual margin` : `${row.business_name || row.name} given a margin of their own: ${patch.marginPercent}%` }, now);
  }
  // Switching someone off also signs them out everywhere, and ends any account they were part-way through making.
  if (patch.active === false && row.active === 1) {
    db.prepare("UPDATE tradesmen SET pin_version = pin_version + 1 WHERE id = ?").run(id);
    db.prepare("DELETE FROM signups WHERE tradesman_id = ?").run(id);
  }
  return getTradesman(db, id) as TradesmanRow;
}

/** Issues a new PIN, clears any lock and signs the tradesman out of every device. */
export function regeneratePin(db: Db, id: string, now: number, secret: string): { row: TradesmanRow; pin: string } {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  let pin = newPin();
  const current = decryptPin(row.pin_enc, secret);
  while (pin === current) pin = newPin();
  db.prepare(
    "UPDATE tradesmen SET pin_enc = ?, pin_version = pin_version + 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
  ).run(encryptPin(pin, secret), now, id);
  // A new PIN is issued because the old one may be in the wrong hands. Whoever held it could have
  // started making an account, so that goes too: only the new PIN can start one now.
  db.prepare("DELETE FROM signups WHERE tradesman_id = ?").run(id);
  logEvent(db, { type: "tradesman.pin_reset", actor: "admin", tradesmanId: id, summary: `New PIN issued for ${row.business_name || row.name}` }, now);
  return { row: getTradesman(db, id) as TradesmanRow, pin };
}

export function unlockTradesman(db: Db, id: string, now: number): TradesmanRow {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  db.prepare("UPDATE tradesmen SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?").run(now, id);
  return getTradesman(db, id) as TradesmanRow;
}

/**
 * Removes a tradesman and every price they sent. `afterDelete` runs in the same
 * transaction, so the caller can reopen any job that had been awarded to them.
 */
export function deleteTradesman(db: Db, id: string, afterDelete?: () => void): { files: string[]; idFiles: string[] } {
  return db.transaction(() => {
    // Their photo is a file on disk. It is handed back so the caller can remove it: it is a picture of a person, and it shouldn't outlast them here.
    const kept = db.prepare("SELECT photo_key, pl_doc_key FROM tradesmen WHERE id = ?").get(id) as { photo_key: string | null; pl_doc_key: string | null } | undefined;
    const photo = kept?.photo_key;
    // So is anything they sent to have their ID checked, which is kept somewhere else and matters a good deal more.
    const sent = db.prepare("SELECT document_key, face_key FROM id_checks WHERE tradesman_id = ?").get(id) as { document_key: string | null; face_key: string | null } | undefined;
    // Their portfolio goes with them.
    const portfolio = (db.prepare("SELECT file_key FROM portfolio_photos WHERE tradesman_id = ?").all(id) as { file_key: string }[]).map((r) => r.file_key);
    const result = db.prepare("DELETE FROM tradesmen WHERE id = ?").run(id);
    if (result.changes === 0) throw notFound("That tradesman no longer exists.");
    afterDelete?.();
    // Their insurance certificate goes too. Their before and after photos stay: those are the record of a job.
    return { files: [photo, kept?.pl_doc_key, ...portfolio].filter((k): k is string => Boolean(k)), idFiles: [sent?.document_key, sent?.face_key].filter((k): k is string => Boolean(k)) };
  })();
}

export type PinResult =
  | { ok: true }
  | { ok: false; reason: "wrong"; attemptsLeft: number }
  | { ok: false; reason: "locked"; lockedUntil: number }
  | { ok: false; reason: "inactive" };

/**
 * Checks a PIN and keeps count of wrong ones. Five wrong in a row locks the
 * link; each further run of five locks it for longer. A correct PIN, or the
 * admin issuing a new one, clears the count.
 */
export function verifyPin(db: Db, given: TradesmanRow, pin: string, now: number, secret: string): PinResult {
  // Read the count again here, where nothing is awaited before it is written back. The row the
  // caller holds was read before the request's body arrived, and a burst of guesses sent together
  // would all carry the same old count: every one of them checked, and only one of them counted.
  const row = (db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(given.id) as TradesmanRow | undefined) ?? given;
  if (!row.active) return { ok: false, reason: "inactive" };
  if (row.locked_until && row.locked_until > now) {
    return { ok: false, reason: "locked", lockedUntil: row.locked_until };
  }

  const actual = decryptPin(row.pin_enc, secret);
  if (actual !== null && safeEqual(pin, actual)) {
    db.prepare("UPDATE tradesmen SET failed_attempts = 0, locked_until = NULL, last_seen_at = ? WHERE id = ?").run(now, row.id);
    return { ok: true };
  }

  const failed = row.failed_attempts + 1;
  if (failed % PIN_ATTEMPTS === 0) {
    const lockedUntil = now + lockDurationMs(failed);
    db.prepare("UPDATE tradesmen SET failed_attempts = ?, locked_until = ? WHERE id = ?").run(failed, lockedUntil, row.id);
    logEvent(
      db,
      { type: "tradesman.locked", actor: "system", tradesmanId: row.id, summary: `${row.business_name || row.name}'s link locked after ${PIN_ATTEMPTS} wrong PINs` },
      now,
    );
    return { ok: false, reason: "locked", lockedUntil };
  }
  db.prepare("UPDATE tradesmen SET failed_attempts = ?, locked_until = NULL WHERE id = ?").run(failed, row.id);
  return { ok: false, reason: "wrong", attemptsLeft: PIN_ATTEMPTS - (failed % PIN_ATTEMPTS) };
}

export function attemptsLeft(row: TradesmanRow): number {
  return PIN_ATTEMPTS - (row.failed_attempts % PIN_ATTEMPTS);
}

export function touchTradesman(db: Db, id: string, now: number): void {
  db.prepare("UPDATE tradesmen SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)").run(now, id, now - 60_000);
}

/* ------------------------------ saved details and bank ------------------------------ */

export type ProfilePatch = Partial<{
  name: string;
  businessName: string;
  phone: string;
  email: string;
  address: string;
  vatNumber: string;
  utr: string;
  /** `undefined` leaves the base alone; `null` clears it. */
  base: TradesmanBase;
}>;

/**
 * The details a tradesman keeps on file so they don't have to be asked for
 * again each time they are paid. They can change these themselves from their
 * account, and the admin can change them for them.
 */
export function updateProfile(db: Db, id: string, patch: ProfilePatch, by: "tradesman" | "admin", now: number): TradesmanRow {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  return db.transaction((): TradesmanRow => {
    updateTradesman(db, id, { name: patch.name, businessName: patch.businessName, phone: patch.phone, email: patch.email, base: patch.base }, now);
    db.prepare("UPDATE tradesmen SET address = ?, vat_number = ?, utr = ?, updated_at = ? WHERE id = ?").run(
      patch.address ?? row.address,
      patch.vatNumber ?? row.vat_number,
      patch.utr ?? row.utr,
      now,
      id,
    );
    if (by === "tradesman") {
      logEvent(db, { type: "tradesman.details", actor: "tradesman", tradesmanId: id, summary: `${patch.businessName || row.business_name || patch.name || row.name} updated their details` }, now);
    }
    return getTradesman(db, id) as TradesmanRow;
  })();
}

export function profileDTO(row: TradesmanRow): TradeProfileDTO {
  return {
    name: row.name,
    businessName: row.business_name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    vatNumber: row.vat_number,
    utr: row.utr,
    basePostcode: row.base_postcode,
    baseLabel: row.base_label,
  };
}

/**
 * Bank details are stored encrypted, under a key of their own, because the
 * admin has to be able to read them back to make a payment.
 */
export function readBank(row: Pick<TradesmanRow, "bank_enc">, secret: string): BankDetails | null {
  if (!row.bank_enc) return null;
  const text = decryptText(row.bank_enc, secret, "bank");
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<BankDetails>;
    if (typeof value.accountName !== "string" || typeof value.sortCode !== "string" || typeof value.accountNumber !== "string") return null;
    return { accountName: value.accountName, sortCode: value.sortCode, accountNumber: value.accountNumber };
  } catch {
    return null;
  }
}

/**
 * Saves bank details. Changing where money is sent is exactly what a fraudster
 * would do with a stolen login, so details a tradesman enters or changes
 * themselves start out "not checked", and stay that way until the admin has
 * confirmed them with the tradesman and says so. Details the admin types in
 * are taken as checked.
 */
export function setBank(db: Db, id: string, details: BankDetails, by: "tradesman" | "admin", now: number, secret: string): TradesmanRow {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  const before = readBank(row, secret);
  const same = before !== null && before.accountName === details.accountName && before.sortCode === details.sortCode && before.accountNumber === details.accountNumber;
  if (same && by === "tradesman") return row;
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET bank_enc = ?, bank_updated_at = ?, bank_updated_by = ?, bank_checked_at = ?, updated_at = ? WHERE id = ?").run(
      encryptText(JSON.stringify(details), secret, "bank"),
      same ? row.bank_updated_at : now,
      same ? row.bank_updated_by : by,
      by === "admin" ? now : null,
      now,
      id,
    );
    const who = row.business_name || row.name;
    logEvent(
      db,
      {
        type: "tradesman.bank",
        actor: by,
        tradesmanId: id,
        summary:
          by === "admin"
            ? `You saved bank details for ${who}`
            : before
              ? `${who} changed their bank details. Check with them before you next pay`
              : `${who} added their bank details`,
      },
      now,
    );
  })();
  return getTradesman(db, id) as TradesmanRow;
}

export function clearBank(db: Db, id: string, by: "tradesman" | "admin", now: number): TradesmanRow {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  if (!row.bank_enc) return row;
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET bank_enc = NULL, bank_updated_at = ?, bank_updated_by = ?, bank_checked_at = NULL, updated_at = ? WHERE id = ?").run(now, by, now, id);
    logEvent(db, { type: "tradesman.bank", actor: by, tradesmanId: id, summary: `${by === "admin" ? "You removed the bank details for" : "Bank details removed by"} ${row.business_name || row.name}` }, now);
  })();
  return getTradesman(db, id) as TradesmanRow;
}

/** The admin confirming they have checked the details with the tradesman. */
export function markBankChecked(db: Db, id: string, now: number): TradesmanRow {
  const row = getTradesman(db, id);
  if (!row) throw notFound("That tradesman no longer exists.");
  if (!row.bank_enc) throw conflict("There are no bank details to check yet.");
  db.prepare("UPDATE tradesmen SET bank_checked_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
  return getTradesman(db, id) as TradesmanRow;
}

const updatedBy = (row: TradesmanRow): "tradesman" | "admin" => (row.bank_updated_by === "admin" ? "admin" : "tradesman");

/** What the tradesman is shown of their own details: enough to recognise the account, not enough to copy it. */
export function bankView(row: TradesmanRow, secret: string): BankView | null {
  const bank = readBank(row, secret);
  if (!bank) return null;
  return {
    accountName: bank.accountName,
    sortCode: bank.sortCode,
    accountNumberMasked: maskAccountNumber(bank.accountNumber),
    updatedAt: row.bank_updated_at ?? row.updated_at,
    updatedBy: updatedBy(row),
    checked: row.bank_checked_at !== null,
  };
}

/** The details in full, for the admin, who needs them to make the payment. */
export function bankAdminView(row: TradesmanRow, secret: string): BankAdminView | null {
  const bank = readBank(row, secret);
  if (!bank) return null;
  return { ...bank, updatedAt: row.bank_updated_at ?? row.updated_at, updatedBy: updatedBy(row), checkedAt: row.bank_checked_at };
}

/* ---------------------------------- admin list ---------------------------------- */

type Extras = {
  counts?: { quotes: number; won: number };
  account?: Pick<AccountRow, "id" | "email" | "active" | "last_login_at" | "created_at">;
  money?: { duePence: number; paidPence: number; invoices: number };
  links?: TradeLinkDTO[];
  /** Where their Google listing is, when a lookup has said. */
  listing?: Pick<TradeLinkRow, "lat" | "lng" | "town">;
  idStage?: Exclude<IdStage, "verified">;
  checks?: ProofCheck[];
};

export function listTradesmen(db: Db, secret: string): TradesmanDTO[] {
  const rows = db.prepare("SELECT * FROM tradesmen ORDER BY active DESC, created_at DESC").all() as TradesmanRow[];
  const counts = db
    .prepare(
      `SELECT tradesman_id AS id,
              SUM(status != 'withdrawn') AS quotes,
              SUM(status = 'accepted') AS won
       FROM quotes GROUP BY tradesman_id`,
    )
    .all() as { id: string; quotes: number; won: number }[];
  const countsById = new Map(counts.map((c) => [c.id, c]));

  const accounts = db.prepare("SELECT id, email, active, last_login_at, created_at, tradesman_id FROM accounts WHERE tradesman_id IS NOT NULL").all() as (Extras["account"] & { tradesman_id: string })[];
  const accountById = new Map(accounts.map((a) => [a.tradesman_id, a]));

  const money = new Map<string, NonNullable<Extras["money"]>>();
  for (const invoice of db.prepare("SELECT tradesman_id, amount_pence, vat_mode, status FROM invoices").all() as Pick<InvoiceRow, "tradesman_id" | "amount_pence" | "vat_mode" | "status">[]) {
    const sum = money.get(invoice.tradesman_id) ?? { duePence: 0, paidPence: 0, invoices: 0 };
    const vatMode: VatMode = (VAT_MODE_IDS as readonly string[]).includes(invoice.vat_mode) ? (invoice.vat_mode as VatMode) : "none";
    const total = invoiceTotals(invoice.amount_pence, vatMode).totalPence;
    if (invoice.status === "paid") sum.paidPence += total;
    else sum.duePence += total;
    sum.invoices += 1;
    money.set(invoice.tradesman_id, sum);
  }

  const links = new Map<string, TradeLinkDTO[]>();
  const listings = new Map<string, TradeLinkRow>();
  const now = Date.now();
  for (const link of db.prepare("SELECT * FROM trade_links ORDER BY CASE kind WHEN 'google' THEN 0 WHEN 'facebook' THEN 1 WHEN 'yell' THEN 2 ELSE 3 END").all() as TradeLinkRow[]) {
    links.set(link.tradesman_id, [...(links.get(link.tradesman_id) ?? []), linkDTO(link, now)]);
    if (link.kind === "google") listings.set(link.tradesman_id, link);
  }
  const stages = idStages(db);

  return rows.map((row) =>
    toTradesmanDTO(row, secret, { counts: countsById.get(row.id), account: accountById.get(row.id), money: money.get(row.id), links: links.get(row.id), listing: listings.get(row.id), idStage: stages.get(row.id), checks: checksFor(db, row) }),
  );
}

export function toTradesmanDTO(row: TradesmanRow, secret: string, extras: Extras = {}): TradesmanDTO {
  const { counts, account, money } = extras;
  return {
    id: row.id,
    urlKey: row.url_key,
    teamMember: Boolean(row.team_member),
    marginPercent: row.margin_percent,
    bioVerified: row.bio_verified_at !== null,
    name: row.name,
    businessName: row.business_name,
    phone: row.phone,
    email: row.email,
    trades: parseTrades(row.trades),
    basePostcode: row.base_postcode,
    baseLabel: row.base_label,
    notes: row.notes,
    active: row.active === 1,
    pin: decryptPin(row.pin_enc, secret) ?? "",
    lockedUntil: row.locked_until,
    failedAttempts: row.failed_attempts,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    quoteCount: counts?.quotes ?? 0,
    wonCount: counts?.won ?? 0,
    isDemo: row.is_demo === 1,
    account: account ? { id: account.id, email: account.email, active: account.active === 1, lastLoginAt: account.last_login_at, createdAt: account.created_at } : null,
    // Whether details are on file and checked. The details themselves are only sent when the admin opens them.
    bank: row.bank_enc ? { checked: row.bank_checked_at !== null, updatedAt: row.bank_updated_at ?? row.updated_at, updatedBy: updatedBy(row) } : null,
    photoUrl: row.photo_key ? `/api/admin/tradesmen/${row.id}/photo?v=${row.photo_updated_at ?? 0}` : null,
    photoChecked: row.photo_key !== null && row.photo_checked_at !== null,
    idVerified: row.id_verified_at !== null,
    idVerifiedBy: row.id_verified_by,
    links: extras.links ?? [],
    ...whereabouts(row, extras.listing),
    idStage: row.id_verified_at === null ? (extras.idStage ?? null) : null,
    checks: extras.checks ?? [],
    insurance: insuranceView(row, "admin", Date.now()),
    duePence: money?.duePence ?? 0,
    paidPence: money?.paidPence ?? 0,
    invoiceCount: money?.invoices ?? 0,
  };
}
