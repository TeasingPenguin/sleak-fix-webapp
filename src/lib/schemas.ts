import { SCOPE_MAX } from "./scope";
import { isClockTime } from "./visit";
import { z } from "zod";
import {
  CATEGORY_IDS,
  CONTACT_METHOD_IDS,
  CUSTOMER_TYPE_IDS,
  JOB_STATUS_IDS,
  LINK_KIND_IDS,
  PROPERTY_TYPE_IDS,
  TIMEFRAME_IDS,
  VAT_MODE_IDS,
} from "./categories";
import { isPlausiblePhone, isUkMobile, normalisePostcode } from "./format";
import { SEND_BACK_IDS } from "./idcheck";
import { MAX_MARGIN_PERCENT, normaliseAccountNumber, normaliseSortCode } from "./money";
import { STAGE_IDS } from "./stages";
import { PAYING_AS_IDS } from "./terms";

/**
 * Validation shared by the forms and the API. The browser uses these for
 * instant feedback; the server runs the same schema again and never trusts
 * what it was sent.
 */

/** Jobs have to sit inside the British Isles, which also catches swapped lat/lng. */
export const UK_BOUNDS = { minLat: 49.8, maxLat: 60.95, minLng: -8.7, maxLng: 1.9 } as const;

export const LIMITS = {
  title: 90,
  description: 3000,
  note: 1000,
  maxImages: 12,
  maxVideos: 7,
  /** Videos in each half of a tradesman's before and after. */
  workVideosEach: 7,
  /** Photos are shrunk in the browser first, so this is generous. */
  imageBytes: 15 * 1024 * 1024,
  videoBytes: 700 * 1024 * 1024,
  /**
   * The most one request can carry. sleakfix.com sits behind Cloudflare, which turns away
   * any request over 100 MB, so a bigger video is sent in parts (`server/parts.ts`).
   */
  wholeBytes: 95 * 1024 * 1024,
  /** How much of a video the browser sends at a time: little enough to send again on a weak signal. */
  partBytes: 8 * 1024 * 1024,
  /** The biggest part the server takes. */
  partMaxBytes: 32 * 1024 * 1024,
  thumbBytes: 1024 * 1024,
  /** A profile photo is shrunk to a few hundred pixels before it is sent. */
  photoBytes: 3 * 1024 * 1024,
  /** £1 to £250,000. */
  quoteMinPence: 100,
  quoteMaxPence: 25_000_000,
  /** The most a customer can be charged: room for the biggest price with a margin on top. */
  chargeMaxPence: 100_000_000,
} as const;

const text = (max: number) => z.string().trim().max(max);

const optionalEmail = z
  .string()
  .trim()
  .max(160)
  .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), "That email doesn't look right");

const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .refine((v) => v === "" || isPlausiblePhone(v), "That phone number doesn't look right");

const optionalPostcode = z
  .string()
  .trim()
  .max(10)
  .refine((v) => v === "" || normalisePostcode(v) !== null, "That doesn't look like a UK postcode");

const budget = z.number().int().min(0).max(1_000_000).nullable();

/**
 * Which boxes somebody ticked, by id. Only ever ids: the sentences they stand
 * for are built on the server, so nothing typed into a request can change
 * what a person is recorded as having agreed to.
 */
const ticked = z.array(z.string().regex(/^[a-z]{2,20}$/)).max(12);

