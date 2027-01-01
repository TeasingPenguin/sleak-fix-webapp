import { checkNewWork } from "./conduct";
import { ukDay } from "@/lib/late";
import { VAT_MODE_IDS, type VatMode } from "@/lib/categories";
import { formatPence } from "@/lib/format";
import { invoiceTotals, withMargin } from "@/lib/money";
import { LIMITS, type QuoteInput } from "@/lib/schemas";
import { scopeProblem } from "@/lib/scope";
import type { Db, JobRow, QuoteRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict, forbidden, notFound } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";
import { FORGET_WINNER, requireJob } from "./jobs";
import { marginsOf } from "./settings";

export function getQuote(db: Db, id: string): QuoteRow | undefined {
  return db.prepare("SELECT * FROM quotes WHERE id = ?").get(id) as QuoteRow | undefined;
}

export function quoteFor(db: Db, jobId: string, tradesmanId: string): QuoteRow | undefined {
  return db.prepare("SELECT * FROM quotes WHERE job_id = ? AND tradesman_id = ?").get(jobId, tradesmanId) as QuoteRow | undefined;
}

export function quotesByJob(db: Db, jobIds: string[]): Map<string, QuoteRow[]> {
  const out = new Map<string, QuoteRow[]>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM quotes WHERE job_id IN (${marks}) ORDER BY amount_pence, created_at`).all(...jobIds) as QuoteRow[];
  for (const row of rows) {
    const list = out.get(row.job_id);
    if (list) list.push(row);
    else out.set(row.job_id, [row]);
  }
  return out;
}

const tradeName = (t: TradesmanRow) => t.business_name || t.name;

/* ---------------------------- what the customer sees ---------------------------- */

type Priced = Pick<QuoteRow, "amount_pence" | "vat_mode">;

/** What the tradesman is paid for a price, VAT and all, in pence. */
export function costOf(quote: Priced): number {
  const mode: VatMode = (VAT_MODE_IDS as readonly string[]).includes(quote.vat_mode) ? (quote.vat_mode as VatMode) : "none";
  return invoiceTotals(quote.amount_pence, mode).totalPence;
}

/**
 * What the customer is shown for a price: the admin's own figure if they have
 * set one, otherwise what the tradesman is paid plus the usual margin. This is
 * the only form in which a price ever reaches a customer.
 */
export function customerPriceOf(quote: Priced & Pick<QuoteRow, "customer_price_pence">, margin: number): number {
  return quote.customer_price_pence ?? withMargin(costOf(quote), margin);
}

/**
 * A figure the admin set for the customer, carried over to a tradesman's new
 * price so that it keeps the same margin. Without this a tradesman putting
 * their price up would quietly eat the margin, or go past the figure altogether.
 */
function carriedFigure(before: QuoteRow, after: Priced): number | null {
  if (before.customer_price_pence == null) return null;
  const was = costOf(before);
  const now = costOf(after);
  if (was <= 0 || was === now) return before.customer_price_pence;
  return Math.min(LIMITS.chargeMaxPence, Math.max(100, Math.round((before.customer_price_pence * now) / was / 100) * 100));
}

/**
 * Sends or revises a tradesman's price for a job.
 *
 * One tradesman has one price per job. Sending again replaces it (and brings
 * back a withdrawn one). Prices can only be sent, or changed, while the job is
 * open: once the admin has picked someone the numbers are frozen.
 */
export function submitQuote(
  db: Db,
  args: { job: JobRow; tradesman: TradesmanRow; input: QuoteInput; by: "tradesman" | "admin" },
  now: number,
): QuoteRow {
  const { job, tradesman, input, by } = args;
  checkNewWork(db, "trade:" + tradesman.id, now);
  if (!tradesman.active) throw forbidden("This tradesman's access has been switched off.");
  if (job.status !== "open") {
    throw conflict(job.status === "paused" ? "This job is on hold, so prices can't be changed right now." : "This job is no longer open for prices.", "job_closed");
  }

  // Whoever is sending it, this goes word for word to the customer, who isn't told who it's from or what they're paid.
  for (const field of ["scopeIn", "scopeOut"] as const) {
    const problem = scopeProblem(input[field], "tradesman", [tradesman.name, tradesman.business_name]);
    if (problem) throw badRequest(`${problem}.`, { [field]: problem });
  }
  const askedVersion = requireJob(db, job.id).scope_version;
  if (by === "tradesman" && !input.scopeIn) throw badRequest("Say what your price includes.", { scopeIn: "Say what your price includes" });
  if (input.askedVersion !== undefined ? input.askedVersion !== askedVersion : by === "tradesman") {
    throw conflict("The customer has changed what they want. Check it, then send your price.", "scope_changed");
  }

  if (input.validUntil && input.validUntil < ukDay(now)) throw badRequest("Choose today or a later date for your price.");
  const existing = quoteFor(db, job.id, tradesman.id);
  let id: string;
  if (existing) {
    id = existing.id;
    db.prepare(
      `UPDATE quotes SET amount_pence = ?, vat_mode = ?, includes_materials = ?, start_date = ?, duration_text = ?, note = ?,
         status = 'submitted', submitted_by = ?, revision = revision + 1, scope_in = ?, scope_out = ?, asked_version = ?, customer_price_pence = ?, updated_at = ? WHERE id = ?`,
    ).run(
      input.amountPence,
      input.vatMode,
      input.includesMaterials ? 1 : 0,
      input.startDate,
      input.durationText,
      input.note,
      by,
      input.scopeIn,
      input.scopeOut,
      askedVersion,
      carriedFigure(existing, { amount_pence: input.amountPence, vat_mode: input.vatMode }),
      now,
      id,
    );
  } else {
    id = newId();
    db.prepare(
      `INSERT INTO quotes (id, job_id, tradesman_id, amount_pence, vat_mode, includes_materials, start_date, duration_text, note,
         status, submitted_by, created_at, updated_at, scope_in, scope_out, asked_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?)`,
    ).run(id, job.id, tradesman.id, input.amountPence, input.vatMode, input.includesMaterials ? 1 : 0, input.startDate, input.durationText, input.note, by, now, now, input.scopeIn, input.scopeOut, askedVersion);
  }

  db.prepare("UPDATE quotes SET valid_until=? WHERE id=?").run(input.validUntil ?? null, id);
  const changed = existing && existing.status !== "withdrawn";
  logEvent(
    db,
    {
      type: changed ? "quote.updated" : "quote.submitted",
      actor: by,
      jobId: job.id,
      tradesmanId: tradesman.id,
      summary:
        by === "admin"
          ? `You entered ${formatPence(input.amountPence)} for ${tradeName(tradesman)} on ${job.ref} ${job.title}`
          : `${tradeName(tradesman)} ${changed ? "changed their price to" : "priced"} ${job.ref} ${job.title}${changed ? "" : " at"} ${formatPence(input.amountPence)}`,
    },
    now,
  );
  return getQuote(db, id) as QuoteRow;
}

/** A tradesman pulling their price. Only possible while the job is still open. */
export function withdrawQuote(db: Db, job: JobRow, tradesman: TradesmanRow, by: "tradesman" | "admin", now: number): QuoteRow {
  const quote = quoteFor(db, job.id, tradesman.id);
  if (!quote || quote.status === "withdrawn") throw notFound("There's no price to withdraw.");
  if (job.status !== "open" || quote.status !== "submitted") {
    throw conflict("This job has moved on, so the price can't be withdrawn now.", "job_closed");
  }
  db.prepare("UPDATE quotes SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(now, quote.id);
  logEvent(
    db,
    { type: "quote.withdrawn", actor: by, jobId: job.id, tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} withdrew their price for ${job.ref} ${job.title}` },
    now,
  );
  return getQuote(db, quote.id) as QuoteRow;
}

