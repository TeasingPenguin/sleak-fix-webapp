import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { customerJobSchema, type CustomerJobInput, type QuoteInput } from "@/lib/schemas";
import { ACCEPT_IDS, BOOK_IDS } from "@/lib/terms";
import type { Signer } from "@/server/agreements";
import { createAccount } from "@/server/accounts";
import { hashPassword } from "@/server/crypto";
import { openDatabase, type Db, type JobRow, type LinkRow, type QuoteRow, type TradesmanRow } from "@/server/db";
import { createJob, requireJob, type JobData } from "@/server/jobs";
import { createLink, getLink, submitJobViaLink } from "@/server/links";
import { awardQuote, submitQuote } from "@/server/quotes";
import { createTradesman } from "@/server/tradesmen";
import { addWorkPhoto } from "@/server/workphotos";

export const SECRET = "unit-test-secret-do-not-use-anywhere-else";
export const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function makeDb(): Db {
  return openDatabase(":memory:");
}

export function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "sleakfix-test-"));
}

export const JOB: JobData = {
  title: "Leak under the kitchen sink",
  description: "Water dripping from the waste pipe whenever the tap runs.",
  category: "plumbing",
  timeframe: "emergency",
  budgetMin: null,
  budgetMax: 150,
  propertyType: "house",
  customerType: "owner",
  accessNotes: "Key safe code is BLUEBIRD",
  adminNotes: "Customer is a friend of the family",
  customerName: "Priya Shah",
  customerPhone: "07700 900163",
  customerEmail: "priya.shah@example.com",
  preferredContact: "whatsapp",
  addressLine: "41 Demo Street",
  postcode: "M21 9FU",
  town: "Manchester",
  areaLabel: "Chorlton, Manchester",
  lat: 53.438369,
  lng: -2.287706,
};

export function addJob(db: Db, overrides: Partial<JobData> = {}) {
  return createJob(db, { ...JOB, ...overrides }, { now: NOW, secret: SECRET, source: "admin" });
}

export function addTradesman(db: Db, name = "Dan Hartley", businessName = "Hartley Plumbing") {
  return createTradesman(
    db,
    { name, businessName, phone: "07700 900211", email: "", trades: ["plumbing"], notes: "", slug: "", base: null },
    NOW,
    SECRET,
  );
}

export const QUOTE = {
  amountPence: 9500,
  vatMode: "none" as const,
  includesMaterials: true,
  startDate: "2026-11-30",
  durationText: "About an hour",
  note: "Parts on the van",
  scopeIn: "The work described",
  scopeOut: "Decorating",
  askedVersion: 1,
};

/** What a customer sends from the job form. */
export const CUSTOMER_INPUT: CustomerJobInput = customerJobSchema.parse({
  title: JOB.title,
  description: JOB.description,
  category: "plumbing",
  timeframe: "emergency",
  budgetMin: null,
  budgetMax: 150,
  propertyType: "house",
  customerType: "owner",
  accessNotes: "",
  customerName: "Priya Shah",
  customerPhone: "07700 900163",
  customerEmail: "",
  preferredContact: "phone",
  addressLine: "41 Demo Street",
  postcode: "M21 9FU",
  town: "Manchester",
  areaLabel: "Chorlton, Manchester",
  lat: JOB.lat,
  lng: JOB.lng,
  mediaIds: [],
});

/** A customer link with a job already posted through it. */
export function usedLink(db: Db, customerName = "Priya Shah") {
  const made = createLink(db, { customerName, customerPhone: "07700 900163", customerEmail: "", note: "", expiresInHours: 24 }, NOW);
  const job = submitJobViaLink(db, made.id, { ...CUSTOMER_INPUT, customerName }, NOW, SECRET);
  // Read the link again: it now points at the job.
  return { link: getLink(db, made.id) as LinkRow, job };
}

export function addQuote(db: Db, job: JobRow, tradesman: TradesmanRow, overrides: Partial<QuoteInput> = {}): QuoteRow {
  return submitQuote(db, { job, tradesman, input: { ...QUOTE, ...overrides }, by: "tradesman" }, NOW);
}

/** A job with one price on it, accepted: the starting point for everything that happens after an award. */
export function awardedJob(db: Db, overrides: Partial<QuoteInput> = {}) {
  const tradesman = addTradesman(db).row;
  const open = addJob(db);
  const quote = addQuote(db, open, tradesman, overrides);
  awardQuote(db, open.id, quote.id, NOW);
  return { job: requireJob(db, open.id), tradesman, quote };
}

/** How somebody who ticks a box is written down: let in by their link, their account or their PIN, from an address. */
export const SIGNER: Signer = { via: "link", address: "203.0.113.9", agent: "unit test" };
/** A tradesman's five ticks, as they send them when they book a job in. */
export const BOOKED = { ticked: [...BOOK_IDS], signer: { ...SIGNER, via: "pin" as const } };
/** What a private customer sends when they accept a price: their three ticks, and that they would rather wait out their 14 days. */
export const ACCEPTED = { payingAs: "household" as const, ticked: [...ACCEPT_IDS, "wait"] };

/** A before and an after photo of the work, which is what a tradesman needs on a job before they are paid for it. */
export function addWorkPhotos(db: Db, job: JobRow, tradesman: TradesmanRow): void {
  for (const phase of ["before", "after"] as const) addWorkPhoto(db, job, tradesman, { phase, mime: "image/jpeg", fileKey: `2026-11/${phase}-${job.id}.work.jpg`, bytes: 1234 }, "tradesman", NOW);
}

export const PASSWORD = "three green vans";

/**
 * An account for a tradesman, made with a deliberately cheap password hash so
 * tests that sign in over and over stay quick. The real cost is exercised by
 * the tests that go through `createTradesmanAccount` and `setPassword`.
 */
export async function quickAccount(db: Db, tradesman: TradesmanRow, email = "dan@example.com") {
  const passwordHash = await hashPassword(PASSWORD, { logN: 10, r: 8, p: 1 });
  return createAccount(db, { kind: "tradesman", email, passwordHash, name: tradesman.name, phone: tradesman.phone, tradesmanId: tradesman.id }, NOW);
}