const jobFields = {
  title: z.string().trim().min(3, "Give the job a short title").max(LIMITS.title, "Keep the title under 90 characters"),
  description: text(LIMITS.description),
  category: z.enum(CATEGORY_IDS, "Pick the type of work"),
  timeframe: z.enum(TIMEFRAME_IDS, "Tell us how soon you need it"),
  budgetMin: budget,
  budgetMax: budget,
  propertyType: z.enum(PROPERTY_TYPE_IDS).nullable(),
  customerType: z.enum(CUSTOMER_TYPE_IDS).nullable(),
  accessNotes: text(600),
  /** What the customer wants done, and what they want left out. */
  scopeIn: text(SCOPE_MAX).optional(),
  scopeOut: text(SCOPE_MAX).optional(),
  customerName: text(80),
  customerPhone: optionalPhone,
  customerEmail: optionalEmail,
  preferredContact: z.enum(CONTACT_METHOD_IDS).nullable(),
  addressLine: text(160),
  postcode: optionalPostcode,
  town: text(80),
  areaLabel: text(120),
  lat: z
    .number("Set the job's location")
    .min(UK_BOUNDS.minLat, "That location is outside the UK")
    .max(UK_BOUNDS.maxLat, "That location is outside the UK"),
  lng: z
    .number("Set the job's location")
    .min(UK_BOUNDS.minLng, "That location is outside the UK")
    .max(UK_BOUNDS.maxLng, "That location is outside the UK"),
  mediaIds: z.array(z.string().min(1).max(40)).max(LIMITS.maxImages + LIMITS.maxVideos),
};

const budgetOrder = (v: { budgetMin: number | null; budgetMax: number | null }) =>
  v.budgetMin == null || v.budgetMax == null || v.budgetMin <= v.budgetMax;

const budgetIssue = { path: ["budgetMax"], message: "The top of the budget is lower than the bottom" };

/** What a customer sends through their link. They must leave a way to reach them. */
export const customerJobSchema = z
  .object({
    ...jobFields,
    description: z
      .string()
      .trim()
      .min(10, "Add a sentence or two so tradesmen know what's involved")
      .max(LIMITS.description),
    customerName: z.string().trim().min(2, "Tell us your name").max(80),
    customerPhone: z
      .string()
      .trim()
      .max(30)
      .refine(isPlausiblePhone, "Enter a phone number we can reach you on"),
    postcode: z
      .string()
      .trim()
      .max(10)
      .refine((v) => normalisePostcode(v) !== null, "Enter the postcode where the work is"),
    /** The box they tick to send it: what they've said is right, and the work is theirs to arrange. */
    agree: ticked.default([]),
  })
  .refine(budgetOrder, budgetIssue);

export type CustomerJobInput = z.infer<typeof customerJobSchema>;

const draftKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** What the admin sends when adding a job by hand. Customer details can come later. */
export const adminJobSchema = z
  .object({
    ...jobFields,
    adminNotes: text(2000),
    /** A new job starts live, or parked until the admin is ready to show it. */
    status: z.enum(["open", "paused"]),
    /** Ties this request to the photos uploaded while filling in the form. */
    draftKey,
  })
  .refine(budgetOrder, budgetIssue);


/**
 * What one of the team's tools sends to add a job. Anything it doesn't know is
 * refused, so a misspelt field is noticed instead of quietly lost.
 */
export const apiJobSchema = z
  .strictObject({
    /** Where the job came from, like `ghl:<message id>`. The same one never makes a second job. */
    externalId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{3,119}$/, "Give an externalId of 4 to 120 letters, numbers, and : . _ -"),
    title: jobFields.title,
    description: text(LIMITS.description).min(10, "Add a sentence or two so tradesmen know what's involved"),
    category: jobFields.category,
    timeframe: jobFields.timeframe.default("flexible"),
    budgetMin: budget.default(null),
    budgetMax: budget.default(null),
    propertyType: jobFields.propertyType.default(null),
    customerType: jobFields.customerType.default(null),
    accessNotes: jobFields.accessNotes.default(""),
    scopeIn: text(SCOPE_MAX).default(""),
    scopeOut: text(SCOPE_MAX).default(""),
    customerName: jobFields.customerName.default(""),
    customerPhone: optionalPhone.default(""),
    customerEmail: optionalEmail.default(""),
    preferredContact: jobFields.preferredContact.default(null),
    addressLine: jobFields.addressLine.default(""),
    /** Where the pin goes is looked up from this. */
    postcode: z.string().trim().max(10).refine((v) => normalisePostcode(v) !== null, "Enter the postcode where the work is"),
    adminNotes: text(2000).default(""),
    /** Hidden from tradesmen until the admin has looked, unless it says otherwise. */
    status: z.enum(["open", "paused"]).default("paused"),
    /** Which set of uploads `mediaIds` are from. */
    draft: draftKey.optional(),
    mediaIds: jobFields.mediaIds.default([]),
  })
  .refine(budgetOrder, budgetIssue)
  .refine((v) => v.mediaIds.length === 0 || v.draft !== undefined, { path: ["draft"], message: "Give the draft these files were uploaded with" });

