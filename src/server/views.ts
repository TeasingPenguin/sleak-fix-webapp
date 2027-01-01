import {
  categoryOf,
  CONTACT_METHOD_IDS,
  CUSTOMER_TYPE_IDS,
  isWonStatus,
  JOB_STATUS_IDS,
  PROPERTY_TYPE_IDS,
  QUOTE_STATUS_IDS,
  TIMEFRAME_IDS,
  VAT_MODE_IDS,
  type JobStatus,
} from "@/lib/categories";
import { passedIds } from "./portfolio";
import { initialOf } from "./proofs";
import { adminCancel, customerCancel, tradeCancel } from "./cancels";
import { adminReviews, customerSummary, reviewSlot } from "./reviews";
import { firstName } from "@/lib/format";
import { coolingOffEnds, ukDay } from "@/lib/late";
import { COOLING_OFF_DAYS, isPayingAs } from "@/lib/terms";
import type {
  ProfileNudge,
  ApiJobDTO,
  AdminFeed,
  AdminJob,
  AdminQuoteDTO,
  CustomerFeed,
  CustomerJob,
  CustomerLinkState,
  LinkAccountState,
  MediaDTO,
  PriceOption,
  PublicJob,
  PublicMapJob,
  QuoteDTO,
  TradeAccess,
  TradeAccountView,
  TradeFeed,
  TradeGate,
  TradeJob,
  TradePaymentView,
  TradesmanRef,
} from "@/lib/types";
import { accountForTradesman } from "./accounts";
import { agreementsByJob, customerAgreement, customerToConfirm, noWorkBefore, tradesmanToConfirm } from "./agreements";
import type { AccountRow, Db, JobRow, LinkRow, MediaRow, QuoteRow, TradesmanRow } from "./db";
import { haversineMiles } from "./geo";
import { invoiceDTO, invoicesByJob, invoicesForTradesman, invoiceSums } from "./invoices";
import { getJob, listJobs, mediaByJob, pendingMedia } from "./jobs";
import { linkStatus } from "./links";
import { authorised, caseOpen, adminBill, canPayEarly, customerBill, paymentsByJob, paymentsForJob } from "./payments";
import { payoutReview, payoutsByInvoice, payoutsFrom, payoutView, stripeLinkView } from "./payouts";
import { checksFor, linksFor, setupOf, trustOf, waitingForSetup } from "./proofs";
import { idCheckView } from "./idchecks";
import { costOf, customerPriceOf, quotesByJob } from "./quotes";
import { marginPercent, marginsOf, payTerms } from "./settings";
import { mobileOnFile } from "./signups";
import { attemptsLeft, bankAdminView, bankView, parseTrades, profileDTO } from "./tradesmen";
import { bookedVisit, visitTextsFor } from "./visits";
import { startFor } from "./startdate";
import { workPhotoCounts, workPhotoDTO, workPhotosByJob } from "./workphotos";

/**
 * The only place that decides what each kind of viewer is allowed to know.
 *
 * Routes never hand database rows to the browser. They call one of the
 * functions below, each of which builds its objects field by field, so a
 * tradesman's payload cannot contain a customer's phone number by accident:
 * the code that would put it there doesn't exist. The same goes for money.
 * A price has two figures: what the tradesman is paid, and what the customer
 * is shown, which has the margin in it. A tradesman is only ever sent the
 * first (and only their own), a customer only the second, and the admin alone
 * gets both. What the admin types in as the charge is theirs until the work
 * is finished and the customer is asked for it, when it reaches that customer
 * as what they owe (a `CustomerBill`) and in no other form. An invoice goes to
 * the admin and its own tradesman. What somebody ticked goes to the admin; the
 * tradesman's before and after photos go to that tradesman and the admin.
 */

const oneOf = <T extends string>(allowed: readonly T[], value: string | null, fallback: T): T =>
  value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const maybeOneOf = <T extends string>(allowed: readonly T[], value: string | null): T | null =>
  value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;

/** `base` is the API prefix that will authorise this viewer, e.g. `/api/t/<key>`. */
export function mediaDTO(row: MediaRow, base: string): MediaDTO {
  const url = `${base}/media/${row.id}`;
  return {
    id: row.id,
    kind: row.kind,
    url,
    // A photo without a generated thumbnail falls back to itself; a video without a poster has none.
    thumbUrl: row.thumb_key ? `${url}?v=thumb` : row.kind === "image" ? url : null,
    mime: row.mime,
    width: row.width,
    height: row.height,
    duration: row.duration,
  };
}

function quoteDTO(row: QuoteRow, job: Pick<JobRow, "scope_version">, tradesman?: TradesmanRef): QuoteDTO {
  return {
    id: row.id,
    jobId: row.job_id,
    ...(row.valid_until ? { validUntil: row.valid_until } : {}),
    amountPence: row.amount_pence,
    vatMode: oneOf(VAT_MODE_IDS, row.vat_mode, "none"),
    includesMaterials: row.includes_materials === 1,
    startDate: row.start_date,
    durationText: row.duration_text,
    note: row.note,
    scope: { included: row.scope_in, excluded: row.scope_out },
    stale: row.status === "submitted" && row.asked_version !== job.scope_version,
    status: oneOf(QUOTE_STATUS_IDS, row.status, "submitted"),
    submittedBy: row.submitted_by === "admin" ? "admin" : "tradesman",
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(tradesman ? { tradesman } : {}),
  };
}

/** The admin's version of a price: who it is from, what they are paid and what the customer is shown. */
function adminQuoteDTO(row: QuoteRow, job: JobRow, tradesman: TradesmanRef | undefined, marginOf: (tradesmanId: string) => number, optionNumber: number): AdminQuoteDTO {
  const margin = marginOf(row.tradesman_id);
  // An accepted price's figure is the record of what was agreed, so it is never filled in from the margin after the fact.
  const customerPricePence = row.status === "accepted" ? row.customer_price_pence : customerPriceOf(row, margin);
  return { ...quoteDTO(row, job, tradesman), costPence: costOf(row), customerPricePence, customerPriceSet: row.customer_price_pence != null, marginPercent: margin, optionNumber };
}

/** "Price 1", "Price 2": each price's place in the order they came in, which is what the customer knows it by. */
function optionNumbers(quotes: QuoteRow[]): Map<string, number> {
  const inOrder = [...quotes].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
  return new Map(inOrder.map((q, index) => [q.id, index + 1]));
}

/**
 * How long a job takes is typed by the tradesman, and customers are shown it.
 * Anything that reads like a way to get in touch is left out, so the note
 * can't be used to pass on a phone number.
 */
export function withoutContactDetails(text: string): string {
  const flat = text.trim();
  if (/(?:\d[\s().-]*){7,}/.test(flat) || /@|https?:|www\.|\.co\b|\.com\b|\.uk\b/i.test(flat)) return "";
  return flat;
}

