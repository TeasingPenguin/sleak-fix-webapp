import type { SetupItem } from "./setup";
import type { Scope } from "./scope";
import type {
  CategoryId,
  ContactMethodId,
  CustomerTypeId,
  JobStatus,
  PropertyTypeId,
  QuoteStatus,
  TimeframeId,
  VatMode,
} from "./categories";
import type { LateCharge } from "./late";
import type { PayingAs, PayTerms, Statement } from "./terms";

/**
 * Everything the browser is allowed to know, by role.
 *
 * These are the shapes the API returns. The server builds them per viewer in
 * `src/server/views.ts`, which is the one place that decides what a tradesman
 * or a customer may see. Nothing here is a database row.
 */

export type Role = "admin" | "tradesman" | "customer";

export type MediaDTO = {
  id: string;
  kind: "image" | "video";
  /** The full-size image, or the video file. */
  url: string;
  /** Small image for map pins and lists. For a video this is its poster frame. */
  thumbUrl: string | null;
  mime: string;
  width: number | null;
  height: number | null;
  /** Seconds, videos only. */
  duration: number | null;
};

export type TradesmanRef = {
  id: string;
  name: string;
  businessName: string;
  phone: string;
  trades: CategoryId[];
};

export type QuoteDTO = {
  validUntil?: string;
  id: string;
  jobId: string;
  amountPence: number;
  vatMode: VatMode;
  includesMaterials: boolean;
  /** `YYYY-MM-DD`, the earliest day they can start. */
  startDate: string | null;
  /** Free text such as "half a day". */
  durationText: string;
  note: string;
  /** What the price covers and what it doesn't. */
  scope: Scope;
  /** True when the customer has changed what they want since this price was sent, so it has to be checked. */
  stale: boolean;
  status: QuoteStatus;
  /** Whether the tradesman sent it themselves or the admin entered it for them. */
  submittedBy: "tradesman" | "admin";
  revision: number;
  createdAt: number;
  updatedAt: number;
  /** Only present for the admin, who is the only one who sees whose quote it is. */
  tradesman?: TradesmanRef;
};

/**
 * A price as the admin sees it: with what the tradesman is paid for it and what
 * the customer is shown. Nobody else is ever sent the two side by side.
 */
export type AdminQuoteDTO = QuoteDTO & {
  /** What the tradesman is paid, VAT and all. */
  costPence: number;
  /**
   * What the customer is shown for this price, or, once it has been accepted,
   * what they agreed to pay. Null only on a job awarded before figures were kept.
   */
  customerPricePence: number | null;
  /** True when the admin set that figure themselves; false while it follows the usual margin. */
  customerPriceSet: boolean;
  /** The margin this tradesman's prices follow: their own, or the usual one. */
  marginPercent: number;
  /** The number the customer knows it by: "Price 2". */
  optionNumber: number;
};

/* ------------------------------ a tradesman's profile ------------------------------ */

/** The three things a tradesman can point to as proof of who they are. */
export type LinkKind = "google" | "facebook" | "yell" | "company";

/** Something a search turned up, or a link or number read from what was typed when there is nothing to search. */
export type Found = {
  /** The service's own id for it, sent back when it is picked. Blank for a pasted Google link. */
  id: string;
  name: string;
  /** An address or a line of description, for telling two results apart. */
  detail: string;
  url: string;
  /** For a company: `active`, `dissolved` and so on. */
  status: string;
  /** Stars out of five. */
  rating: number | null;
  reviewCount: number | null;
  /** `YYYY-MM-DD`, the day a company was incorporated. */
  foundedOn: string | null;
  /** True when this was read from what they typed rather than found: it has no figures until the admin adds them. */
  typed: boolean;
  /** Where it is and which town that is in, when the service says. */
  lat?: number | null;
  lng?: number | null;
  town?: string;
};

/** One of a tradesman's proofs, as they and the admin see it. */
export type TradeLinkDTO = {
  kind: LinkKind;
  name: string;
  detail: string;
  url: string;
  status: string;
  rating: number | null;
  reviewCount: number | null;
  foundedOn: string | null;
  /** Whole years since `foundedOn`. */
  years: number | null;
  /** Whether the figures came from the service itself or were typed in by a person. */
  source: "lookup" | "typed";
  addedBy: "tradesman" | "admin";
  /** Whether the admin has confirmed it really is theirs. Customers are only shown checked ones. */
  checked: boolean;
  /** True when all there is so far is a name they typed: the admin has still to find the real thing. */
  toFind: boolean;
  /** The town the listing is in, when the service says. */
  town: string;
  fetchedAt: number | null;
  updatedAt: number;
};

/**
 * What a customer is shown about whoever a price is from: a face, a tick and
 * four figures, so they can weigh one price against another. Before the job
 * is theirs the face is a blurred copy and the name is its first letter, and
 * there is never a link or anything else that says who it is.
 */