export type ApiJobInput = z.infer<typeof apiJobSchema>;

export const apiKeySchema = z.object({ name: z.string().trim().min(2, "Say who or what it's for").max(60) });

/** What a customer is charged, in pence. */
const pence = z.number().int().min(0).max(LIMITS.chargeMaxPence);

/** A figure a customer is shown and can agree to: at least a pound. */
const customerPrice = z
  .number("Enter what the customer pays")
  .int("Enter what the customer pays in pounds and pence")
  .min(LIMITS.quoteMinPence, "Enter what the customer pays")
  .max(LIMITS.chargeMaxPence, "That looks too high. Check it and try again");

/** Edits are partial: only the fields present are changed. */
export const adminJobPatchSchema = z
  .object({
    ...jobFields,
    adminNotes: text(2000),
    status: z.enum(JOB_STATUS_IDS),
    /** What the customer is being charged. `null` clears it. */
    customerPricePence: pence.nullable(),
    /** Whether the customer is shown the prices on this job and may accept one. */
    showPrices: z.boolean(),
    /** Needed when `mediaIds` includes photos uploaded during this edit. */
    draftKey,
  })
  .partial();


export const quoteSchema = z.object({
  validUntil: z.iso.date().optional(),
  amountPence: z
    .number("Enter your price")
    .int("Enter your price in pounds and pence")
    .min(LIMITS.quoteMinPence, "Enter your price")
    .max(LIMITS.quoteMaxPence, "That price looks too high. Check it and try again"),
  vatMode: z.enum(VAT_MODE_IDS),
  includesMaterials: z.boolean(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")
    .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)), "Pick a real date")
    .nullable(),
  durationText: text(60),
  note: text(LIMITS.note),
  /** What the price covers and what it doesn't. A tradesman has to fill in the first (`submitQuote`). */
  scopeIn: text(SCOPE_MAX).default(""),
  scopeOut: text(SCOPE_MAX).default(""),
  /** The version of the customer's own lists they were looking at. */
  askedVersion: z.number().int().min(1).optional(),
});

/** A customer changing their lists, and the version they had open. */
export const scopeSchema = z.object({ scopeIn: text(SCOPE_MAX), scopeOut: text(SCOPE_MAX), seen: z.number().int().min(1) });

export type QuoteInput = z.infer<typeof quoteSchema>;

export const adminQuoteSchema = quoteSchema.extend({
  confirmSubcontract: z.boolean().optional(),
  tradesmanId: z.string().min(1, "Choose a tradesman"),
});

export const LINK_EXPIRY_CHOICES = [
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
  { hours: 336, label: "14 days" },
  { hours: 720, label: "30 days" },
] as const;

export const linkSchema = z.object({
  customerName: text(80),
  customerPhone: optionalPhone,
  customerEmail: optionalEmail,
  note: text(300),
  /** How long the link works for, between an hour and 90 days. */
  expiresInHours: z.number().int().min(1).max(24 * 90),
});

export type LinkInput = z.infer<typeof linkSchema>;

export const linkPatchSchema = z.object({
  action: z.enum(["revoke", "restore", "extend"]),
  /** For `extend`: hours added from now. */
  hours: z.number().int().min(1).max(24 * 90).optional(),
});

