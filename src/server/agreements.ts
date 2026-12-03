import { isWonStatus } from "@/lib/categories";
import { formatPence } from "@/lib/format";
import { hasScope } from "@/lib/scope";
import { addDays, coolingOffEnds, ukDay } from "@/lib/late";
import {
  ACCEPT_IDS,
  acceptWording,
  allTicked,
  BOOK_IDS,
  bookStatements,
  COOLING_OFF_DAYS,
  EARLY_START_ID,
  isPayingAs,
  PAYING_AS,
  POST_IDS,
  postStatements,
  scopeStatements,
  startChosen,
  TERMS_VERSION,
  type PayingAs,
  type PayTerms,
  type Statement,
} from "@/lib/terms";
import type { AgreementDTO } from "@/lib/types";
import type { AgreementRow, Db, JobRow, QuoteRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";
import { requireJob } from "./jobs";
import { awardQuote, getQuote } from "./quotes";
import { payTerms } from "./settings";

/**
 * Who agreed to what, and when: the record behind every box that is ticked.
 *
 * A customer ticks a box to send a job (`POST_IDS`) and several to accept a
 * price (`ACCEPT_IDS`). A tradesman ticks theirs to book a job in (`BOOK_IDS`).
 * Each time, the sentences are built again here from `terms.ts` (the browser
 * only says which were ticked, never what they said), and a row is written
 * with every word as it was shown, the figure it was about, how the person
 * got in and from where.
 *
 * Only the person themselves can make one. The admin can accept a price for a
 * customer or book a job in for a tradesman, as they always could, and the
 * job moves on. But no agreement is written, and the customer or tradesman is
 * asked to tick the boxes for themselves the next time they open the job. A
 * tick somebody else made for you proves nothing.
 */

/** How whoever ticked the boxes was let in, and where the request came from. */
export type Signer = { via: "link" | "account" | "pin"; address: string; agent: string };

/** What is kept of an agreement, as JSON: every sentence as shown, which were ticked, and the figures the wording quoted. */
type Wording = { ticked: Statement[]; told: Statement[]; payingAs?: PayingAs; pay?: PayTerms; earlyStart?: boolean };

function write(db: Db, row: { job: JobRow; party: "customer" | "tradesman"; stage: AgreementRow["stage"]; tradesmanId?: string | null; quoteId?: string | null; amountPence?: number | null; wording: Wording; signer: Signer }, now: number): void {
  db.prepare(
    `INSERT INTO agreements (id, job_id, party, stage, tradesman_id, quote_id, amount_pence, terms_version, wording, via, address, agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(newId(), row.job.id, row.party, row.stage, row.tradesmanId ?? null, row.quoteId ?? null, row.amountPence ?? null, TERMS_VERSION, JSON.stringify(row.wording), row.signer.via, row.signer.address.slice(0, 80), row.signer.agent.slice(0, 200), now);
}

/** Refuses unless every box that has to be ticked was. */
function requireTicked(wanted: readonly string[], ticked: readonly string[]): void {
  if (!allTicked(wanted, ticked)) throw new AppError(400, "agree_first", "Tick each box to go ahead.", { fields: { agree: "Tick each box to go ahead" } });
}

/* ------------------------------ sending a job ------------------------------ */

/** The customer's tick when they send a job: what they have said is right, and the work is theirs to arrange. */
export function recordPosted(db: Db, job: JobRow, ticked: readonly string[], signer: Signer, now: number): void {
  requireTicked(POST_IDS, ticked);
  write(db, { job, party: "customer", stage: "post", wording: { ticked: postStatements(), told: scopeStatements({ description: job.description, included: job.scope_in, excluded: job.scope_out }, { included: "", excluded: "" }).slice(0, 3) }, signer }, now);
}

/* ---------------------------- accepting a price ---------------------------- */

/** What a customer sends with an acceptance: how they are paying and which boxes they ticked. */
export type AcceptInput = { payingAs: PayingAs; ticked: readonly string[]; /** The version of the price whose scope was on screen. */ scopeSeen?: number };

/** The agreement that goes with the price a job is awarded at now, if the customer has made one. */
export function customerAgreement(db: Db, job: Pick<JobRow, "id" | "awarded_quote_id" | "accepted_at">): AgreementRow | undefined {
  if (!job.awarded_quote_id) return undefined;
  // One made for an earlier acceptance of the same price (the job was reopened since) doesn't count for this one.
  return db
    .prepare("SELECT * FROM agreements WHERE job_id = ? AND party = 'customer' AND stage = 'accept' AND quote_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1")
    .get(job.id, job.awarded_quote_id, job.accepted_at ?? 0) as AgreementRow | undefined;
}

/**
 * Whether the customer still has to tick the boxes for a price somebody
 * accepted for them. Not for a job whose prices they are not shown (the admin
 * is agreeing that one with them directly), and not for one accepted before
 * there was anything to tick.
 */
export function customerToConfirm(db: Db, job: JobRow): boolean {
  return Boolean(job.awarded_quote_id) && isWonStatus(job.status) && job.show_prices === 1 && job.legacy_terms === 0 && !customerAgreement(db, job);
}

/** The two sides' lists as they stand, to keep with what either of them agrees to. */
const bothScopes = (job: JobRow, quote: QuoteRow): Statement[] =>
  scopeStatements({ description: job.description, included: job.scope_in, excluded: job.scope_out }, { included: quote.scope_in, excluded: quote.scope_out });

function writeAccepted(db: Db, job: JobRow, quote: QuoteRow, input: AcceptInput, signer: Signer, now: number): void {
  if (!isPayingAs(input.payingAs)) throw badRequest("Say how you're paying.", { payingAs: "Choose one" });
  const pricePence = quote.customer_price_pence ?? 0;
  const pay = payTerms(db, now);
  const wording = acceptWording(pricePence, input.payingAs, pay, ukDay(now), hasScope({ included: quote.scope_in, excluded: quote.scope_out }));
  requireTicked(ACCEPT_IDS, input.ticked);
  // A private customer has to say when the work should start, one way or the other. Neither, or both, is no answer.
  const start = wording.start.length > 0 ? startChosen(input.ticked) : null;
  if (wording.start.length > 0 && start === null) throw new AppError(400, "agree_first", "Say when you'd like the work to start.", { fields: { agree: "Choose when the work should start" } });
  const earlyStart = start === EARLY_START_ID;
  db.prepare("UPDATE jobs SET paying_as = ?, early_start = ? WHERE id = ?").run(input.payingAs, input.payingAs === "household" ? (earlyStart ? 1 : 0) : null, job.id);
  write(
    db,
    {
      job,
      party: "customer",
      stage: "accept",
      tradesmanId: quote.tradesman_id,
      quoteId: quote.id,
      amountPence: pricePence,
      wording: { ticked: [...wording.required, ...wording.start.filter((s) => s.id === start)], told: [...wording.notes, ...bothScopes(job, quote)], payingAs: input.payingAs, pay, ...(start ? { earlyStart } : {}) },
      signer,
    },
    now,
  );
}

/**
 * A customer accepting a price themselves: the price is accepted (through
 * `awardQuote`, at the figure they were looking at) and their agreement is
 * written down with it, or neither happens.
 */
export function acceptWithTerms(db: Db, jobId: string, quoteId: string, sawPence: number, input: AcceptInput, signer: Signer, now: number): JobRow {
  if (!isPayingAs(input.payingAs)) throw badRequest("Say how you're paying.", { payingAs: "Choose one" });
  requireTicked(ACCEPT_IDS, input.ticked);
  // (The price and its agreement are written together or not at all: anything missing below undoes the acceptance too.)
  return db.transaction((): JobRow => {
    const job = awardQuote(db, jobId, quoteId, now, { by: "customer", sawPence, sawScope: input.scopeSeen });
    writeAccepted(db, job, getQuote(db, quoteId) as QuoteRow, input, signer, now);
    return requireJob(db, jobId);
  })();
}

/**
 * A customer ticking the boxes for a price that was accepted for them. They
 * send back the figure they were shown, as they do when accepting, so what is
 * written down is what was on their screen.
 */
export function confirmTerms(db: Db, job: JobRow, sawPence: number, input: AcceptInput, signer: Signer, now: number): JobRow {
  return db.transaction((): JobRow => {
    const fresh = requireJob(db, job.id);
    if (!fresh.awarded_quote_id || !isWonStatus(fresh.status)) throw conflict("There's no agreed price on this job to confirm.", "nothing_to_confirm");
    if (customerAgreement(db, fresh)) return fresh;
    const quote = getQuote(db, fresh.awarded_quote_id);
    if (!quote || quote.customer_price_pence == null) throw conflict("There's no agreed price on this job to confirm.", "nothing_to_confirm");
    if (quote.customer_price_pence !== sawPence) {
      throw new AppError(409, "price_changed", `The agreed price is ${formatPence(quote.customer_price_pence)}. Have another look before you confirm.`, { extra: { pricePence: quote.customer_price_pence } });
    }
    if (input.scopeSeen !== undefined && input.scopeSeen !== quote.revision) throw conflict("What this price includes has changed. Have another look before you confirm.", "scope_changed");
    writeAccepted(db, fresh, quote, input, signer, now);
    const who = fresh.customer_name.trim().split(/\s+/)[0] || "The customer";
    logEvent(db, { type: "job.terms", actor: "customer", jobId: fresh.id, summary: `${who} confirmed ${formatPence(quote.customer_price_pence)} and the terms for ${fresh.ref} ${fresh.title}` }, now);
    return requireJob(db, fresh.id);
  })();
}

/**
 * The first day work may start on a private customer's job when they haven't
 * asked for it to start sooner: the day after their fourteen days to cancel
 * run out. Null when there is nothing to wait for.
 */
export function noWorkBefore(job: Pick<JobRow, "paying_as" | "early_start" | "accepted_at" | "awarded_quote_id">, today: string): string | null {
  if (!job.awarded_quote_id || job.paying_as !== "household" || job.early_start !== 0 || job.accepted_at == null) return null;
  const lastDay = coolingOffEnds(job.accepted_at, COOLING_OFF_DAYS);
  return lastDay >= today ? addDays(lastDay, 1) : null;
}

/* ------------------------------ booking a job in ------------------------------ */

/** The agreement the tradesman who has a job made when they took it on, if they have. */
export function tradesmanAgreement(db: Db, job: Pick<JobRow, "id" | "awarded_quote_id" | "accepted_at">): AgreementRow | undefined {
  if (!job.awarded_quote_id) return undefined;
  return db
    .prepare("SELECT * FROM agreements WHERE job_id = ? AND party = 'tradesman' AND stage = 'book' AND quote_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1")
    .get(job.id, job.awarded_quote_id, job.accepted_at ?? 0) as AgreementRow | undefined;
}

/** Whether the tradesman who has a job still has to tick the boxes: it was booked in for them, and they haven't since. */
export function tradesmanToConfirm(db: Db, job: JobRow): boolean {
  return Boolean(job.awarded_quote_id) && (job.status === "in_progress" || job.status === "completed") && job.legacy_terms === 0 && !tradesmanAgreement(db, job);
}

/** A tradesman's five ticks for a job that is theirs. Written once; ticking again changes nothing. */
export function recordBooked(db: Db, job: JobRow, tradesman: TradesmanRow, quote: QuoteRow, ticked: readonly string[], signer: Signer, now: number): void {
  requireTicked(BOOK_IDS, ticked);
  if (tradesmanAgreement(db, job)) return;
  write(db, { job, party: "tradesman", stage: "book", tradesmanId: tradesman.id, quoteId: quote.id, amountPence: quote.amount_pence, wording: { ticked: bookStatements(), told: bothScopes(job, quote) }, signer }, now);
}

/* --------------------------------- for the admin --------------------------------- */

const STAGE_WORDS: Record<AgreementRow["stage"], string> = { post: "Sent the job", accept: "Accepted the price", book: "Booked it in" };

function toDTO(row: AgreementRow): AgreementDTO {
  let wording: Wording = { ticked: [], told: [] };
  try {
    wording = JSON.parse(row.wording) as Wording;
  } catch {
    // A row that can't be read still shows that something was agreed, and when.
  }
  const clean = (list: unknown): Statement[] => (Array.isArray(list) ? list.filter((s): s is Statement => Boolean(s) && typeof (s as Statement).text === "string").map((s) => ({ id: String(s.id), text: s.text })) : []);
  return {
    id: row.id,
    party: row.party === "tradesman" ? "tradesman" : "customer",
    stage: row.stage,
    what: STAGE_WORDS[row.stage] ?? "Agreed",
    amountPence: row.amount_pence,
    termsVersion: row.terms_version,
    ticked: clean(wording.ticked),
    told: clean(wording.told),
    payingAs: isPayingAs(wording.payingAs) ? PAYING_AS[wording.payingAs].short : null,
    earlyStart: wording.earlyStart ?? null,
    via: row.via,
    at: row.created_at,
  };
}

/** Every agreement on each of some jobs, oldest first. Only the admin is sent these. */
export function agreementsByJob(db: Db, jobIds: string[]): Map<string, AgreementDTO[]> {
  const out = new Map<string, AgreementDTO[]>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM agreements WHERE job_id IN (${marks}) ORDER BY created_at, id`).all(...jobIds) as AgreementRow[];
  for (const row of rows) out.set(row.job_id, [...(out.get(row.job_id) ?? []), toDTO(row)]);
  return out;
}