export type TrustDTO = {
  photoUrl: string | null;
  /** True while that address serves the blurred copy, which is all a customer gets of the photo before the job is theirs. */
  photoSoft: boolean;
  /** The first letter of their name: all of it that a customer is shown before the job is theirs. Blank when there is no name. */
  initial: string;
  idVerified: boolean;
  /** Stripe has matched their ID to a live selfie: the purple tick. */
  bioVerified: boolean;
  /** Public liability insurance the admin has checked and that hasn't run out, with how much it covers in pounds when that is known. Null otherwise. */
  insured: { coverPounds: number | null } | null;
  google: { rating: number | null; reviews: number | null } | null;
  facebook: { rating: number | null; reviews: number | null } | null;
  yell: { rating: number | null; reviews: number | null } | null;
  /** Whole years as a registered company, for one that is still trading. */
  companyYears: number | null;
  /** Their portfolio: photos of their work the admin has passed, under the price's own address. */
  portfolio: string[];
  /** Their reviews from customers on Sleak Fix, and where to read them. */
  sleak: ReviewSummary | null;
  reviewsUrl: string | null;
};

/** Stars out of five, averaged, and how many reviews. */
export type ReviewSummary = { rating: number; reviews: number };

/** One review as anybody but its author reads it: no names, and words only once the admin has passed them. */
export type ReviewDTO = { id: string; rating: number; scores: Record<string, number>; comment: string | null; at: number };

/** The review a side can leave on a finished job, or has left. */
/** A customer's request to cancel, as they are shown it. `canAsk` is whether the button is there. */
export type CustomerCancel = { state: "none" | "pending" | "refused" | "cancelled"; canAsk: boolean; askedAt: number | null; likelyFine: boolean; note: string | null };
/** The tradesman is told the customer asked, and when: never why. */
export type TradeCancel = { askedAt: number };
/** The open request, with what the admin needs to check before deciding. */
export type AdminCancel = {
  askedAt: number;
  reason: string;
  facts: {
    daysSinceAccepted: number | null;
    within14: boolean;
    household: boolean;
    earlyStart: boolean | null;
    stage: string;
    visit: { day: string; time: string | null; passed: boolean } | null;
    workPhotos: number;
    workSubmitted: boolean;
    nothingStarted: boolean;
  };
};

export type ReviewSlot = {
  /** Whether it can be left now: the job is finished, both sides have signed it off, and it hasn't been left yet. */
  can: boolean;
  mine: (ReviewDTO & { commentState: "none" | "waiting" | "shown" | "hidden" }) | null;
};

/** What a tradesman is shown about the customer on a job: one letter of their name, and their reviews from other tradesmen. */
export type CustomerTrust = { initial: string; sleak: ReviewSummary | null; reviewsUrl: string };

/** A review on one job, for the admin, who passes or hides the words. */
export type AdminReview = { id: string; by: "customer" | "tradesman"; rating: number; scores: Record<string, number>; comment: string; commentState: "none" | "waiting" | "shown" | "hidden"; at: number };

/** One photo in a tradesman's portfolio, as they and the admin see it. */
export type PortfolioItem = { id: string; url: string; state: "waiting" | "yes" | "no"; reason: string; createdAt: number };

/** The things about a tradesman the admin says yes or no to. */
export type ProofWhat = "id" | "photo" | "insurance" | LinkKind;

/** A tradesman's public liability insurance, as they and the admin see it. */
export type InsuranceView = {
  insurer: string;
  /** How much it covers, in pounds. */
  coverPounds: number | null;
  /** `YYYY-MM-DD`, the last day it runs. */
  expiresOn: string | null;
  /** Whether a photo of the certificate has been sent. */
  hasDoc: boolean;
  /** Where the admin loads that photo from. Null for the tradesman, who is never sent it back. */
  docUrl: string | null;
  /** Whether the admin has checked it. Customers are only shown checked cover that is still running. */
  checked: boolean;
  expired: boolean;
  addedBy: "tradesman" | "admin" | null;
  /** Which version this is, sent back with a decision. */
  seen: number;
};

/** Where one of them stands. */
export type ProofCheck = {
  what: ProofWhat;
  /** Nothing there; there and not decided (or said yes to with nothing to show yet); yes; or no, to be done again. */
  state: "none" | "waiting" | "yes" | "no";
  /** What they were told, when it was no. */
  reason: string;
  /** Which version of it this is. A decision sends it back, so a yes can't land on something changed in the meantime. */
  seen: number;
};

/** A tradesman's profile as they, or the admin for them, fill it in. */
export type TradeProfileView = {
  checks: ProofCheck[];
  viewer: "tradesman" | "admin";
  photoUrl: string | null;
  /** Whether the admin has looked at the photo and passed it. Customers are only shown one that has been. */
  photoChecked: boolean;
  idVerified: boolean;
  idVerifiedAt: number | null;
  /** Where the pictures they have sent to have their ID checked have got to. */
  idCheck: IdCheckView;
  /** Their biometric ID check through Stripe: where it has got to. */
  bio: BioView;
  insurance: InsuranceView;
  links: TradeLinkDTO[];
  /** Which of them can really be searched. The rest are typed in, for the admin to check. */
  canSearch: Record<LinkKind, boolean>;
  /** Exactly what a customer sees of them at the moment. */
  shown: TrustDTO;
  /** Photos of their work, every one, with whether the admin has passed it. */
  portfolio: PortfolioItem[];
};