export const tradesmanSchema = z.object({
  name: z.string().trim().min(2, "Enter their name").max(80),
  businessName: text(100),
  phone: optionalPhone,
  email: optionalEmail,
  trades: z.array(z.enum(CATEGORY_IDS)).max(CATEGORY_IDS.length),
  basePostcode: optionalPostcode,
  notes: text(600),
  /** The readable half of their link. A random suffix is always added. */
  slug: z
    .string()
    .trim()
    .max(40)
    .regex(/^[a-z0-9]*(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes"),
});

/** A tradesman's trades, changed on their own. */
export const tradesSchema = tradesmanSchema.pick({ trades: true });


export const tradesmanPatchSchema = tradesmanSchema
  .omit({ slug: true })
  .extend({ active: z.boolean(), teamMember: z.boolean(), teamJobIds: z.array(z.string().min(1).max(100)).max(100), marginPercent: z.number("Enter the margin as a number").min(0, "A margin can't be less than nothing").max(MAX_MARGIN_PERCENT, "That margin looks too high").nullable() })
  .partial();

/** A tradesman's biometric ID check: start one, or ask what became of it. */
export const bioSchema = z.object({ action: z.enum(["start", "check"]) });

/** A tradesman linking Stripe to be paid through it (payouts.ts): start or carry on on Stripe's page, or ask where it has got to. */
export const stripeLinkSchema = z.object({ action: z.enum(["start", "check"]) });

/** The admin's buttons on a job's payout to its tradesman (payouts.ts). `now` also tries a failed one again. */
export const payoutSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stop") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("now"), withoutPhotos: z.boolean().optional() }),
  z.object({ action: z.literal("reversed") }),
]);

export const pinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, "Enter your 4-digit PIN"),
});

export const loginSchema = z.object({
  passcode: z.string().min(1, "Enter the passcode").max(200),
});

/* ------------------------------- moving jobs along ------------------------------- */

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)), "Pick a real date");

/** When a payment was made and what to look for on the statement. */
export const paymentSchema = z.object({
  /** `YYYY-MM-DD`. Today if left out. */
  paidOn: isoDay.optional(),
  ref: text(80),
  /** Paying a tradesman whose before and after photos aren't in, knowing they aren't. */
  withoutPhotos: z.boolean().optional(),
});

export type PaymentInput = z.infer<typeof paymentSchema>;

/** Moving a job to a stage of the board. */
/** What Claude can do with a request to text local trades. */
export const outreachActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("find"), query: z.string().trim().min(3).max(80) }),
  z.object({ action: z.literal("send"), placeIds: z.array(z.string().min(10).max(300)).max(10) }),
]);

/** The admin alerting one person about a job: one of their tradesmen by text or WhatsApp, or any number by WhatsApp. Never any words. */
export const directAlertSchema = z.discriminatedUnion("to", [
  z.object({ to: z.literal("tradesman"), tradesmanId: z.string().min(1).max(40), via: z.enum(["text", "whatsapp"]) }),
  z.object({ to: z.literal("number"), phone: z.string().trim().min(7).max(24), via: z.enum(["text", "whatsapp"]).default("whatsapp"), name: z.string().trim().max(60).optional() }),
]);

/** The admin's yes or no to one portfolio photo. */
export const portfolioDecisionSchema = z.object({ yes: z.boolean(), reason: z.string().max(300).optional() });

/** A review: stars for each thing rated, and words if they want. Which things are checked on the server. */
export const reviewSchema = z.object({ scores: z.record(z.string().max(20), z.number().int().min(1).max(5)), comment: z.string().max(600).optional() });
/** The admin showing a review's words, or hiding them. */
export const reviewWordsSchema = z.object({ show: z.boolean() });

export const moveSchema = z.object({
  to: z.enum(STAGE_IDS),
  /** Whose price to accept, when the move awards the job. */
  quoteId: z.string().min(1).max(40).optional(),
  /** What the customer has agreed to pay, when the move awards the job. Left out, it is that price's own figure. */
  customerPricePence: pence.optional(),
  payment: paymentSchema.optional(),
});

/** The admin accepting a price for the customer, as if agreed over the phone. */
export const awardSchema = z.object({
  quoteId: z.string().min(1).max(40),
  customerPricePence: pence.optional(),
});

/** The admin setting what the customer is shown for one price. `null` puts it back on the usual margin. */
export const customerPriceSchema = z.object({
  customerPricePence: customerPrice.nullable(),
});

/**
 * A customer accepting one of the prices on their job. They send back the
 * figure they were looking at, so a price that changed while their page was
 * open is never agreed to by accident.
 */