/**
 * The admin setting what the customer is shown for one price, or clearing it
 * (`null`) so it follows the usual margin again. Whatever is set here is what
 * the customer sees the next time their page refreshes, a few seconds later.
 *
 * Once a price has been agreed its figure is the record of what was agreed, so
 * it can't be changed from here: reopen the job first.
 */
export function setCustomerPrice(db: Db, quoteId: string, pricePence: number | null, now: number): QuoteRow {
  const quote = getQuote(db, quoteId);
  if (!quote) throw notFound("That price no longer exists.");
  const job = requireJob(db, quote.job_id);
  if (job.status !== "open" && job.status !== "paused") {
    throw conflict(job.awarded_quote_id ? "A price has been agreed on this job. Reopen it to change what the customer pays." : "This job is closed.", "job_closed");
  }
  if (quote.status !== "submitted") throw conflict("That price has been withdrawn.", "quote_withdrawn");
  if (pricePence !== null && (!Number.isInteger(pricePence) || pricePence < LIMITS.quoteMinPence || pricePence > LIMITS.chargeMaxPence)) {
    throw badRequest("Enter what the customer pays, like 280 or 280.50.", { customerPricePence: "Enter what the customer pays" });
  }
  if (pricePence === quote.customer_price_pence) return quote;

  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(quote.tradesman_id) as TradesmanRow;
  db.transaction(() => {
    db.prepare("UPDATE quotes SET customer_price_pence = ?, updated_at = ? WHERE id = ?").run(pricePence, now, quoteId);
    const shown = formatPence(pricePence ?? withMargin(costOf(quote), marginsOf(db)(quote.tradesman_id)));
    logEvent(
      db,
      {
        type: "quote.customer_price",
        actor: "admin",
        jobId: job.id,
        tradesmanId: tradesman.id,
        summary:
          pricePence === null
            ? `The price from ${tradeName(tradesman)} on ${job.ref} is back on the usual margin: ${shown} to the customer`
            : `You set the price from ${tradeName(tradesman)} on ${job.ref} to ${shown} for the customer`,
      },
      now,
    );
  })();
  return getQuote(db, quoteId) as QuoteRow;
}