/** A biometric ID check through Stripe: their ID matched to a live selfie. */
export type BioView = {
  state: "none" | "started" | "processing" | "verified" | "failed";
  verifiedAt: number | null;
  /** Why the last one didn't pass, in plain words. */
  reason: string | null;
  /** Whether checks can be started at all on this copy. */
  available: boolean;
};

/* ------------------------------ checking somebody's ID ------------------------------ */

/** The two pictures a tradesman sends to have their ID checked: their passport or driving licence, and their own face. */
export type IdPart = "document" | "face";

/**
 * Where a tradesman's ID check stands, as they are told. It says which
 * pictures have been sent and never carries them: once sent, a picture can
 * only be opened by the admin, and is deleted when the admin has decided.
 */
export type IdCheckView = {
  /** Nothing sent; one of the two; both, waiting to be looked at; or sent back to be done again. */
  state: "none" | "part" | "ready" | "sent_back";
  /** When each picture was sent, or null when it hasn't been. */
  document: number | null;
  face: number | null;
  /** Why it was sent back, in the admin's words. */
  reason: string;
  /** When what has been sent is deleted if nobody has checked it by then. */
  keptUntil: number | null;
};

/** Where somebody is in the admin's list of IDs to check. `verified` is only there for the ones done lately. */
export type IdStage = "part" | "ready" | "sent_back" | "verified";

/** One tradesman in the admin's list of IDs to check. Only the admin is ever sent this. */
export type IdCheckDTO = {
  tradesmanId: string;
  urlKey: string;
  name: string;
  businessName: string;
  phone: string;
  trades: CategoryId[];
  town: string;
  /** Where to put them on the map, when it is known. */
  lat: number | null;
  lng: number | null;
  /** Their profile photo, to hold up against the other two. */
  photoUrl: string | null;
  stage: IdStage;
  /** When they reached that stage. */
  since: number;
  /** The two pictures' addresses, which only the admin's session can load. Null for one that hasn't been sent. */
  documentUrl: string | null;
  faceUrl: string | null;
  reason: string;
  keptUntil: number | null;
  isDemo: boolean;
};

/** Which outside services are connected. Shown to the admin, never the keys themselves. */
/** Whether videos are kept in R2, how many files have no backup yet, and how many have been waiting too long. */
export type StorageDTO = { on: boolean; waiting: number; stuck: number };

export type ConnectionsDTO = {
  /** The service texts go through, or null when the admin passes codes on by hand. */
  sms: string | null;
  email: string | null;
  /** True when what a channel goes through only reaches people it already has as contacts: anybody else's code still comes to the admin. */
  knownOnly: { sms: boolean; email: boolean };
  google: boolean;
  company: boolean;
  facebook: boolean;
  /** Whether customers can pay by card. */
  card: boolean;
};

/* ------------------------- agreements, payments and work photos ------------------------- */

/** One thing somebody agreed to, as the admin sees it: every sentence they ticked, as it was worded at the time. */
export type AgreementDTO = {
  id: string;
  party: "customer" | "tradesman";
  stage: "post" | "accept" | "book";
  /** "Accepted the price", "Booked it in". */
  what: string;
  /** The figure it was about: the customer's price, or the tradesman's. */
  amountPence: number | null;
  termsVersion: string;
  ticked: Statement[];
  /** What they were told beside the boxes: when to pay, what paying late costs, how cancelling works. */
  told: Statement[];
  /** How a customer said they were paying, in words. */
  payingAs: string | null;
  /** Whether a private customer asked for the work to start inside their 14 days. */
  earlyStart: boolean | null;
  /** How they were let in: `link`, `account` or `pin`. */
  via: string;
  at: number;
};

/** What a customer owes for a finished job, as they are shown it. Never how the figure is made up beyond a late charge. */
/** The business's own bank account, for a customer paying by transfer. */
export type TransferDetails = { name: string; accountNumber: string; sortCode: string; reference: string };

/** The day the work starts: suggested by one side (`yours` if it was the viewer), or agreed. `on` is null until somebody suggests one. */
export type StartDTO = {
  on: string | null;
  /** `HH:MM` in the UK. Null until suggested, or where only a day was agreed before there were times. */
  time: string | null;
  agreed: boolean;
  yours: boolean;
  /** Ways to save it to a calendar. Null until the tradesman has booked the job in and both have agreed. */
  calendar: { google: string; file: string } | null;
};

/** A text about a booked visit and what became of it, for the admin. */
export type VisitTextDTO = {
  party: "customer" | "tradesman";
  kind: "booked" | "hour" | "ten";
  status: "sending" | "sent" | "failed" | "unknown" | "limit" | "off" | "no_mobile";
  at: number;
};