export const acceptPriceSchema = z.object({
  optionId: z.string().min(1).max(40),
  pricePence: customerPrice,
  /** How they are paying, and the boxes they ticked. Left out only by the admin accepting from their preview, who can't tick for anybody. */
  payingAs: z.enum(PAYING_AS_IDS, "Say how you're paying").optional(),
  agree: ticked.default([]),
  /** The version of the price whose scope they read. Left out only by the admin. */
  scopeSeen: z.number().int().min(1).optional(),
});

/** A customer ticking the boxes for a price that was accepted for them, at the figure they were shown. */
export const confirmTermsSchema = z.object({
  pricePence: customerPrice,
  payingAs: z.enum(PAYING_AS_IDS, "Say how you're paying"),
  agree: ticked,
  scopeSeen: z.number().int().min(1),
});

/**
 * What the admin can set: the usual margin (a percentage on top of what a
 * tradesman is paid), how many days customers have to pay, what a private
 * customer is charged above the base rate for paying late, and the base rate.
 * Only what is sent is changed.
 */
export const settingsSchema = z
  .object({
    marginPercent: z.number("Enter the margin as a number").min(0, "A margin can't be less than nothing").max(MAX_MARGIN_PERCENT, "That margin looks too high"),
    paymentDays: z.number("Enter a number of days").int("Enter a whole number of days").min(0).max(90, "That's a long time to wait. Check it and try again"),
    householdPercent: z.number("Enter a percentage").min(0).max(8, "That is more than a private customer can fairly be charged"),
    basePercent: z.number("Enter the base rate as a percentage").min(0).max(25, "Check the base rate and try again"),
  })
  .partial();

/** What the tradesman who has a job can do with it. `agree` is the boxes they ticked, for booking it in or agreeing afterwards. */
export const progressSchema = z.object({
  action: z.enum(["confirm", "hand_back", "finish", "agree", "submit_work"]),
  agree: ticked.optional(),
});

/** Suggesting a day and arrival time, or agreeing to the one on screen. */
export const startSchema = z.object({ action: z.enum(["suggest", "agree"]), startOn: isoDay, startTime: z.string().refine(isClockTime, "Choose a time") });

/** What the admin can do about a customer's bill. */
export const billSchema = z.discriminatedUnion("action", [
  /** Ask the customer to pay for a finished job, or stop asking. */
  z.object({ action: z.literal("ask") }),
  z.object({ action: z.literal("stop") }),
  /** Write down a transfer or cash that has come in. */
  z.object({
    action: z.literal("record"),
    amountPence: z.number("Enter how much they paid").int().min(1, "Enter how much they paid").max(LIMITS.chargeMaxPence, "That looks too high. Check it and try again"),
    paidOn: isoDay.optional(),
    ref: text(80),
  }),
  z.object({ action: z.literal("undo"), paymentId: z.string().regex(/^[A-Za-z0-9]{24,64}$/) }),
  /** Add a charge for paying late, or take it off with nought. */
  z.object({ action: z.literal("late_fee"), amountPence: pence, note: text(200).default("") }),
  /** How the customer is paying, when the admin knows better than what was ticked. */
  z.object({ action: z.literal("paying_as"), payingAs: z.enum(PAYING_AS_IDS) }),
]);

/** A tradesman's public liability insurance: who with, how much for (in pounds, optional) and the day it runs out. */
export const insuranceSchema = z.object({
  insurer: z.string().trim().min(2, "Enter who the insurance is with").max(100),
  coverPounds: z.number("Enter the cover in pounds").int("Enter the cover in whole pounds").min(1, "Enter the cover in pounds").max(50_000_000, "That looks too high. Check it and try again").nullable(),
  expiresOn: isoDay,
});

export const invoicePatchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pay"), payment: paymentSchema }),
  z.object({ action: z.literal("unpay") }),
  z.object({
    action: z.literal("update"),
    amountPence: z.number("Enter the amount").int().min(LIMITS.quoteMinPence, "Enter the amount").max(LIMITS.quoteMaxPence, "That amount looks too high").optional(),
    vatMode: z.enum(VAT_MODE_IDS).optional(),
    note: text(300).optional(),
    supplierRef: text(40).optional(),
  }),
]);

/** The one thing a tradesman can change on an invoice: their own number for it. */
export const invoiceRefSchema = z.object({
  supplierRef: text(40),
});

