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
import { adminBill, canPayEarly, customerBill, paymentsByJob, paymentsForJob } from "./payments";
import { payoutsByInvoice, payoutsFrom, payoutView, stripeLinkView } from "./payouts";
import { checksFor, linksFor, setupOf, trustOf, waitingForSetup } from "./proofs";
import { idCheckView } from "./idchecks";
import { costOf, customerPriceOf, quotesByJob } from "./quotes";
import { marginPercent, marginsOf, payTerms } from "./settings";
import { mobileOnFile } from "./signups";
import { attemptsLeft, bankAdminView, bankView, parseTrades, profileDTO } from "./tradesmen";
import { visitTextsFor } from "./visits";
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
  const invoices = invoicesForTradesman(db, tradesman.id);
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
    awardedTo,
    awardedTrust,
    terms,
    start: startFor(db, job, "customer", base === CUSTOMER_ACCOUNT_BASE ? `${base}/jobs/${job.id}/calendar` : `${base}/calendar`),
    notBefore: noWorkBefore(job, ukDay(now)),
    bill: customerBill(job, paymentsForJob(db, job.id), now, undefined, canPayEarly(db, job)),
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