export type CustomerBill = {
  /** Paying ahead of being asked: the job isn't finished, so nothing is due yet and nothing can be late. */
  early: boolean;
  /** What the job comes to. */
  pricePence: number;
  /** A charge for paying late, when one has been added. */
  lateFeePence: number;
  paidPence: number;
  /** What is left to pay. Nought when they aren't being asked for anything. */
  duePence: number;
  /** `YYYY-MM-DD`, the day it is due by. Null when nothing is being asked for. */
  dueOn: string | null;
  overdue: boolean;
  dueToday: boolean;
  /** Whether it can be paid by card here. */
  card: boolean;
  /** Whether Klarna is offered beside it. */
  klarna: boolean;
  /** Where to send a bank transfer. Null when nothing is owed. */
  transfer: TransferDetails | null;
  payments: { amountPence: number; paidAt: number; method: "card" | "manual" }[];
};

export type CustomerPaymentDTO = {
  id: string;
  method: "card" | "manual";
  status: "open" | "paid" | "expired" | "cancelled";
  amountPence: number;
  paidAt: number | null;
  ref: string;
  createdAt: number;
};

/** The same job's money as the admin sees it. */
export type AdminBill = {
  /** Whether the customer is being asked to pay on their page right now. */
  asked: boolean;
  askedAt: number | null;
  dueOn: string | null;
  /** What the admin is charging. Null when they have no figure for it. */
  pricePence: number | null;
  lateFeePence: number;
  lateFeeNote: string;
  paidPence: number;
  duePence: number;
  daysLate: number;
  /** What could be added for paying late as of today. Null when it isn't late. */
  suggested: LateCharge | null;
  /** Whether a card payment could be taken for this job. */
  card: boolean;
  payments: CustomerPaymentDTO[];
};

/** What a card payment's return page is told: where it has got to, and nothing about whose it is. */
export type PaidState = { status: "paid" | "open" | "expired" | "cancelled"; amountPence: number };

export type WorkPhase = "before" | "after";

/** A photo of the work, taken by the tradesman who did it. Sent to them and to the admin only. */
export type WorkPhotoDTO = {
  id: string;
  kind: "image" | "video";
  phase: WorkPhase;
  url: string;
  addedAt: number;
  addedBy: "tradesman" | "admin";
};

/* ----------------------------- making an account ----------------------------- */

/** A sign-up waiting for its two codes, as the browser that started it is told about it. */
export type SignupDTO = {
  id: string;
  /** Where the codes went, with most of each hidden. */
  email: string;
  phone: string;
  emailVerified: boolean;
  smsVerified: boolean;
  /** `sent` when a service delivered it; `manual` when the admin will pass it on. */
  emailDelivery: "sent" | "manual";
  smsDelivery: "sent" | "manual";
  expiresAt: number;
  /** When another code may be asked for, or null when there are no more to send. */
  resendAt: { email: number | null; sms: number | null };
  now: number;
};

/** The same sign-up as the admin sees it. A code is only present when it is theirs to pass on. */
export type PendingSignupDTO = {
  id: string;
  kind: "tradesman" | "customer";
  /** What they typed as their name (a tradesman's business, if they gave one). */
  name: string;
  /** Whose link the request came through, as the admin knows them: the tradesman's business, or the customer the link was made for. */
  linkName: string;
  /** The mobile the admin already has for that person, if any, and whether it is the one a code is being asked for. */
  phoneOnFile: string;
  phoneMatches: boolean;
  email: string;
  phone: string;
  emailVerified: boolean;
  smsVerified: boolean;
  emailCode: string | null;
  smsCode: string | null;
  emailDelivery: "sent" | "manual";
  smsDelivery: "sent" | "manual";
  createdAt: number;
  expiresAt: number;
  isDemo: boolean;
};

/**
 * One of the prices on a customer's own job, as they are shown it: what they
 * would pay and when the work could happen. It never says who the price is
 * from, what the tradesman is paid, or how the figure is made up.
 */
export type PriceOption = {
  expired?: boolean;
  validUntil?: string;
  /** Sent back when they accept it. */
  id: string;
  /** "Price 1", "Price 2": the order the prices came in, so a number stays put as more arrive. */
  number: number;
  pricePence: number;
  /** `YYYY-MM-DD`, the earliest day the work could start. */
  startDate: string | null;
  /** Free text such as "half a day". Blank if it looked like contact details. */
  durationText: string;
  includesMaterials: boolean;
  /** What the price covers and what it doesn't, and the version to send back when accepting it. */
  scope: Scope;
  version: number;
  /** True when they have changed what they want since, so it can't be accepted until its tradesman has checked it. */
  stale: boolean;
  /** What they can go on about whoever the price is from. */
  trust: TrustDTO;
};

type JobCommon = {
  id: string;
  ref: string;
  title: string;
  description: string;
  category: CategoryId;
  timeframe: TimeframeId;
  /** Whole pounds. Either end may be open. */
  budgetMin: number | null;
  budgetMax: number | null;
  propertyType: PropertyTypeId | null;
  status: JobStatus;
  createdAt: number;
  updatedAt: number;
  /** Where the pin goes for this viewer. */
  lat: number;
  lng: number;
  /** True when the pin has been deliberately moved off the real address. */
  approximate: boolean;
  /** e.g. "Chorlton, Manchester". */
  areaLabel: string;
  town: string;
  /** Outward half of the postcode, e.g. "M21". */
  outcode: string;
  media: MediaDTO[];
  /** What the customer wants done and left out, and which version of it this is. */
  scope: Scope;
  scopeVersion: number;
};