/* ----------------------------------- accounts ----------------------------------- */

export const PASSWORD_MIN = 8;

/** The passwords everybody tries first. Length does most of the work; this catches the rest. */
const COMMON_PASSWORDS = new Set([
  "password", "password1", "password12", "password123", "passw0rd", "12345678", "123456789", "1234567890", "87654321", "11111111", "00000000",
  "qwertyui", "qwertyuiop", "qwerty123", "asdfghjk", "asdfghjkl", "letmein1", "letmeinnow", "iloveyou", "iloveyou1", "welcome1", "welcome123",
  "football", "football1", "liverpool", "liverpool1", "everton1", "manchester", "arsenal1", "chelsea1", "sunshine", "princess", "monkey123",
  "abc12345", "abcd1234", "1q2w3e4r", "1qaz2wsx", "changeme", "plumber1", "builder1", "sleakfix", "tradesman",
]);

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Enter your email")
  .max(160)
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), "That email doesn't look right");

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(200, "That's too long")
  .refine((v) => !COMMON_PASSWORDS.has(v.toLowerCase()) && !/^(.)\1+$/.test(v), "That one is too easy to guess. Try three words together");

export const signInSchema = z.object({
  email: z.string().trim().min(1, "Enter your email").max(160),
  // Checked against what is stored, not against today's rules.
  password: z.string().min(1, "Enter your password").max(200),
  // Which of their accounts: one email can have a tradesman's and a customer's.
  kind: z.enum(["tradesman", "customer"]).optional(),
});

const requiredPhone = z
  .string()
  .trim()
  .max(30)
  .refine(isPlausiblePhone, "Enter a phone number we can reach you on");

/**
 * A mobile a code can be texted to. UK mobiles only, so the texting bill can't be run up on numbers abroad.
 * It may be left out: where there is already a mobile on file the code goes to that one, whatever is typed
 * here, and the server says so if there isn't and one is needed.
 */
const mobile = z
  .string()
  .trim()
  .max(30)
  .refine((v) => v === "" || isUkMobile(v), "Enter a UK mobile number we can text a code to")
  .default("");

/** A tradesman turning their link and PIN into an account. The details are filled in from what the admin has. */
export const tradeSignUpSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(2, "Enter your name").max(80),
  businessName: text(100),
  phone: mobile,
});

/** A customer turning the link they posted a job through into an account. */
export const customerSignUpSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(2, "Tell us your name").max(80),
  phone: mobile,
});

const sixDigits = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ""))
  .refine((v) => /^\d{6}$/.test(v), "A code is six digits");

/** The codes that finish making an account. Either can be sent by itself; the account is made once both are right. */
export const verifySchema = z.object({
  signupId: z.string().regex(/^[A-Za-z0-9]{24,64}$/),
  emailCode: sixDigits.optional(),
  smsCode: sixDigits.optional(),
});

export const resendSchema = z.object({
  signupId: z.string().regex(/^[A-Za-z0-9]{24,64}$/),
  channel: z.enum(["email", "sms"]),
});

/* ------------------------------ a tradesman's profile ------------------------------ */

/** Picking a search result, or (where nothing can be searched) the link or number typed in. Only ever an id or an address: figures are read from the service. */
export const linkPickSchema = z.object({
  pick: z.string().trim().min(2, "Search for it, then pick it from the list").max(500),
});

const stars = z.number("Enter the stars as a number, like 4.8").min(0, "Stars go from 0 to 5").max(5, "Stars go from 0 to 5");

/** Stars and reviews typed in by the tradesman, for the admin to approve. */
export const ownFiguresSchema = z.object({
  rating: stars.nullable(),
  reviewCount: z.number("Enter how many reviews").int("Enter a whole number").min(0).max(1_000_000).nullable(),
  seen: z.number().int().min(0),
});