/** Who said yes to a price, and to what. */
export type Agreement =
  /** The admin, as if agreed with the customer over the phone. With no figure given, the one they had typed as the charge, else the price's own. */
  | { by: "admin"; pricePence?: number }
  /**
   * The customer, on their own page. `sawPence` is the figure they were looking
   * at when they pressed the button. `pressedBy` is "admin" when it was the
   * admin pressing it from their preview of that page, so the record says so.
   */
  | { by: "customer"; sawPence: number; /** The version of the price whose scope was on screen. */ sawScope?: number; pressedBy?: "customer" | "admin" };

/**
 * A price being accepted: by the customer on their own page, or by the admin
 * for them. The chosen price is accepted, every other live price on the job is
 * declined, and the job moves to "awarded", which is where it waits for the
 * tradesman to confirm. What the customer agreed to pay is written down with it.
 */
export function awardQuote(db: Db, jobId: string, quoteId: string, now: number, agreement: Agreement = { by: "admin" }): JobRow {
  const job = requireJob(db, jobId);
  const quote = getQuote(db, quoteId);
  if (!quote || quote.job_id !== jobId) throw notFound("That price isn't on this job.");
  checkNewWork(db, "trade:" + quote.tradesman_id, now);
  if (job.customer_account_id) checkNewWork(db, "customer:" + job.customer_account_id, now);
  const byCustomer = agreement.by === "customer";
  const actor = agreement.by === "customer" ? (agreement.pressedBy ?? "customer") : "admin";
  if (job.status !== "open" && job.status !== "paused") {
    if (byCustomer) throw conflict(job.awarded_quote_id ? "A price has already been accepted on this job." : "This job isn't open for prices any more.", "job_closed");
    throw conflict(job.awarded_quote_id ? "This job has already been awarded. Reopen it to choose again." : "This job is closed.", "job_closed");
  }
  if (quote.status !== "submitted") throw conflict(byCustomer ? "That price is no longer available." : "That price has been withdrawn.", "quote_withdrawn");

  if (quote.valid_until && quote.valid_until < ukDay(now)) throw conflict("This price has expired. Ask for it to be confirmed again.", "quote_expired");
  const offered = customerPriceOf(quote, marginsOf(db)(quote.tradesman_id));
  let agreed: number;
  if (agreement.by === "customer") {
    // A customer only ever chooses from what they are shown, at the figure they were shown.
    if (job.status !== "open" || !job.show_prices) throw conflict("This job isn't open for you to choose a price right now.", "job_closed");
    if (agreement.sawPence !== offered) {
      throw new AppError(409, "price_changed", `That price has just changed to ${formatPence(offered)}. Have another look before you accept it.`, { extra: { pricePence: offered } });
    }
    if (quote.asked_version !== job.scope_version) throw conflict("You've changed what you want since this price was sent. The tradesman has to check it first.", "scope_changed");
    if (agreement.sawScope !== undefined && agreement.sawScope !== quote.revision) throw conflict("What this price includes has just changed. Have another look before you accept it.", "scope_changed");
    agreed = offered;
  } else if (agreement.pricePence !== undefined) {
    if (!Number.isInteger(agreement.pricePence) || agreement.pricePence < 0 || agreement.pricePence > LIMITS.chargeMaxPence) {
      throw badRequest("Enter what the customer has agreed to pay.", { customerPricePence: "Enter what the customer has agreed to pay" });
    }
    agreed = agreement.pricePence;
  } else {
    // A charge typed in before anything was agreed is what the admin told the customer, so it stands.
    agreed = job.customer_price_pence != null && job.accepted_at == null ? job.customer_price_pence : offered;
  }

  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(quote.tradesman_id) as TradesmanRow;
  db.transaction(() => {
    db.prepare("UPDATE quotes SET status = 'declined', updated_at = ? WHERE job_id = ? AND status = 'submitted' AND id != ?").run(now, jobId, quoteId);
    db.prepare("UPDATE quotes SET status = 'accepted', customer_price_pence = ?, updated_at = ? WHERE id = ?").run(agreed, now, quoteId);
    db.prepare(
      // A price accepted from now on is one there are terms to agree to, whatever the job's history.
      "UPDATE jobs SET status = 'awarded', team_job = ?, internal_at = NULL, awarded_quote_id = ?, customer_price_pence = ?, accepted_by = ?, accepted_at = ?, legacy_terms = 0, early_start = NULL, status_changed_at = ?, updated_at = ? WHERE id = ?",
    ).run(tradesman.team_member, quoteId, agreed, actor, now, now, now, jobId);
    const who = job.customer_name.trim().split(/\s+/)[0] || "The customer";
    const waiting = `It's with ${tradeName(tradesman)} at ${formatPence(quote.amount_pence)} to confirm`;
    logEvent(
      db,
      {
        type: byCustomer ? "job.accepted" : "job.awarded",
        actor,
        jobId,
        tradesmanId: tradesman.id,
        summary: !byCustomer
          ? `${job.ref} ${job.title} awarded to ${tradeName(tradesman)} at ${formatPence(quote.amount_pence)}, ${formatPence(agreed)} to the customer`
          : actor === "admin"
            ? `You accepted ${formatPence(agreed)} for ${job.ref} ${job.title} from the customer's page. ${waiting}`
            : `${who} accepted ${formatPence(agreed)} for ${job.ref} ${job.title}. ${waiting}`,
      },
      now,
    );
  })();
  return requireJob(db, jobId);
}