/** One press of "Text local trades", for the admin. */
export type OutreachDTO = {
  id: string;
  /** `expired`: nothing picked it up within the hour, so nothing will be sent. */
  status: "requested" | "sending" | "done" | "failed" | "expired";
  createdAt: number;
  /** The public page, while it works. */
  path: string | null;
  texts: { name: string; miles: number; status: "sending" | "sent" | "failed" | "opted_out" | "unsure" | "whatsapp" }[];
  /** Sent by the admin to one person, rather than found by Claude. */
  byAdmin: boolean;
};

/** All that anybody with a trade's public link is sent about a job: the kind of work, the town, a rough place and the pictures. */
/** A job on the public map. A video has no address of its own, only its poster frame. */
export type PublicMapJob = {
  id: string;
  category: CategoryId;
  title: string;
  blurb: string | null;
  town: string;
  lat: number;
  lng: number;
  postedAt: number;
  media: ({ id: string; kind: "image"; url: string; thumbUrl: string } | { id: string; kind: "video"; url: null; thumbUrl: string | null })[];
};

export type PublicJob = { category: CategoryId; town: string; lat: number; lng: number; media: MediaDTO[] };

export type AdminJob = JobCommon & {
  followup?: import("./inbox").Followup;
  refunded?: number;
  directCosts?: number;
  issueOpen?: boolean;
  role: "admin";
  /** Both sides' reviews of each other, once the job is finished. */
  reviews: AdminReview[];
  cancel: AdminCancel | null;
  customer: {
    name: string;
    phone: string;
    email: string;
    type: CustomerTypeId | null;
    preferredContact: ContactMethodId | null;
  };
  addressLine: string;
  postcode: string;
  accessNotes: string;
  adminNotes: string;
  /** Where tradesmen see the pin. */
  approxLat: number;
  approxLng: number;
  source: "admin" | "customer";
  /**
   * How the job got here, which says whether the customer wrote it themselves: through their link,
   * from their account, typed in by the admin, or posted by one of the team's tools through the API
   * (with that key's name, such as the one posting jobs from GoHighLevel). Jordan, 11 December 2026.
   */
  origin: { how: "link" | "account" | "admin" | "api"; keyName: string | null };
  linkId: string | null;
  /** The customer's tracking link token, when one exists. */
  linkToken: string | null;
  isDemo: boolean;
  awardedQuoteId: string | null;
  quotes: AdminQuoteDTO[];
  /** What the customer is being charged, in pence. The admin's own figure; nobody else is sent it. */
  customerPricePence: number | null;
  /** Whether the customer is shown the prices on this job and may accept one themselves. */
  showPrices: boolean;
  /** Who said yes to the accepted price, and when. Null until one is accepted. */
  acceptedBy: "customer" | "admin" | null;
  acceptedAt: number | null;
  /** Set when the customer has an account and this job is on it. */
  customerAccountId: string | null;
  /** What the tradesman is owed or has been paid for this job, once it has been finished. */
  invoice: InvoiceDTO | null;
  /** When the job last changed stage. */
  statusChangedAt: number;
  /** For an archived job, the status it had before. */
  archivedFrom: string | null;
  /** Done by the business itself: the Internal column, with no tradesman to pay (Jordan, 11 December 2026). */
  teamJob: boolean;
  internal: boolean;
  /** Paying the tradesman through Stripe Connect (payouts.ts; Jordan, 11 December 2026). Null when there's no invoice. Admin only. */
  payout: PayoutDTO | null;
  /** How the customer said they are paying, once they have. */
  payingAs: PayingAs | null;
  /** Everything either side has ticked on this job, oldest first. */
  agreements: AgreementDTO[];
  /** True when a price was accepted for the customer and they haven't ticked the boxes themselves yet. */
  customerToConfirm: boolean;
  /** True when the job was booked in for the tradesman and they haven't ticked theirs. */
  tradesmanToConfirm: boolean;
  /** `YYYY-MM-DD`: the first day work may start, while a private customer's 14 days to cancel are running and they haven't asked for it sooner. */
  notBefore: string | null;
  /** What the customer owes and has paid. */
  bill: AdminBill;
  /** The before and after photos whoever has the job has sent. */
  workPhotos: WorkPhotoDTO[];
  /** When the tradesman said they were all in. */
  workSubmittedAt: number | null;
  /** The day the work starts, as suggested or agreed, and by whom. */
  start: { on: string; time: string | null; agreed: boolean; by: "customer" | "tradesman" } | null;
  /** The texts about the visit as it stands. */
  visitTexts: VisitTextDTO[];
};