/** What only the admin can do to a tradesman's profile: vouch for a link, type its figures, tick their ID. */
export const profileAdminSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("check"), kind: z.enum(LINK_KIND_IDS), checked: z.boolean() }),
  z.object({
    action: z.literal("figures"),
    kind: z.enum(LINK_KIND_IDS),
    rating: stars.nullable().optional(),
    reviewCount: z.number("Enter how many reviews").int("Enter a whole number").min(0).max(1_000_000).nullable().optional(),
    foundedOn: isoDay.nullable().optional(),
    /** Which version of the link was on screen, so figures can't vouch for one changed since. */
    seen: z.number().int().min(0).optional(),
  }),
  z.object({ action: z.literal("id"), verified: z.boolean() }),
  /** Takes the purple tick away. There is no way to give it: only Stripe's answer can. */
  z.object({ action: z.literal("bio-clear") }),
  z.object({ action: z.literal("photo"), checked: z.boolean() }),
  z.object({ action: z.literal("decide"), what: z.enum(["id", "photo", "insurance", ...LINK_KIND_IDS]), decision: z.enum(["yes", "no", "clear"]), seen: z.number().int().min(0) }),
]);

/** The admin's decision on the two pictures somebody sent to have their ID checked. */
export const idDecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("verify") }),
  z.object({ decision: z.literal("send_back"), reason: z.enum(SEND_BACK_IDS, "Say why it's going back"), note: text(240).optional() }),
]);

export const passwordChangeSchema = z.object({
  current: z.string().min(1, "Enter your current password").max(200),
  next: passwordSchema,
});

export const resetSchema = z.object({
  token: z.string().min(24).max(64),
  password: passwordSchema,
});

export const customerProfileSchema = z.object({
  name: z.string().trim().min(2, "Tell us your name").max(80),
  phone: requiredPhone,
});

/** The details a tradesman keeps on file. Everything but their name can be left blank. */
export const tradeProfileSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  businessName: text(100),
  phone: optionalPhone,
  email: optionalEmail,
  address: text(300),
  vatNumber: z
    .string()
    .trim()
    .max(20)
    .transform((v) => v.replace(/\s+/g, "").toUpperCase())
    .refine((v) => v === "" || /^(GB)?(\d{9}|\d{12})$/.test(v), "A VAT number is GB followed by 9 digits"),
  utr: z
    .string()
    .trim()
    .max(20)
    .transform((v) => v.replace(/\s+/g, ""))
    .refine((v) => v === "" || /^\d{10}$/.test(v), "A UTR is 10 digits"),
  basePostcode: optionalPostcode,
});


/** UK bank details. Tidied into one shape here so they are stored the same however they were typed. */
export const bankSchema = z.object({
  accountName: z.string().trim().min(2, "Enter the name on the account").max(70),
  sortCode: z
    .string()
    .trim()
    .max(12)
    .refine((v) => normaliseSortCode(v) !== null, "A sort code is 6 digits")
    .transform((v) => normaliseSortCode(v) as string),
  accountNumber: z
    .string()
    .trim()
    .max(12)
    .refine((v) => normaliseAccountNumber(v) !== null, "An account number is 8 digits")
    .transform((v) => normaliseAccountNumber(v) as string),
});


/** Flattens a zod error into `{ field: message }` for showing next to inputs. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? String(issue.path[0]) : "_";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** A customer asking to cancel. Why is optional, and only the admin reads it. */
export const cancelRequestSchema = z.object({ reason: z.string().max(500).optional() });
/** The admin's decision on a request to cancel. A refusal says why. */
export const cancelDecisionSchema = z.object({ cancel: z.boolean(), note: z.string().max(500).optional() });

/** Signing up from the home page, with no link. Both kinds need the two codes, like any other account. */
export const registerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tradesman"),
    email: emailSchema,
    password: passwordSchema,
    name: z.string().trim().min(2, "Enter your name").max(80),
    businessName: text(100),
    phone: mobile,
    trades: z.array(z.enum(CATEGORY_IDS)).min(1, "Pick at least one trade").max(CATEGORY_IDS.length),
    basePostcode: z.string().trim().min(5, "Enter the postcode you work from").max(10),
  }),
  z.object({
    kind: z.literal("customer"),
    email: emailSchema,
    password: passwordSchema,
    name: z.string().trim().min(2, "Tell us your name").max(80),
    phone: mobile,
  }),
]);