function common(job: JobRow, media: MediaRow[], base: string) {
  return {
    id: job.id,
    ref: job.ref,
    title: job.title,
    description: job.description,
    category: categoryOf(job.category).id,
    timeframe: oneOf(TIMEFRAME_IDS, job.timeframe, "flexible"),
    budgetMin: job.budget_min,
    budgetMax: job.budget_max,
    propertyType: maybeOneOf(PROPERTY_TYPE_IDS, job.property_type),
    status: oneOf(JOB_STATUS_IDS, job.status, "open") as JobStatus,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
    areaLabel: job.area_label,
    town: job.town,
    outcode: job.outcode,
    media: media.map((m) => mediaDTO(m, base)),
    // Both lists are checked when they are written (`scopeProblem`), so what one side agrees to is exactly what the other wrote.
    scope: { included: job.scope_in, excluded: job.scope_out },
    scopeVersion: job.scope_version,
  };
}

/* ---------------------------------- admin ---------------------------------- */

export function adminFeed(db: Db, now: number): AdminFeed {
  const jobs = listJobs(db);
  const ids = jobs.map((j) => j.id);
  const media = mediaByJob(db, ids);
  const quotes = quotesByJob(db, ids);
  const invoices = invoicesByJob(db, ids);
  const margin = marginPercent(db);
  const marginOf = marginsOf(db);
  const agreements = agreementsByJob(db, ids);
  const payments = paymentsByJob(db, ids);
  const workPhotos = workPhotosByJob(db, ids);
  const photoCounts = workPhotoCounts(db);
  const today = ukDay(now);

  const tradesmen = new Map<string, TradesmanRef>();
  // The whole rows too, for the payout's plan (their Stripe link): never sent, only read here.
  const tradeRows = new Map<string, TradesmanRow>();
  const payouts = payoutsByInvoice(db);
  const startedPayouts = payoutsFrom(db);
  for (const row of db.prepare("SELECT * FROM tradesmen").all() as TradesmanRow[]) {
    tradeRows.set(row.id, row);
    tradesmen.set(row.id, { id: row.id, name: row.name, businessName: row.business_name, phone: row.phone, trades: parseTrades(row.trades) });
  }
  const tokens = new Map<string, string>();
  for (const row of db.prepare("SELECT id, token FROM customer_links").all() as Pick<LinkRow, "id" | "token">[]) {
    tokens.set(row.id, row.token);
  }
  // Which of the team's tools posted a job, by its key's name (the admin named the key).
  const posted = new Map<string, string>();
  for (const row of db.prepare("SELECT p.job_id, k.name FROM api_posts p JOIN api_keys k ON k.id = p.key_id WHERE p.job_id IS NOT NULL").all() as { job_id: string; name: string }[]) {
    posted.set(row.job_id, row.name);
  }

  return {
    role: "admin",
    now,
    marginPercent: margin,
    payTerms: payTerms(db, now),
    jobs: jobs.map((job): AdminJob => {
      const mine = quotes.get(job.id) ?? [];
      const numbers = optionNumbers(mine);
      const invoice = invoices.get(job.id);
      return {
        ...common(job, media.get(job.id) ?? [], "/api/admin"),
        role: "admin",
        followup: followupFor(db, job.id),
        refunded: (db.prepare("SELECT sum(amount) n FROM refunds WHERE job_id=?").get(job.id) as { n: number | null }).n ?? 0,
        directCosts: (db.prepare("SELECT labour+materials+other AS n FROM job_costs WHERE job_id=?").get(job.id) as { n: number } | undefined)?.n ?? 0,
        issueOpen: !!db.prepare("SELECT 1 FROM job_issues WHERE job_id=? AND resolved IS NULL").get(job.id),
        reviews: adminReviews(db, job.id),
        cancel: adminCancel(db, job, now),
        lat: job.lat,
        lng: job.lng,
        approximate: false,
        customer: {
          name: job.customer_name,
          phone: job.customer_phone,
          email: job.customer_email,
          type: maybeOneOf(CUSTOMER_TYPE_IDS, job.customer_type),
          preferredContact: maybeOneOf(CONTACT_METHOD_IDS, job.preferred_contact),
        },
        addressLine: job.address_line,
        postcode: job.postcode,
        accessNotes: job.access_notes,
        adminNotes: job.admin_notes,
        approxLat: job.approx_lat,
        approxLng: job.approx_lng,
        source: job.source === "customer" ? "customer" : "admin",
        origin:
          job.source === "customer"
            ? { how: job.link_id ? "link" : "account", keyName: null }
            : posted.has(job.id)
              ? { how: "api", keyName: posted.get(job.id) ?? null }
              : { how: "admin", keyName: null },
        linkId: job.link_id,
        linkToken: job.link_id ? (tokens.get(job.link_id) ?? null) : null,
        isDemo: job.is_demo === 1,
        awardedQuoteId: job.awarded_quote_id,
        quotes: mine.map((q) => adminQuoteDTO(q, job, tradesmen.get(q.tradesman_id), marginOf, numbers.get(q.id) ?? 0)),
        customerPricePence: job.customer_price_pence,
        showPrices: job.show_prices === 1,
        acceptedBy: job.awarded_quote_id ? (job.accepted_by === "customer" ? "customer" : "admin") : null,
        acceptedAt: job.awarded_quote_id ? job.accepted_at : null,
        customerAccountId: job.customer_account_id,
        invoice: invoice ? invoiceDTO(invoice, photoCounts.get(`${job.id}:${invoice.tradesman_id}`)) : null,
        statusChangedAt: job.status_changed_at ?? job.updated_at,
        archivedFrom: job.archived_from,
        teamJob: Boolean(job.team_job),
        internal: job.internal_at != null,
        payout: invoice
          ? payoutView({
              review: payoutReview(db, job, now),
              job,
              invoice,
              tradesman: tradeRows.get(invoice.tradesman_id),
              payments: payments.get(job.id) ?? [],
              photos: photoCounts.get(`${job.id}:${invoice.tradesman_id}`) ?? { before: 0, after: 0 },
              payoutsFrom: startedPayouts,
              now,
              payout: payouts.get(invoice.id),
            })
          : null,
        payingAs: isPayingAs(job.paying_as) ? job.paying_as : null,
        agreements: agreements.get(job.id) ?? [],
        customerToConfirm: customerToConfirm(db, job),
        tradesmanToConfirm: tradesmanToConfirm(db, job),
        notBefore: noWorkBefore(job, today),
        bill: adminBill(db, job, payments.get(job.id) ?? [], now),
        workPhotos: (workPhotos.get(job.id) ?? []).map((photo) => workPhotoDTO(photo, `/api/admin/jobs/${job.id}/work`)),
        workSubmittedAt: job.work_submitted_at,
        start: job.start_on && job.start_by ? { on: job.start_on, time: job.start_time, agreed: job.start_agreed_at !== null, by: job.start_by } : null,
        visitTexts: visitTextsFor(db, job),
      };
    }),
  };
}

/* ------------------------- anybody with a public link ------------------------- */

/**
 * What a trade who was texted about a job can see. Nothing anybody typed is in
 * it. The place is the already-moved point tradesmen get, rounded again to
 * about a kilometre, because this page needs no PIN.
 */