export type TradeJob = JobCommon & {
  dispatch?: { crew: string; van: string; minutes: number; travel: number } | null;
  role: "tradesman";
  myQuote: QuoteDTO | null;
  /** This tradesman's quote was the one accepted. */
  won: boolean;
  /** Straight-line miles from the tradesman's base, when they have one. */
  distanceMiles: number | null;
  /** Unlocked only once the job is theirs. */
  award: {
    addressLine: string;
    postcode: string;
    customerName: string;
    accessNotes: string;
  } | null;
  /** True when the job was booked in for them and they still have to tick the boxes themselves. */
  toAgree: boolean;
  /** `YYYY-MM-DD`: don't start before this day. Set while a private customer's 14 days to cancel are running. Only for the tradesman who has the job. */
  notBefore: string | null;
  /** Their own before and after photos of the work. Null unless the job is theirs. */
  work: { before: WorkPhotoDTO[]; after: WorkPhotoDTO[]; submittedAt: number | null } | null;
  /** The day the work starts. Null unless the job is theirs and not finished. */
  start: StartDTO | null;
  /** Their review of the customer, once the job is finished. Null unless the job is theirs. */
  review: ReviewSlot | null;
  cancel: TradeCancel | null;
  /** One letter of the customer's name and their reviews from other tradesmen. */
  customer: CustomerTrust;
};

export type CustomerJob = JobCommon & {
  changes?: { amount: number; reason: string; at: number }[];
  refunds?: { amount: number; at: number }[];
  role: "customer";
  /** Their review of the tradesman, once the job is finished. */
  review: ReviewSlot | null;
  cancel: CustomerCancel | null;
  addressLine: string;
  postcode: string;
  accessNotes: string;
  /** How many prices have come in. */
  quoteCount: number;
  /** Whether prices are shown to them on this job as they come in, for them to choose from. */
  pricesShown: boolean;
  /**
   * The prices they can choose from right now, each with the margin already in
   * it. Empty when none are in, when the job isn't open for prices, or when the
   * admin is handling prices themselves.
   */
  options: PriceOption[];
  /**
   * What was agreed, once a price has been accepted, and who pressed the
   * button. `pricePence` is null when there is no figure to show them.
   */
  agreed: { pricePence: number | null; by: "customer" | "admin"; at: number | null } | null;
  /** What the accepted price covers, and the version to send back when confirming it. */
  agreedScope: (Scope & { version: number }) | null;
  /** Business name of whoever got the job, once it's awarded. */
  awardedTo: string | null;
  /** The same tradesman's photo, tick and figures. */
  awardedTrust: TrustDTO | null;
  /** What the boxes they tick say, and where they stand with them. */
  terms: {
    /** The figures the wording quotes: how long to pay, and what paying late costs. */
    pay: PayTerms;
    /** How they said they are paying, once they have. */
    payingAs: PayingAs | null;
    /** True when a price was accepted for them and they haven't ticked the boxes themselves yet. */
    toConfirm: boolean;
    /** When they agreed, once they have. */
    agreedAt: number | null;
    /** `YYYY-MM-DD`: the last day a private customer can cancel on. Null once it has passed, or for a business. */
    cancelBy: string | null;
  };
  /** The day the work starts. Null until a price is accepted, and once the work is finished. */
  start: StartDTO | null;
  /** The first day it can start, while they are waiting out their 14 days. */
  notBefore: string | null;
  /** What they owe for the job and what they have paid. Null until they are asked for something. */
  bill: CustomerBill | null;
};

export type JobDTO = AdminJob | TradeJob | CustomerJob;

/* --------------------------------- invoices --------------------------------- */

export type InvoiceDTO = {
  deadline?: number;
  evidenceAt?: number;
  processing?: boolean;
  id: string;
  /** e.g. `INV-1001`. */
  number: string;
  status: "due" | "paid";
  /** Null if the job has since been deleted; the three fields after it are kept regardless. */
  jobId: string | null;
  jobRef: string;
  jobTitle: string;
  jobArea: string;
  /** The agreed price as the tradesman gave it. */
  amountPence: number;
  vatMode: VatMode;
  netPence: number;
  vatPence: number;
  /** What is actually paid. */
  totalPence: number;
  /** The tradesman's own invoice number, if they use one. */
  supplierRef: string;
  note: string;
  createdAt: number;
  paidAt: number | null;
  paidRef: string;
  /** How many before and after photos of the work its tradesman has sent. It isn't paid until there is one of each. */
  photos: { before: number; after: number };
  /** The invoice its tradesman sent: their own file, or one made here. `differs` when one made here has a total that isn't today's. */
  doc: { kind: "upload" | "made"; at: number; differs: boolean } | null;
  /** What its tradesman has to do before they can send one. Null when they can. Only worked out for them. */
  needs?: "finish" | "photos" | "submit" | null;
  /** Who it is owed to. Only present for the admin. */
  tradesman?: { id: string; name: string; businessName: string; hasBank: boolean; bankChecked: boolean };
};

/* --------------------------------- accounts --------------------------------- */

/** The signed-in account, as it is told about itself. */
export type MeDTO = {
  id: string;
  kind: "tradesman" | "customer";
  email: string;
  name: string;
  phone: string;
  /** Where this account lands after signing in. */
  home: string;
};