/**
 * Removes a price completely. If it was the accepted one, the job reopens and
 * the unpaid invoice raised from it (if the job had got that far) goes too.
 */
export function deleteQuote(db: Db, quoteId: string, now: number): JobRow {
  const quote = getQuote(db, quoteId);
  if (!quote) throw notFound("That price no longer exists.");
  const job = requireJob(db, quote.job_id);
  db.transaction(() => {
    db.prepare("DELETE FROM quotes WHERE id = ?").run(quoteId);
    if (job.awarded_quote_id === quoteId) {
      db.prepare("UPDATE quotes SET status = 'submitted', updated_at = ? WHERE job_id = ? AND status = 'declined'").run(now, job.id);
      db.prepare(`UPDATE jobs SET status = 'open', ${FORGET_WINNER}, archived_from = NULL, status_changed_at = ?, updated_at = ? WHERE id = ?`).run(now, now, job.id);
      db.prepare("DELETE FROM invoices WHERE job_id = ? AND status = 'due'").run(job.id);
    }
  })();
  return requireJob(db, job.id);
}

/**
 * Puts right any job whose winning price has disappeared (its tradesman was
 * deleted, say). A job that was awarded or under way goes back to open with
 * every other price live again; a finished or archived one keeps its status
 * and just forgets the winner. Returns how many jobs were touched.
 */
export function repairAwards(db: Db, now: number): number {
  const orphaned = db
    .prepare("SELECT id, status FROM jobs WHERE awarded_quote_id IS NOT NULL AND awarded_quote_id NOT IN (SELECT id FROM quotes)")
    .all() as Pick<JobRow, "id" | "status">[];
  for (const job of orphaned) {
    if (job.status === "awarded" || job.status === "in_progress") {
      db.prepare("UPDATE quotes SET status = 'submitted', updated_at = ? WHERE job_id = ? AND status = 'declined'").run(now, job.id);
      db.prepare(`UPDATE jobs SET status = 'open', ${FORGET_WINNER}, status_changed_at = ?, updated_at = ? WHERE id = ?`).run(now, now, job.id);
    } else {
      db.prepare("UPDATE jobs SET awarded_quote_id = NULL, team_job = 0, updated_at = ? WHERE id = ?").run(now, job.id);
    }
  }
  return orphaned.length;
}