export function publicJob(job: JobRow, media: MediaRow[], token: string): PublicJob {
  const coarse = (value: number) => Math.round(value * 100) / 100;
  return { category: categoryOf(job.category).id, town: job.town, lat: coarse(job.approx_lat), lng: coarse(job.approx_lng), media: media.map((m) => mediaDTO(m, `/api/j/${token}`)) };
}

/** A job's description cut to a sentence or two for the public map, or nothing if it reads like a way to get in touch. */
export function blurbOf(description: string, max = 140): string | null {
  const flat = withoutContactDetails(description.replace(/\s+/g, " "));
  if (!flat) return null;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[\s,.;:-]+$/, "")}…`;
}

/** The jobs on the public map: open and real, which is what a tradesman without a PIN may glimpse. */
export const publicMapJobs = (db: Db): JobRow[] => listJobs(db).filter((job) => job.status === "open" && job.is_demo === 0);

/**
 * The public map (Jordan, 3 December 2026): what anyone sees from the home page
 * without an account. The kind of work, its title, a sentence of what's wanted
 * (with anything like contact details dropped), the town, the same rough point
 * as a texted trade's page, and pictures. Photos open; a video is only ever its
 * poster frame, and its file is never addressed here.
 */
export function publicMap(db: Db): PublicMapJob[] {
  const jobs = publicMapJobs(db);
  const media = mediaByJob(db, jobs.map((j) => j.id));
  const coarse = (value: number) => Math.round(value * 100) / 100;
  return jobs.map((job) => ({
    id: job.id,
    category: categoryOf(job.category).id,
    title: withoutContactDetails(job.title) || `${categoryOf(job.category).label} job`,
    blurb: blurbOf(job.description),
    town: job.town,
    lat: coarse(job.approx_lat),
    lng: coarse(job.approx_lng),
    postedAt: job.created_at,
    media: (media.get(job.id) ?? []).map((m) => {
      const url = `/api/public/media/${m.id}`;
      return m.kind === "image" ? { id: m.id, kind: "image" as const, url, thumbUrl: m.thumb_key ? `${url}?v=thumb` : url } : { id: m.id, kind: "video" as const, url: null, thumbUrl: m.thumb_key ? `${url}?v=thumb` : null };
    }),
  }));
}

/* -------------------------------- tradesman -------------------------------- */

/** A tradesman has "won" a job when it is awarded, under way or finished and the accepted price is theirs. */
function hasWon(job: JobRow, mine: QuoteRow | undefined): boolean {
  return Boolean(mine && mine.status === "accepted" && job.awarded_quote_id === mine.id && isWonStatus(job.status));
}

/**
 * Jobs a tradesman may see: every open job, plus any job they have priced (so
 * they can follow what happened to it). Paused and archived jobs they never
 * priced are invisible to them.
 */
export function visibleToTradesman(db: Db, tradesmanId: string): { jobs: JobRow[]; mine: Map<string, QuoteRow> } {
  const mine = new Map<string, QuoteRow>();
  // Somebody who signed themselves up sees nothing until their profile has enough in it.
  if (waitingForSetup(db, tradesmanId)) return { jobs: [], mine };
  for (const q of db.prepare("SELECT * FROM quotes WHERE tradesman_id = ?").all(tradesmanId) as QuoteRow[]) {
    mine.set(q.job_id, q);
  }
  const jobs = listJobs(db).filter((job) => job.status === "open" || mine.has(job.id));
  return { jobs, mine };
}

export function canTradesmanSee(db: Db, tradesmanId: string, job: JobRow): boolean {
  if (job.status === "open") return !waitingForSetup(db, tradesmanId);
  return Boolean(db.prepare("SELECT 1 FROM quotes WHERE job_id = ? AND tradesman_id = ?").get(job.id, tradesmanId));
}

/**
 * What a tradesman hasn't added yet that would make customers trust their prices more:
 * a Google listing, a Facebook page, their company, their ID, and the purple biometric tick.
 * Something added and waiting for the admin counts as added.
 */
function profileToAdd(db: Db, tradesman: TradesmanRow): ProfileNudge[] {
  const kinds = new Set(linksFor(db, tradesman.id).map((l) => l.kind));
  const idSent = tradesman.id_verified_at !== null || ["ready", "part"].includes(idCheckView(db, tradesman).state);
  const wanted: [ProfileNudge, boolean][] = [
    ["google", kinds.has("google")],
    ["facebook", kinds.has("facebook")],
    ["company", kinds.has("company")],
    ["id", idSent],
    ["bio", tradesman.bio_verified_at !== null],
  ];
  return wanted.filter(([, done]) => !done).map(([kind]) => kind);
}

export function tradeFeed(db: Db, tradesman: TradesmanRow, now: number, access: TradeAccess = "pin"): TradeFeed {
  const base = `/api/t/${tradesman.url_key}`;
  const { jobs, mine } = visibleToTradesman(db, tradesman.id);
  const media = mediaByJob(
    db,
    jobs.map((j) => j.id),
  );
  const home = tradesman.base_lat != null && tradesman.base_lng != null ? { lat: tradesman.base_lat, lng: tradesman.base_lng } : null;
  const today = ukDay(now);
  // Their own photos of the work, for the jobs that are theirs. Nobody else's are ever read here.
  const work = workPhotosByJob(
    db,
    jobs.filter((job) => hasWon(job, mine.get(job.id))).map((job) => job.id),
  );

  return {
    role: "tradesman",
    now,
    me: {
      id: tradesman.id,
      name: tradesman.name,
      businessName: tradesman.business_name,
      trades: parseTrades(tradesman.trades),
      baseLabel: tradesman.base_label,
      phone: tradesman.phone,
      email: tradesman.email,
      access,
      hasAccount: Boolean(accountForTradesman(db, tradesman.id)),
      // Things the admin said no to, and cover that has run out: either way there is something for them to do again.
      redo: checksFor(db, tradesman, now).filter((check) => check.state === "no" || check.reason !== "").length,
      setup: setupOf(db, tradesman),
      profileToAdd: profileToAdd(db, tradesman),
    },
    jobs: jobs.map((job): TradeJob => {
      const quote = mine.get(job.id);
      const won = hasWon(job, quote);
      // The real address is released only to whoever got the job.
      const pin = won ? { lat: job.lat, lng: job.lng } : { lat: job.approx_lat, lng: job.approx_lng };
      return {
        ...common(job, media.get(job.id) ?? [], base),
        role: "tradesman",
        lat: pin.lat,
        lng: pin.lng,
        approximate: !won,
        myQuote: quote ? quoteDTO(quote, job) : null,
        won,
        distanceMiles: home ? Math.round(haversineMiles(home, pin) * 10) / 10 : null,
        award: won
          ? {
              addressLine: job.address_line,
              postcode: job.postcode,
              customerName: firstName(job.customer_name),
              accessNotes: job.access_notes,
            }
          : null,
        toAgree: won && tradesmanToConfirm(db, job),
        // Not why, and not how the customer is paying: only the day.
        notBefore: won && job.status !== "completed" ? noWorkBefore(job, today) : null,
        dispatch: won ? dispatchFor(db, job.id) : null,
        work: won
          ? {
              before: (work.get(job.id) ?? []).filter((p) => p.phase === "before" && p.tradesman_id === tradesman.id).map((p) => workPhotoDTO(p, `${base}/jobs/${job.id}/photos`)),
              submittedAt: job.work_submitted_at,
              after: (work.get(job.id) ?? []).filter((p) => p.phase === "after" && p.tradesman_id === tradesman.id).map((p) => workPhotoDTO(p, `${base}/jobs/${job.id}/photos`)),
            }
          : null,
        start: won ? startFor(db, job, "tradesman", `${base}/jobs/${job.id}/calendar`) : null,
        review: won ? reviewSlot(db, job, "tradesman", tradesman.id) : null,
        cancel: won ? tradeCancel(db, job, tradesman.id) : null,
        // One letter of the customer's name, and how other tradesmen rated them: never who they are.
        customer: { initial: initialOf(job.customer_name), sleak: customerSummary(db, job), reviewsUrl: `${base}/jobs/${job.id}/customer-reviews` },
      };
    }),
  };
}

/** What the link shows before the PIN: enough to greet them, nothing more. */
export function tradeGate(tradesman: TradesmanRow, unlocked: boolean, now: number): TradeGate {
  const locked = tradesman.locked_until && tradesman.locked_until > now ? tradesman.locked_until : null;
  return {
    firstName: firstName(tradesman.name),
    businessName: tradesman.business_name,
    unlocked,
    lockedUntil: locked,
    attemptsLeft: attemptsLeft(tradesman),
  };
}

/* ------------------------------ a tradesman's account ------------------------------ */

/**
 * What sits behind a tradesman's account: their saved details, where to pay
 * them and what they are owed. The account number comes back masked whoever is
 * asking; the admin gets it in full from `tradePaymentView`.
 */
export function tradeAccountView(db: Db, tradesman: TradesmanRow, viewer: "tradesman" | "admin", secret: string): TradeAccountView {
  const account = accountForTradesman(db, tradesman.id);
  // A worker sees their own invoice deadline and processing progress only.
  const invoices = invoicesForTradesman(db, tradesman.id).map((invoice) => {
    if (!invoice.jobId || invoice.status === "paid") return invoice;
    const row = db.prepare("SELECT status_changed_at,work_submitted_at FROM jobs WHERE id=? AND status='completed'").get(invoice.jobId) as
      { status_changed_at: number; work_submitted_at: number | null } | undefined;
    const payout = db.prepare("SELECT status FROM trade_payouts WHERE invoice_id=? AND status IN ('scheduled','sending')").get(invoice.id);
    return {
      ...invoice,
      deadline: row?.status_changed_at ? row.status_changed_at + 14 * 86400000 : undefined,
      evidenceAt: row?.work_submitted_at ?? undefined,
      processing: !!payout,
    };
  });
  return {
    viewer,
    account: account ? { email: account.email, createdAt: account.created_at } : null,
    profile: profileDTO(tradesman),
    bank: bankView(tradesman, secret),
    stripe: stripeLinkView(tradesman),
    invoices,
    ...invoiceSums(invoices),
  };
}

/** The admin's view of the same, with the bank details in full so a payment can be made. */
export function tradePaymentView(db: Db, tradesman: TradesmanRow, secret: string): TradePaymentView {
  const invoices = invoicesForTradesman(db, tradesman.id);
  return { profile: profileDTO(tradesman), bank: bankAdminView(tradesman, secret), stripe: stripeLinkView(tradesman), invoices, ...invoiceSums(invoices) };
}

/* --------------------------------- customer --------------------------------- */

/** `base` is the API prefix that authorises this customer: their link's, or their account's. */
function customerJob(db: Db, job: JobRow, base: string, now: number): CustomerJob {
  const media = mediaByJob(db, [job.id]).get(job.id) ?? [];
  const quotes = quotesByJob(db, [job.id]).get(job.id) ?? [];
  const showPrices = job.show_prices === 1;

  // While the job is open they are shown each price that could still be accepted, with the margin
  // already in it, and nothing that says whose it is. Built field by field, like everything here.
  // What they can go on about whoever a price is from: a face, a tick and four figures. The photo is
  // served from under the price it belongs to, so nothing in its address says whose it is.
  // Until a price is accepted, the photo is a blurred copy and the name is one letter: `soft` says which is wanted.
  type Face = Pick<TradesmanRow, "id" | "name" | "business_name" | "photo_key" | "photo_updated_at" | "photo_checked_at" | "id_verified_at" | "bio_verified_at" | "pl_checked_at" | "pl_expires_on" | "pl_cover_pounds" | "pl_refused_reason">;
  const face = db.prepare("SELECT id, name, business_name, photo_key, photo_updated_at, photo_checked_at, id_verified_at, bio_verified_at, pl_checked_at, pl_expires_on, pl_cover_pounds, pl_refused_reason FROM tradesmen WHERE id = ?");
  // On an account, a price lives under its job (`/api/my/jobs/<id>/prices/…`); on a link, under the link.
  const priced = base === CUSTOMER_ACCOUNT_BASE ? `${base}/jobs/${job.id}` : base;
  const trust = (quoteId: string, tradesmanId: string, soft: boolean) => {
    const who = face.get(tradesmanId) as Face | undefined;
    // Their portfolio is under the price's address too, and only photos the admin has passed.
    return who ? trustOf(db, who, who.photo_key ? `${priced}/prices/${quoteId}/photo?v=${who.photo_updated_at ?? 0}${soft ? "&soft=1" : ""}` : null, now, soft, passedIds(db, who.id).map((id) => `${priced}/prices/${quoteId}/portfolio/${id}`), `${priced}/prices/${quoteId}/reviews`) : null;
  };
  const nobody = { photoUrl: null, photoSoft: false, initial: "", idVerified: false, bioVerified: false, insured: null, google: null, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: null };

  let options: PriceOption[] = [];
  if (showPrices && job.status === "open") {
    const marginOf = marginsOf(db);
    const numbers = optionNumbers(quotes);
    options = quotes
      .filter((q) => q.status === "submitted")
      .map((q) => ({
        id: q.id,
        number: numbers.get(q.id) ?? 0,
        ...(q.valid_until ? { validUntil: q.valid_until, expired: q.valid_until < ukDay(now) } : {}),
        pricePence: customerPriceOf(q, marginOf(q.tradesman_id)),
        startDate: q.start_date,
        durationText: withoutContactDetails(q.duration_text),
        includesMaterials: q.includes_materials === 1,
        scope: { included: q.scope_in, excluded: q.scope_out },
        version: q.revision,
        stale: q.asked_version !== job.scope_version,
        trust: trust(q.id, q.tradesman_id, true) ?? nobody,
      }))
      .sort((a, b) => a.number - b.number);
  }

  let awardedTo: string | null = null;
  let awardedTrust: CustomerJob["awardedTrust"] = null;
  let agreed: CustomerJob["agreed"] = null;
  let agreedScope: CustomerJob["agreedScope"] = null;
  if (job.awarded_quote_id && isWonStatus(job.status)) {
    const winner = db
      .prepare("SELECT t.name, t.business_name, q.customer_price_pence FROM quotes q JOIN tradesmen t ON t.id = q.tradesman_id WHERE q.id = ?")
      .get(job.awarded_quote_id) as { name: string; business_name: string; customer_price_pence: number | null } | undefined;
    if (winner) {
      awardedTo = winner.business_name || winner.name;
      const won = quotes.find((q) => q.id === job.awarded_quote_id);
      agreedScope = won ? { included: won.scope_in, excluded: won.scope_out, version: won.revision } : null;
      awardedTrust = won ? trust(won.id, won.tradesman_id, false) : null;
      // The figure is the one they said yes to (or the admin said yes to for them), never the admin's own running charge.
      agreed = { pricePence: showPrices ? winner.customer_price_pence : null, by: job.accepted_by === "customer" ? "customer" : "admin", at: job.accepted_at };
    }
  }

  // Where they stand with the boxes, and what is owed. The last day to cancel is only there while it means something:
  // they have agreed as a private customer, the day hasn't passed, and the work isn't finished.
  const theirs = customerAgreement(db, job);
  const lastDay = theirs && job.paying_as === "household" && job.accepted_at != null && job.status !== "completed" ? coolingOffEnds(job.accepted_at, COOLING_OFF_DAYS) : null;
  const terms: CustomerJob["terms"] = {
    pay: payTerms(db, now),
    payingAs: isPayingAs(job.paying_as) ? job.paying_as : null,
    toConfirm: customerToConfirm(db, job),
    agreedAt: theirs?.created_at ?? null,
    cancelBy: lastDay !== null && lastDay >= ukDay(now) ? lastDay : null,
  };
  return {
    ...common(job, media, base),
    role: "customer",
    review: reviewSlot(db, job, "customer"),
    cancel: customerCancel(db, job, now),
    lat: job.lat,
    lng: job.lng,
    approximate: false,
    addressLine: job.address_line,
    postcode: job.postcode,
    accessNotes: job.access_notes,
    quoteCount: quotes.filter((q) => q.status !== "withdrawn").length,
    pricesShown: showPrices,
    options,
    agreed,
    agreedScope,
    changes: (
      db.prepare("SELECT amount,reason,decided AS at FROM extras WHERE job_id=? AND quote_id=? AND decision='accept'").all(job.id, job.awarded_quote_id) as NonNullable<
        CustomerJob["changes"]
      >
    ).map(({ amount, reason, at }) => ({ amount, reason, at })),
    refunds: (db.prepare("SELECT amount,at FROM refunds WHERE job_id=?").all(job.id) as NonNullable<CustomerJob["refunds"]>).map(({ amount, at }) => ({ amount, at })),
    awardedTo,
    awardedTrust,
    terms,
    start: startFor(db, job, "customer", base === CUSTOMER_ACCOUNT_BASE ? `${base}/jobs/${job.id}/calendar` : `${base}/calendar`),
    notBefore: noWorkBefore(job, ukDay(now)),
    bill: !authorised(db, job) || caseOpen(db, job.id) ? null : customerBill(job, paymentsForJob(db, job.id), now, undefined, canPayEarly(db, job)),
  };
}

/**
 * Resolves a customer link to what its page should show. `viewer` is the
 * customer account signed in on this device, if there is one, so the page can
 * tell "you have an account, sign in" from "this is your account".
 */
export function customerLinkState(db: Db, link: LinkRow, now: number, viewer: AccountRow | null = null): CustomerLinkState {
  const status = linkStatus(link, now);
  if (status === "revoked") return { status: "revoked" };
  if (status === "expired") return { status: "expired", expiresAt: link.expires_at };
  if (status === "used") {
    const job = link.job_id ? getJob(db, link.job_id) : undefined;
    // The job was deleted after it was posted: nothing left for this link to show.
    if (!job) return { status: "revoked" };
    const account: LinkAccountState = !job.customer_account_id ? "none" : viewer && viewer.id === job.customer_account_id ? "signed_in" : "exists";
    return {
      status: "used",
      job: customerJob(db, job, `/api/c/${link.token}`, now),
      account,
      // The mobile a code would be texted to if they made an account, so the form can say where it will go. Failing that, whatever number they gave.
      prefill: { name: job.customer_name, phone: mobileOnFile(db, { jobId: job.id, linkId: link.id }) ?? job.customer_phone, email: job.customer_email },
    };
  }
  return {
    status: "active",
    expiresAt: link.expires_at,
    prefill: { name: link.customer_name, phone: link.customer_phone, email: link.customer_email },
    pending: pendingMedia(db, { linkId: link.id }).map((m) => mediaDTO(m, `/api/c/${link.token}`)),
  };
}

export function customerFeed(db: Db, link: LinkRow, now: number): CustomerFeed {
  const state = customerLinkState(db, link, now);
  return { role: "customer", now, jobs: state.status === "used" ? [state.job] : [] };
}

/** The API prefix a signed-in customer's own data is served from. */
export const CUSTOMER_ACCOUNT_BASE = "/api/my";

/** Every job on a customer's account, newest first. Archived ones are left out: to the customer they are over. */
export function customerAccountFeed(db: Db, account: AccountRow, now: number): CustomerFeed {
  const jobs = listJobs(db).filter((job) => job.customer_account_id === account.id && job.status !== "archived");
  return { role: "customer", now, jobs: jobs.map((job) => customerJob(db, job, CUSTOMER_ACCOUNT_BASE, now)) };
}

/** Photos a signed-in customer has uploaded for a job they haven't sent yet. */
export function customerAccountPending(db: Db, account: AccountRow): MediaDTO[] {
  return pendingMedia(db, { accountId: account.id }).map((m) => mediaDTO(m, CUSTOMER_ACCOUNT_BASE));
}

/** A job for the key that added it. Whoever holds one isn't the admin, so it says how the job is getting on and no more. */
export function apiJob(job: JobRow, externalId: string, media: MediaRow[]): ApiJobDTO {
  return {
    id: job.id,
    ref: job.ref,
    externalId,
    title: job.title,
    status: oneOf(JOB_STATUS_IDS, job.status, "open"),
    photos: media.filter((m) => m.kind === "image").length,
    videos: media.filter((m) => m.kind === "video").length,
    createdAt: job.created_at,
  };
}

function followupFor(db: Db, id: string) {
  const row = db.prepare("SELECT source,owner,action,due,lost FROM followups WHERE job_id=?").get(id) as import("@/lib/inbox").Followup | undefined;
  if (row) return { source: row.source, owner: row.owner, action: row.action, due: row.due, lost: row.lost };
}
// A room is scoped to a quote. A customer can only open their own visible offers.
// Support threads stay separate so that a trade never sees account or billing messages.
export type ChatActor = { role: import("@/lib/inbox").ChatRole; id: string };
export function inboxView(db: Db, actor: ChatActor, only?: string): import("@/lib/inbox").Room[] {
  const staff = actor.role === "staff",
    admin = actor.role === "admin",
    trade = actor.role === "trade";
  if (trade && waitingForSetup(db, actor.id)) return [];
  const viewer = actor.role + ":" + actor.id;
  const jobs = db
    .prepare(
      `SELECT j.* FROM jobs j WHERE (status!='archived' OR (? AND EXISTS(SELECT 1 FROM customer_payments cp WHERE cp.job_id=j.id AND cp.status='paid'))) AND (? IS NULL OR j.id=?) AND
   (? OR j.customer_account_id=? OR EXISTS(SELECT 1 FROM quotes q WHERE q.job_id=j.id AND q.tradesman_id=?) OR EXISTS(SELECT 1 FROM surveys s WHERE s.job_id=j.id AND s.tradesman_id=?))`,
    )
    .all(+admin, only ?? null, only ?? null, +(admin || staff), actor.role === "customer" ? actor.id : null, trade ? actor.id : null, trade ? actor.id : null) as JobRow[];
  const result: import("@/lib/inbox").Room[] = [];
  const history = db.prepare(
    `SELECT m.*,mr.reason AS report,coalesce(r.seen,0) seen,coalesce(l.until_at,0) until_at FROM messages m LEFT JOIN message_reports mr ON mr.message_id=m.id LEFT JOIN message_reads r ON r.viewer=? AND r.job_id=m.job_id AND r.channel=m.channel LEFT JOIN chat_limits l ON l.viewer=m.sender WHERE m.previous=0 AND m.job_id=? AND m.channel=? AND (m.blocked=0 OR ? OR m.sender=?) ORDER BY m.id DESC LIMIT 100`,
  );
  for (const j of jobs) {
    const channels: { channel: string; label: string; won: boolean }[] = [];
    if (!trade)
      channels.push({ channel: "desk", label: j.status === "archived" ? "Archived · refund record" : admin || staff ? "Customer support" : "Sleak Fix support", won: false });
    const offers = db.prepare("SELECT * FROM quotes WHERE job_id=?").all(j.id) as QuoteRow[];
    const numbers = optionNumbers(offers);
    for (const q of offers) {
      if (staff || j.status === "archived") continue;
      const won = j.awarded_quote_id === q.id && q.status === "accepted";
      if (trade && q.tradesman_id !== actor.id) continue;
      if (trade || admin)
        channels.push({
          channel: "help-" + q.id,
          label: admin ? "Trade support · " + (db.prepare("SELECT name FROM tradesmen WHERE id=?").get(q.tradesman_id) as { name: string }).name : "Sleak Fix support",
          won: false,
        });
      if (!won && !(j.status === "open" && q.status === "submitted" && j.show_prices)) {
        if (admin && db.prepare("SELECT 1 FROM messages WHERE job_id=? AND channel=? AND (blocked=1 OR id IN (SELECT message_id FROM message_reports))").get(j.id, q.id))
          channels.push({ channel: q.id, label: "Closed · review", won: false });
        continue;
      }
      const name = admin ? (db.prepare("SELECT name FROM tradesmen WHERE id=?").get(q.tradesman_id) as { name: string }).name : trade ? "Customer" : "Tradesperson";
      channels.push({ channel: q.id, label: name + (won ? " · Booked" : " · Quote " + numbers.get(q.id)), won });
    }
    if (!staff && j.status === "open")
      for (const s of db.prepare("SELECT id,tradesman_id FROM surveys WHERE job_id=?").all(j.id) as { id: string; tradesman_id: string }[]) {
        if (trade && s.tradesman_id !== actor.id) continue;
        if (trade || admin) channels.push({ channel: "help-" + s.id, label: admin ? "Trade support · survey " + s.id.slice(-5) : "Sleak Fix support", won: false });
        channels.push({ channel: s.id, label: "Survey request · " + s.id.slice(-5), won: false });
      }
    for (const room of channels) {
      const rows = history.all(viewer, j.id, room.channel, +admin, viewer) as {
        id: number;
        created_at: number;
        sender: string;
        body: string;
        report:string|null;
        blocked: number;
        seen: number;
        until_at: number;
      }[];
      const lines = rows
        .reverse()
        .map((r) => ({
          id: r.id,
          at: r.created_at,
          from: r.sender.split(":")[0] as import("@/lib/inbox").ChatLine["from"],
          body: r.body,
          mine: r.sender === viewer,
          blocked: !!r.blocked,
          ...(admin ? { report:r.report??undefined,restricted: r.until_at > Date.now() } : {}),
        }));
      const extra =
        !staff && room.channel === "desk"
          ? (db
              .prepare("SELECT id,amount,reason,base FROM extras WHERE job_id=? AND quote_id=? AND decision IS NULL AND base=? ORDER BY id DESC LIMIT 1")
              .get(j.id, j.awarded_quote_id, j.customer_price_pence) as import("@/lib/inbox").Room["extra"])
          : undefined;
      const costs = admin ? (db.prepare("SELECT labour,materials,other FROM job_costs WHERE job_id=?").get(j.id) as Record<string, number> | undefined) : undefined;
      const visit = room.won ? bookedVisit(j) : null;
      result.push({
        ...room,
        closed: j.status === "archived" || room.label === "Closed · review",
        followup: admin && room.channel === "desk" ? followupFor(db, j.id) : undefined,
        finished: room.channel === "desk" && j.status === "completed",
        acknowledged: room.channel === "desk" && !!db.prepare("SELECT 1 FROM handovers WHERE job_id=?").get(j.id),
        visit: visit ? { day: visit.day, time: visit.time } : undefined,
        job: j.id,
        title: j.title,
        ref: j.ref,
        lines,
        unread: rows.filter((r) => r.id > r.seen && r.sender !== viewer).length,
        held: !!db.prepare("SELECT 1 FROM chat_limits WHERE viewer=? AND until_at>?").get(viewer, Date.now()),
        issue: !trade && !!db.prepare("SELECT 1 FROM job_issues WHERE job_id=? AND resolved IS NULL").get(j.id),
        extra: extra && { id: extra.id, base: extra.base, reason: extra.reason, amount: extra.amount },
        costs: costs && [costs.labour, costs.materials, costs.other],
      });
    }
  }
  return result.sort((a, b) => (b.lines.at(-1)?.id ?? 0) - (a.lines.at(-1)?.id ?? 0));
}

export function staffView(db: Db) {
  return (db.prepare("SELECT id,name,role,region FROM staff WHERE active=1 ORDER BY name").all() as import("@/lib/operations").Operator[]).map((s) => ({
    id: s.id,
    name: s.name,
    role: s.role,
    region: s.region,
  }));
}

// The admin can follow the job across reassignments and closed offers. The active
// inbox deliberately has narrower membership. Never expose desk or trade support here.
export function adminHistory(db:Db,job:string,before=Number.MAX_SAFE_INTEGER):import("@/lib/inbox").HistoryPage {
  const rows=db.prepare(`SELECT m.id,m.created_at,m.sender,m.body,m.blocked,m.previous,m.channel,t.name,t.business_name
    FROM messages m LEFT JOIN quotes q ON q.job_id=m.job_id AND q.id=m.channel
    LEFT JOIN surveys s ON s.job_id=m.job_id AND s.id=m.channel
    LEFT JOIN tradesmen t ON t.id=coalesce(q.tradesman_id,s.tradesman_id)
    WHERE m.job_id=? AND m.channel!='desk' AND m.channel NOT LIKE 'help-%' AND m.id<?
    ORDER BY m.id DESC LIMIT 51`).all(job,before) as {
      id:number; created_at:number;sender:string;body:string;blocked:number;previous:number;channel:string;name:string|null;business_name:string|null
    }[];
  const entries=rows.slice(0,50).map(r=>{
    const from=r.sender.split(":")[0];
    const trade=r.business_name||r.name||"Former trade · "+r.channel.slice(-5);
    return {id:r.id,at:r.created_at,author:from==="trade"?trade:from==="customer"?"Customer":from==="system"?"Job update":"Sleak Fix",trade,body:r.body,system:from==="system",blocked:!!r.blocked,previousCustomer:!!r.previous};
  });
  return {entries,before:rows.length>50?entries[49].id:null};
}

import type { Figures, Operations, Operator, MoneyRow } from "@/lib/operations";
import { boardMoney } from "@/lib/job-pipelines";
import { addDays } from "@/lib/late";
import { safeUrl } from "./proofs";

function dispatchFor(db: Db, job: string) {
  const row = db
    .prepare("SELECT coalesce(c.name,'') AS crew, coalesce(c.van,'') AS van,s.minutes,s.travel FROM slots s LEFT JOIN crews c ON c.id=s.crew WHERE s.job=?")
    .get(job) as { crew: string; van: string; minutes: number; travel: number } | undefined;
  return row ? { crew: row.crew, van: row.van, minutes: row.minutes, travel: row.travel } : null;
}

// Staff receive a positive list of fields for their own queue, never the admin feed.
export function operationsView(db: Db, actor: Operator, now: number): Operations {
  const role = actor.role,
    admin = role === "admin",
    out: Operations = { role };
  if (role === "support") return out;
  if (admin || role === "verification") {
    out.checks = [];
    out.directory = [];
    out.qualifications = (
      db.prepare("SELECT trade,name,reference,expiry,passed,reviewer,at FROM qualifications ORDER BY at DESC").all() as NonNullable<Operations["qualifications"]>
    ).map(({ trade, name, reference, expiry, passed, reviewer, at }) => ({ trade, name, reference, expiry, passed: !!passed, reviewer, at, expired: expiry < ukDay(now) }));
    for (const t of db.prepare("SELECT * FROM tradesmen WHERE active=1").all() as import("./db").TradesmanRow[]) {
      out.directory.push({ id: t.id, name: t.business_name || t.name });
      const links = linksFor(db, t.id);
      for (const c of checksFor(db, t, now).filter((c) => c.state === "waiting")) {
        const link = links.find((l) => l.kind === c.what);
        out.checks.push({ id: t.id, name: t.business_name || t.name, kind: c.what, url: safeUrl(link?.url ?? ""), seen: c.seen });
      }
    }
    if (!admin) return out;
  }
  const jobs = adminFeed(db, now).jobs.filter((j) => role !== "regional" || j.outcode.toUpperCase() === actor.region);
  if (admin || role === "dispatch" || role === "regional") {
    const slots = jobs
      .filter((j) => ["open", "awarded", "in_progress"].includes(j.status))
      .map((j) => {
        const active = j.quotes.find((q) => q.id === j.awardedQuoteId)?.tradesman;
        const info = db.prepare("SELECT crew,minutes,travel FROM slots WHERE job=?").get(j.id) as { crew: string; minutes: number; travel: number } | undefined;
        return {
          job: j.id,
          title: j.title,
          ref: j.ref,
          town: j.town,
          status: j.status,
          trade: active?.id ?? "",
          crew: info?.crew ?? "",
          minutes: info?.minutes ?? 60,
          travel: info?.travel ?? 0,
          day: j.start?.on ?? "",
          time: j.start?.time ?? "",
          agreed: !!j.start?.agreed,
          quotes: j.quotes.filter((q) => q.status === "submitted").map((q) => ({ id: q.id, name: q.tradesman?.businessName || q.tradesman?.name || "Trade" })),
        };
      });
    const visible = (id: string) => role !== "regional" || slots.some((s) => s.trade === id);
    const trades = (db.prepare("SELECT id,name,business_name FROM tradesmen WHERE active=1 ORDER BY name").all() as { id: string; name: string; business_name: string }[])
      .filter((t) => visible(t.id))
      .map((t) => ({ id: t.id, name: t.business_name || t.name }));
    const crews = (db.prepare("SELECT id,trade,name,van FROM crews").all() as { id: string; trade: string; name: string; van: string }[])
      .filter((c) => visible(c.trade))
      .map(({ id, name, trade, van }) => ({ id, name, trade, van }));
    const holidays = (db.prepare("SELECT id,trade,crew,first,last FROM holidays").all() as { id: string; trade: string; crew: string; first: string; last: string }[])
      .filter((h) => visible(h.trade))
      .map(({ id, trade, crew, first, last }) => ({ id, trade, crew, first, last }));
    out.calendar = { slots, trades, crews, holidays };
  }
  if (admin || role === "finance") {
    out.money = jobs
      .filter((j) => !j.isDemo && (j.invoice || j.bill.asked || j.bill.paidPence))
      .map((j) => {
        const payments = (
          db
            .prepare("SELECT id,amount_pence AS amount FROM customer_payments WHERE job_id=? AND status='paid' AND method='card' AND payment_ref LIKE 'pi_%'")
            .all(j.id) as MoneyRow["payments"]
        ).map(({ id, amount }) => ({ id, amount }));
        const requests = (
          db.prepare("SELECT id,amount,reason,status,requester,provider,reconciliation FROM refund_requests WHERE job=? ORDER BY created DESC").all(j.id) as MoneyRow["requests"]
        ).map(({ id, amount, reason, status, requester, provider, reconciliation }) => ({ id, amount, reason, status, requester, provider, reconciliation }));
        return {
          id: j.id,
          ref: j.ref,
          title: j.title,
          received: j.bill.paidPence,
          refunded: j.refunded ?? 0,
          owed: j.invoice?.status === "due" ? j.invoice.totalPence : 0,
          paidTrade: j.invoice?.status === "paid" ? j.invoice.totalPence : 0,
          debt: j.bill.duePence,
          payments,
          requests,
        };
      });
    out.stats = businessFigures(db, jobs, now);
  }
  if (admin)
    out.audit = (db.prepare("SELECT actor,activity,subject,detail,at FROM ops_log ORDER BY id DESC LIMIT 150").all() as NonNullable<Operations["audit"]>).map(
      ({ actor, activity, subject, detail, at }) => ({ actor, activity, subject, detail, at }),
    );
  return out;
}
function emptyFigures(): Figures {
  return { jobs: 0, converted: 0, acquired: 0, revenue: 0, profit: 0, debt: 0, owed: 0, spend: 0, quoteHours: 0, quoted: 0, atRisk: 0, paid: 0 };
}
import { customersFrom } from "@/lib/person-jobs";
export function businessFigures(db: Db, jobs: import("@/lib/types").AdminJob[], now: number) {
  const groups: Record<string, Record<string, Figures>> = {};
  const group = (k: string, name: string) => ((groups[k] ??= Object.create(null))[name] ??= emptyFigures());
  const today = ukDay(now),
    week = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
  const summary = emptyFigures(),
    risks: string[] = [],
    upcoming: string[] = [];
  const totals = { today: 0, week: 0, month: 0 };
  function cash(at: number, n: number) {
    const d = ukDay(at);
    if (d > today) return;
    if (d === today) totals.today += n;
    if (d >= week) totals.week += n;
    if (d.slice(0, 7) === today.slice(0, 7)) totals.month += n;
    group("Cash by month", d.slice(0, 7)).paid += n;
  }
  // Attribute a customer once, to their earliest retained award, even across several jobs.
  const acquired = new Set<string>();
  for (const record of customersFrom(jobs.filter((j) => !j.isDemo && !!j.awardedQuoteId))) {
    const first = record.jobs.reduce((a, b) => ((a.acceptedAt ?? a.createdAt) < (b.acceptedAt ?? b.createdAt) ? a : b));
    acquired.add(first.id);
  }
  for (const j of jobs) {
    if (j.isDemo) continue;
    const m = boardMoney([j]),
      winner = j.quotes.find((q) => q.id === j.awardedQuoteId)?.tradesman;
    const first = Math.min(...j.quotes.map((q) => q.createdAt)),
      risk =
        j.status !== "archived" && (j.bill.daysLate > 0 || !!j.issueOpen || !!j.cancel || j.payout?.state === "failed" || (j.status === "open" && now - j.createdAt > 86400000));
    if (risk) risks.push(j.ref + " · " + j.title);
    if (m.owed)
      upcoming.push(
        j.ref +
          " · " +
          (winner?.businessName || winner?.name || "Supplier") +
          " · £" +
          (m.owed / 100).toFixed(2) +
          " · " +
          ukDay(j.payout?.dueAt ?? j.statusChangedAt + 14 * 86400000),
      );
    const buckets = [
      summary,
      group("Source", j.followup?.source || j.origin.keyName || j.origin.how),
      group("Trade", j.category),
      group("Area", j.town || j.outcode),
      group("Enquiries by month", ukDay(j.createdAt).slice(0, 7)),
    ];
    if (winner) buckets.push(group("Tradesperson", winner.businessName || winner.name));
    for (const b of buckets) {
      b.jobs++;
      b.converted += Number(!!j.awardedQuoteId);
      b.acquired += Number(acquired.has(j.id));
      b.atRisk += Number(risk);
      b.owed += m.owed;
      b.debt += m.outstanding;
      b.profit += m.gross;
      b.paid += j.bill.paidPence - (j.refunded ?? 0);
      if (j.status === "completed")
        b.revenue += Math.max(
          0,
          (j.bill.pricePence ?? 0) + j.bill.lateFeePence - Math.max(0, (j.refunded ?? 0) - Math.max(0, j.bill.paidPence - (j.bill.pricePence ?? 0) - j.bill.lateFeePence)),
        );
      if (Number.isFinite(first)) {
        b.quoteHours += Math.max(0, first - j.createdAt) / 3600000;
        b.quoted++;
      }
    }
  }
  for (const r of db
    .prepare(
      "SELECT p.paid_at AS at,p.amount_pence AS amount FROM customer_payments p JOIN jobs j ON j.id=p.job_id WHERE j.is_demo=0 AND p.status='paid' UNION ALL SELECT r.at,-r.amount FROM refunds r JOIN jobs j ON j.id=r.job_id WHERE j.is_demo=0",
    )
    .all() as { at: number; amount: number }[])
    cash(r.at, r.amount);
  for (const r of db.prepare("SELECT source,cost FROM ad_spend").all() as { source: string; cost: number }[]) {
    summary.spend += r.cost;
    group("Source", r.source).spend += r.cost;
  }
  return { groups, summary, risks, upcoming, ...totals };
}

import type { CaseFile, Review } from "@/lib/resolution";
export function caseView(db: Db, a: ChatActor, only?: string): CaseFile[] {
  if (a.role === "staff") {
    const queue = db
      .prepare("SELECT c.id,c.job,j.title,j.ref,c.owner,c.due,c.opened FROM cases c JOIN jobs j ON j.id=c.job WHERE c.closed IS NULL AND (? IS NULL OR c.id=?) ORDER BY c.due")
      .all(only ?? null, only ?? null) as CaseFile[];
    return queue.map(({ id, job, title, ref, owner, due, opened }) => ({ id, job, title, ref, owner, due, opened, closed: null, decision: "", outcome: "", notes: [] }));
  }
  const rows = db
    .prepare(
      `SELECT c.*,j.title,j.ref FROM cases c JOIN jobs j ON j.id=c.job LEFT JOIN quotes q ON q.id=c.quote WHERE (? IS NULL OR c.id=?) AND (? OR (c.customer=? AND j.customer_account_id=c.customer) OR q.tradesman_id=?) ORDER BY (c.closed IS NOT NULL),c.due`,
    )
    .all(only ?? null, only ?? null, +(a.role === "admin"), a.role === "customer" ? a.id : null, a.role === "trade" ? a.id : null) as CaseFile[];
  const agreements = a.role === "admin" ? agreementsByJob(db, [...new Set(rows.map((c) => c.job))]) : undefined;
  return rows.map((c) => {
    const notes = db
      .prepare("SELECT id,author,body,image IS NOT NULL photo,at FROM case_notes WHERE case_id=? AND (? OR author=? OR author='admin') ORDER BY at")
      .all(c.id, +(a.role === "admin"), a.role + ":" + a.id) as { id: string; author: string; body: string; photo: number; at: number }[];
    return {
      agreements: agreements?.get(c.job),
      id: c.id,
      job: c.job,
      title: c.title,
      ref: c.ref,
      owner: a.role === "trade" || a.role === "customer" ? "Sleak Fix" : c.owner,
      due: c.due,
      opened: c.opened,
      closed: c.closed,
      outcome: a.role === "trade" && c.outcome !== "Remedial work" ? "Case closed" : (c.outcome ?? ""),
      decision: a.role === "trade" ? "" : (c.decision ?? ""),
      notes: notes.map((n) => ({ id: n.id, by: n.author.split(":")[0], body: n.body, photo: !!n.photo, at: n.at })),
    };
  });
}
export function conductView(db: Db, a: ChatActor): Review[] {
  const rows = db
    .prepare(
      `SELECT s.*,coalesce(t.name,c.name,s.viewer) person FROM sanctions s LEFT JOIN tradesmen t ON s.viewer='trade:'||t.id LEFT JOIN accounts c ON s.viewer='customer:'||c.id WHERE ? OR s.viewer=? ORDER BY s.id DESC`,
    )
    .all(+(a.role === "admin"), a.role + ":" + a.id) as (Review & { until_at: number | null })[];
  return rows.map((s) => ({
    id: s.id,
    person: a.role === "admin" ? s.person : undefined,
    kind: s.kind,
    reason: s.reason,
    at: s.at,
    until: s.until_at,
    appeal: s.appeal ?? "",
    decision: s.decision ?? "",
    reviewed: s.reviewed,
  }));
}