/** An account as the admin sees it. Never includes anything that could be used to sign in. */
export type AccountDTO = {
  id: string;
  kind: "tradesman" | "customer";
  email: string;
  name: string;
  phone: string;
  tradesman: { id: string; name: string; businessName: string; urlKey: string } | null;
  active: boolean;
  /** Set while sign-in is paused after too many wrong passwords. */
  lockedUntil: number | null;
  /** Set while a reset link is waiting to be used. */
  resetExpiresAt: number | null;
  /** Whether the email and the phone were each proved with a code. False for accounts made before codes. */
  verified: boolean;
  /** Jobs on a customer's account. */
  jobCount: number;
  createdAt: number;
  lastLoginAt: number | null;
  isDemo: boolean;
};

export type BankDetails = {
  accountName: string;
  /** `12-34-56`. */
  sortCode: string;
  /** Eight digits. */
  accountNumber: string;
};

/** A tradesman's own bank details as shown back to them: the account number is masked. */
export type BankView = {
  accountName: string;
  sortCode: string;
  accountNumberMasked: string;
  updatedAt: number;
  updatedBy: "tradesman" | "admin";
  /** Whether the admin has confirmed these with the tradesman. */
  checked: boolean;
};

/** The same details in full, which only the admin is sent, because they make the payment. */
export type BankAdminView = BankDetails & {
  updatedAt: number;
  updatedBy: "tradesman" | "admin";
  checkedAt: number | null;
};

/** The details a tradesman keeps on file. */
export type TradeProfileDTO = {
  name: string;
  businessName: string;
  phone: string;
  email: string;
  address: string;
  vatNumber: string;
  utr: string;
  basePostcode: string;
  baseLabel: string;
};

/** Everything in a tradesman's account: who they are, where to pay them, and what they're owed. */
export type TradeAccountView = {
  /** Who is looking: the tradesman signed in to their account, or the admin on their behalf. */
  viewer: "tradesman" | "admin";
  /** The sign-in itself. Null when the admin is looking at a tradesman who hasn't made one. */
  account: { email: string; createdAt: number } | null;
  profile: TradeProfileDTO;
  bank: BankView | null;
  /** Whether they have linked Stripe to be paid through it. */
  stripe: StripeLinkView;
  invoices: InvoiceDTO[];
  duePence: number;
  paidPence: number;
};

/**
 * A tradesman's Stripe link, for getting paid through Stripe Connect. `started`: an account was made and
 * Stripe hasn't yet said it can take transfers (they may still have details to give). No account id.
 */
export type StripeLinkView = { available: boolean; state: "none" | "started" | "ready" };

/**
 * A job's payout to its tradesman, as the admin sees it.
 * - `waiting`: nothing scheduled yet, and `reason` says what it is waiting for.
 * - `scheduled`: goes by itself at `dueAt` unless stopped. `stopped`: held by the admin.
 * - `sending`, `sent` (with `transferId`), `failed` (with `error`; `unclear` when it isn't known whether it went).
 * - `paid`: the invoice was paid another way. `reversed`: a sent payout the admin reversed in Stripe.
 */
export type PayoutDTO = {
  state: "waiting" | "scheduled" | "stopped" | "sending" | "sent" | "failed" | "paid" | "reversed";
  reason: string | null;
  dueAt: number | null;
  amountPence: number | null;
  transferId: string | null;
  error: string | null;
  unclear: boolean;
  /** Where the tradesman's Stripe link has got to. */
  linked: StripeLinkView["state"];
  /** Whether Stripe is connected at all. */
  available: boolean;
};

/** What the admin sees when they open a tradesman's payment details. */
export type TradePaymentView = {
  profile: TradeProfileDTO;
  bank: BankAdminView | null;
  stripe: StripeLinkView;
  invoices: InvoiceDTO[];
  duePence: number;
  paidPence: number;
};

/* ------------------------------ admin objects ------------------------------ */

export type LinkStatus = "active" | "used" | "expired" | "revoked";

export type CustomerLinkDTO = {
  id: string;
  token: string;
  status: LinkStatus;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  note: string;
  expiresAt: number;
  revokedAt: number | null;
  usedAt: number | null;
  createdAt: number;
  openCount: number;
  lastOpenedAt: number | null;
  job: { id: string; ref: string; title: string } | null;
  isDemo: boolean;
};

