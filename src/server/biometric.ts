import type { BioCheckRow, Db, TradesmanRow } from "./db";
import { AppError, badRequest, conflict } from "./errors";
import { logEvent } from "./events";
import { rateTake } from "./guard";
import { newId } from "./ids";
import { call, StripeFailed, type Fetcher } from "./stripe";

/**
 * A biometric ID check through Stripe Identity (Jordan, 10 December 2026).
 *
 * The tradesman is sent to a page Stripe hosts, photographs their passport,
 * driving licence or ID card, and takes a live selfie that Stripe matches to
 * it. Nothing of that reaches this app: Stripe keeps the pictures, and all
 * that is kept here is which check it was and what became of it.
 *
 * Coming back from Stripe proves nothing, just as arriving at `/paid/<id>`
 * proves nothing for a payment. The one thing that gives the purple tick is
 * `syncBioCheck` reading the check back from Stripe and finding it `verified`.
 *
 * Each finished check costs money, so starting one is limited per tradesman
 * and per day, counted before Stripe is asked. Only the tradesman can start
 * one (it needs their face); the admin can only take the tick away.
 */

type Env = Record<string, string | undefined>;

/** Checks one tradesman can start in a day. Starting is free; it's a finished check that costs. */
export const BIO_STARTS_EACH = 3;
/** Checks everybody together can start in a day: a ceiling on what a bad day could cost. */
export const BIO_STARTS_A_DAY = 40;
/** How often the same check is asked about, at most. */
const ASK_GAP_MS = 15_000;
const DAY = 24 * 60 * 60_000;

const SESSION = /^vs_[A-Za-z0-9_]{8,200}$/;
/** Where Stripe's own verification pages live. Anything else handed back is refused: it is where a tradesman is about to show their passport. */
export const verifyOrigin = (env: Env): string => (env.STRIPE_VERIFY_ORIGIN?.trim() || "https://verify.stripe.com").replace(/\/+$/, "");

export type BioState = "none" | "started" | "processing" | "verified" | "failed";

/** What Stripe's reasons for a failed check mean, in words a tradesman can act on. */
const REASONS: Record<string, string> = {
  consent_declined: "You didn't agree to the check on Stripe's page.",
  device_not_supported: "That device couldn't take the photos. Try again on a phone with a camera.",
  abandoned: "The check wasn't finished. Start again when you're ready.",
  under_supported_age: "The check couldn't be done for your age.",
  country_not_supported: "That document's country isn't supported. Try a passport.",
  document_expired: "That document has run out. Use one that's still in date.",
  document_type_not_supported: "That kind of document isn't accepted. Use a passport, driving licence or ID card.",
  document_unverified_other: "Stripe couldn't read or confirm your document. Try again in good light, with the whole document in the photo.",
  selfie_document_missing_photo: "Your document's photo couldn't be found. Try a passport or photocard licence.",
  selfie_face_mismatch: "Your selfie didn't match the photo on your document. Try again in good light, facing the camera.",
  selfie_manipulated: "The selfie couldn't be accepted. Take it live, with nothing in front of your face.",
  selfie_unverified_other: "Your selfie couldn't be confirmed. Try again in good light, facing the camera.",
};
export const reasonWords = (code: string | null): string | null => (code ? (REASONS[code] ?? "The check didn't pass. You can try again.") : null);