export type TradesmanDTO = {
  teamMember: boolean;
  id: string;
  /** A margin of their own (0 for the business's own work); null follows the usual one. */
  marginPercent: number | null;
  urlKey: string;
  name: string;
  businessName: string;
  phone: string;
  email: string;
  trades: CategoryId[];
  basePostcode: string;
  baseLabel: string;
  notes: string;
  active: boolean;
  /** The current PIN. Only ever sent to the admin. */
  pin: string;
  lockedUntil: number | null;
  failedAttempts: number;
  lastSeenAt: number | null;
  createdAt: number;
  quoteCount: number;
  wonCount: number;
  isDemo: boolean;
  /** Their account, if they have made one. */
  account: { id: string; email: string; active: boolean; lastLoginAt: number | null; createdAt: number } | null;
  /** Whether bank details are on file. The details themselves are fetched separately, when opened. */
  bank: { checked: boolean; updatedAt: number; updatedBy: "tradesman" | "admin" } | null;
  /** Owed on unpaid invoices, in pence. */
  duePence: number;
  paidPence: number;
  invoiceCount: number;
  /** Their photo, as the admin loads it. */
  photoUrl: string | null;
  /** False while a photo they added themselves is waiting for the admin to look at it. */
  photoChecked: boolean;
  /** The purple tick: Stripe matched their ID to a live selfie. */
  bioVerified: boolean;
  idVerified: boolean;
  idVerifiedBy: string | null;
  /** Their Google listing, Facebook page and company, checked or not. */
  links: TradeLinkDTO[];
  /** The town they are in: their Google listing's when that is known, otherwise their postcode's. Blank when neither is. */
  town: string;
  /** Every town they could be looked for under: the listing's and the postcode's can differ. */
  towns: string[];
  /** Where they go on the admin's map, and what put them there. Null when they have no listing and no postcode. */
  where: { lat: number; lng: number; from: "google" | "base" } | null;
  /** How far the pictures they have sent to have their ID checked have got, or null when there are none. */
  idStage: Exclude<IdStage, "verified"> | null;
  checks: ProofCheck[];
  insurance: InsuranceView;
};

export type ActivityDTO = {
  id: number;
  type: string;
  summary: string;
  jobId: string | null;
  createdAt: number;
};

/* ------------------------------ viewer payloads ------------------------------ */

export type AdminFeed = {
  role: "admin";
  jobs: AdminJob[];
  /** The usual margin: what goes on top of a tradesman's price to make the customer's, as a percentage. */
  marginPercent: number;
  /** How long customers have to pay, and what paying late costs. */
  payTerms: PayTerms;
  now: number;
};

/**
 * How whoever is looking at a tradesman's view got in: their PIN, their
 * account, or the admin previewing. Invoices and bank details need the account.
 */
export type TradeAccess = "pin" | "account" | "admin";

export type TradeFeed = {
  role: "tradesman";
  jobs: TradeJob[];
  me: {
    id: string;
    name: string;
    businessName: string;
    trades: CategoryId[];
    baseLabel: string;
    /** Their own contact details, used to fill in the form when they make an account. */
    phone: string;
    email: string;
    access: TradeAccess;
    /** Whether this tradesman has made an account, signed in to it here or not. */
    hasAccount: boolean;
    /** How many things on their profile the admin has asked them to do again. Only the number: what and why are behind their account. */
    redo: number;
    /** For somebody who signed themselves up: what they've added, and whether it's enough to see jobs. Null for anyone the admin added. */
    setup: { have: SetupItem[]; needed: number; done: boolean } | null;
    /** What they could still add to be trusted more, for a gentle nudge: only which kinds, never anything in them. */
    profileToAdd: ProfileNudge[];
  };
  now: number;
};

/** Things on a profile that make a customer trust a price more. */
export type ProfileNudge = "google" | "facebook" | "company" | "id" | "bio";

export type CustomerFeed = {
  role: "customer";
  jobs: CustomerJob[];
  now: number;
};

/** Where a customer link stands on accounts: nobody has made one, someone has, or it's signed in here. */
export type LinkAccountState = "none" | "exists" | "signed_in";

export type Feed = AdminFeed | TradeFeed | CustomerFeed;

/** What a tradesman's link shows before the PIN has been entered. */
export type TradeGate = {
  firstName: string;
  businessName: string;
  unlocked: boolean;
  lockedUntil: number | null;
  attemptsLeft: number;
};

/** What a customer link resolves to. */
export type CustomerLinkState =
  | {
      status: "active";
      expiresAt: number;
      prefill: { name: string; phone: string; email: string };
      /** Uploads already made through this link, so a refresh keeps them. */
      pending: MediaDTO[];
    }
  | {
      status: "used";
      job: CustomerJob;
      account: LinkAccountState;
      /** The customer's own details from the job, to fill in the form if they make an account. */
      prefill: { name: string; phone: string; email: string };
    }
  | { status: "expired"; expiresAt: number }
  | { status: "revoked" };

export type PostcodeResult = {
  postcode: string;
  outcode: string;
  lat: number;
  lng: number;
  town: string;
  areaLabel: string;
};

export type ApiError = {
  error: string;
  message: string;
  /** Field-level problems from validation, keyed by field name. */
  fields?: Record<string, string>;
  [extra: string]: unknown;
};

/** A key one of the team's tools adds jobs with, as the admin sees it. Never the key itself. */
export type ApiKeyDTO = { id: string; name: string; hint: string; createdAt: number; lastUsedAt: number | null; jobs: number };

/** A job as the key that added it is told about it: nothing about the customer, prices or tradesmen. */
export type ApiJobDTO = { id: string; ref: string; externalId: string; title: string; status: JobStatus; photos: number; videos: number; createdAt: number };