const latest = (db: Db, tradesmanId: string): BioCheckRow | undefined =>
  db.prepare("SELECT * FROM bio_checks WHERE tradesman_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(tradesmanId) as BioCheckRow | undefined;

/** Where a tradesman's biometric check has got to, as their profile and the admin's show it. */
export function bioView(db: Db, tradesman: Pick<TradesmanRow, "id" | "bio_verified_at">, env: Env = process.env): { state: BioState; verifiedAt: number | null; reason: string | null; available: boolean } {
  const available = (env.STRIPE_SECRET_KEY?.trim() ?? "") !== "";
  if (tradesman.bio_verified_at !== null) return { state: "verified", verifiedAt: tradesman.bio_verified_at, reason: null, available };
  const row = latest(db, tradesman.id);
  if (!row) return { state: "none", verifiedAt: null, reason: null, available };
  if (row.status === "processing") return { state: "processing", verifiedAt: null, reason: null, available };
  if (row.status === "requires_input" && !row.error) return { state: "started", verifiedAt: null, reason: null, available };
  if (row.status === "verified") return { state: "none", verifiedAt: null, reason: null, available }; // The admin took the tick away.
  return { state: "failed", verifiedAt: null, reason: reasonWords(row.error ?? "abandoned"), available };
}

type Session = { id: string; status: string; url: string | null; error: string | null };

function shape(raw: unknown, env: Env): Session {
  const body = (raw ?? {}) as Record<string, unknown>;
  const id = typeof body.id === "string" && SESSION.test(body.id) ? body.id : "";
  if (!id) throw new StripeFailed("Stripe sent back something that isn't an ID check.");
  const status = typeof body.status === "string" && ["requires_input", "processing", "verified", "canceled"].includes(body.status) ? body.status : "requires_input";
  const url = typeof body.url === "string" && body.url.startsWith(`${verifyOrigin(env)}/`) ? body.url : null;
  const last = (body.last_error ?? null) as { code?: unknown } | null;
  const error = last && typeof last.code === "string" && /^[a-z_]{1,60}$/.test(last.code) ? last.code : null;
  return { id, status, url, error };
}

/**
 * Starts a check and hands back the address of Stripe's page to send the
 * tradesman to. Stripe is told who it is for by our id alone: no name, no
 * number. Any check of theirs still waiting is called off first, so there is
 * only ever one that could pass.
 */
export async function startBioCheck(db: Db, tradesman: TradesmanRow, returnUrl: string, now: number, env: Env = process.env, fetcher: Fetcher = fetch): Promise<string> {
  if (tradesman.bio_verified_at !== null) throw conflict("Your ID has already been checked.", "already_verified");
  if (!(env.STRIPE_SECRET_KEY?.trim() ?? "")) throw new AppError(503, "not_connected", "ID checks aren't switched on yet.");
  if (!/^https?:\/\//.test(returnUrl)) throw badRequest("That request couldn't be read.");
  // Counted before Stripe is asked, like every limit here.
  if (!rateTake("bio-start", tradesman.id, BIO_STARTS_EACH, DAY)) throw new AppError(429, "rate_limited", `You've started ${BIO_STARTS_EACH} checks today. Try again tomorrow.`);
  if (!rateTake("bio-start", "all", BIO_STARTS_A_DAY, DAY)) throw new AppError(429, "rate_limited", "Too many ID checks have been started today. Try again tomorrow.");

  const waiting = db.prepare("SELECT * FROM bio_checks WHERE tradesman_id = ? AND status = 'requires_input'").all(tradesman.id) as BioCheckRow[];
  for (const row of waiting) {
    try {
      await call(env, fetcher, "POST", `/v1/identity/verification_sessions/${row.session_id}/cancel`);
    } catch {
      // Already finished or gone: reading it back later will say which.
    }
    db.prepare("UPDATE bio_checks SET status = 'canceled', checked_at = ? WHERE id = ? AND status = 'requires_input'").run(now, row.id);
  }

  const id = newId();
  let session: Session;
  try {
    session = shape(
      await call(
        env,
        fetcher,
        "POST",
        "/v1/identity/verification_sessions",
        {
          type: "document",
          "options[document][require_matching_selfie]": "true",
          "options[document][require_live_capture]": "true",
          "options[document][allowed_types][0]": "passport",
          "options[document][allowed_types][1]": "driving_license",
          "options[document][allowed_types][2]": "id_card",
          client_reference_id: tradesman.id,
          "metadata[tradesman]": tradesman.id,
          "metadata[check]": id,
          return_url: returnUrl,
        },
        `sleakfix-bio-${id}`,
      ),
      env,
    );
  } catch (error) {
    if (error instanceof StripeFailed && error.status === 403) throw new AppError(503, "not_connected", "ID checks aren't switched on yet. Sleak has been told.");
    if (error instanceof AppError) throw error;
    throw new AppError(502, "stripe_failed", "Stripe couldn't start the check just now. Try again in a minute.");
  }
  if (!session.url) throw new AppError(502, "stripe_failed", "Stripe didn't hand back a page for the check.");
  db.prepare("INSERT INTO bio_checks (id, tradesman_id, session_id, status, error, created_at, checked_at) VALUES (?, ?, ?, ?, NULL, ?, ?)").run(id, tradesman.id, session.id, session.status, now, now);
  logEvent(db, { type: "tradesman.bio_started", actor: "tradesman", tradesmanId: tradesman.id, summary: `${tradesman.business_name || tradesman.name} started a biometric ID check` }, now);
  return session.url;
}

/**
 * Asks Stripe what became of a tradesman's latest check, unless it was asked
 * very recently or is already settled, and gives the purple tick if it passed.
 * The only way the tick is given.
 */
export async function syncBioCheck(db: Db, tradesmanId: string, now: number, env: Env = process.env, fetcher: Fetcher = fetch): Promise<void> {
  const row = latest(db, tradesmanId);
  if (!row || (row.status !== "requires_input" && row.status !== "processing")) return;
  if (now - row.checked_at < ASK_GAP_MS && row.checked_at !== row.created_at) return;
  let session: Session;
  try {
    session = shape(await call(env, fetcher, "GET", `/v1/identity/verification_sessions/${row.session_id}`), env);
  } catch {
    return; // Asked again next time.
  }
  // The check Stripe describes must be the one asked about.
  if (session.id !== row.session_id) return;
  db.transaction(() => {
    db.prepare("UPDATE bio_checks SET status = ?, error = ?, checked_at = ? WHERE id = ?").run(session.status, session.error, now, row.id);
    if (session.status === "verified") {
      const done = db.prepare("UPDATE tradesmen SET bio_verified_at = ?, updated_at = ? WHERE id = ? AND bio_verified_at IS NULL").run(now, now, tradesmanId);
      if (done.changes) logEvent(db, { type: "tradesman.bio_verified", actor: "system", tradesmanId, summary: "Biometric ID check passed (Stripe)" }, now);
    }
  })();
}

/** The admin taking the purple tick away. They can't give it: only Stripe's answer can. */
export function clearBioTick(db: Db, tradesman: TradesmanRow, now: number): void {
  if (tradesman.bio_verified_at === null) return;
  db.prepare("UPDATE tradesmen SET bio_verified_at = NULL, updated_at = ? WHERE id = ?").run(now, tradesman.id);
  logEvent(db, { type: "tradesman.bio_cleared", actor: "admin", tradesmanId: tradesman.id, summary: `The biometric ID tick was taken away from ${tradesman.business_name || tradesman.name}` }, now);
}
