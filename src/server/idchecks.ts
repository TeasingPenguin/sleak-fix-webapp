import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isCategoryId, type CategoryId } from "@/lib/categories";
import { ID_KEEP_DAYS, SEND_BACK, type SendBackId } from "@/lib/idcheck";
import type { IdCheckDTO, IdCheckView, IdPart, IdStage } from "@/lib/types";
import { decryptBytes, encryptBytes } from "./crypto";
import type { Db, IdCheckRow, TradesmanRow } from "./db";
import { conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { whereabouts } from "./geo";
import { newId } from "./ids";

/**
 * Checking somebody's ID by eye.
 *
 * A tradesman sends two pictures: their passport or driving licence, and
 * their own face. The admin looks at the two side by side and either gives
 * the blue tick or sends them back to be done again.
 *
 * These are the most sensitive things the app is ever handed, so they are
 * treated unlike any other upload:
 *
 * - They are kept in a folder of their own, encrypted, under names that say
 *   nothing. Each file is tied to whose it is and which of the two it is, so
 *   one can't be passed off as another.
 * - Only the admin is ever sent one. The tradesman is told that a picture
 *   arrived, never shown it again, and nobody else is told anything at all.
 * - Both are deleted the moment the admin decides, whichever way. All that
 *   is kept of a check is the tick and the day it was given.
 * - Anything nobody has decided on is deleted after `ID_KEEP_DAYS`.
 */

const KEEP_MS = ID_KEEP_DAYS * 86_400_000;
/** How long somebody stays in the admin's "Verified" column after being ticked, so there is something to look back at. */
export const RECENTLY_VERIFIED_MS = 14 * 86_400_000;

const tradeName = (t: Pick<TradesmanRow, "name" | "business_name">) => t.business_name || t.name;
const sentCount = (row: Pick<IdCheckRow, "document_key" | "face_key"> | undefined): number => Number(Boolean(row?.document_key)) + Number(Boolean(row?.face_key));

/* ---------------------------------- the files ---------------------------------- */

const PURPOSE = "id-check";
/** A file is tied to one person's one picture: read as anybody else's, or as the other picture, it won't open. */
const boundTo = (tradesmanId: string, part: IdPart) => `${tradesmanId}:${part}`;
/** The only shape of name ever written here, and so the only one ever read or deleted. */
const FILE_NAME = /^[a-z0-9]{24}\.bin$/;

const fileAt = (root: string, key: string): string | null => (FILE_NAME.test(key) ? path.join(root, key) : null);

/** Encrypts one picture and writes it under a random name. Nothing readable ever touches the disk. Returns the name. */
export async function writeIdFile(root: string, secret: string, tradesmanId: string, part: IdPart, bytes: Buffer): Promise<string> {
  const key = `${newId()}${newId()}.bin`;
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeFile(path.join(root, key), encryptBytes(bytes, secret, PURPOSE, boundTo(tradesmanId, part)), { mode: 0o600, flag: "wx" });
  return key;
}

/** The picture as it was sent, or null if the file has gone or doesn't belong to this person's this picture. */
export async function readIdFile(root: string, secret: string, tradesmanId: string, part: IdPart, key: string): Promise<Buffer | null> {
  const full = fileAt(root, key);
  if (!full) return null;
  try {
    return decryptBytes(await readFile(full), secret, PURPOSE, boundTo(tradesmanId, part));
  } catch {
    return null;
  }
}

export async function deleteIdFiles(root: string, keys: (string | null | undefined)[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      const full = key ? fileAt(root, key) : null;
      if (full) await rm(full, { force: true });
    }),
  );
}

/* --------------------------------- the record --------------------------------- */

export function idCheckFor(db: Db, tradesmanId: string): IdCheckRow | undefined {
  return db.prepare("SELECT * FROM id_checks WHERE tradesman_id = ?").get(tradesmanId) as IdCheckRow | undefined;
}

const NOTHING: IdCheckView = { state: "none", document: null, face: null, reason: "", keptUntil: null };

/** What a tradesman is told about their own check: which pictures are in and what happens next. Never the pictures. */
export function idCheckView(db: Db, tradesman: Pick<TradesmanRow, "id" | "id_verified_at">): IdCheckView {
  if (tradesman.id_verified_at !== null) return NOTHING;
  const row = idCheckFor(db, tradesman.id);
  if (!row) return NOTHING;
  const sent = sentCount(row);
  const state = sent === 2 ? "ready" : sent === 1 ? "part" : row.refused_at !== null ? "sent_back" : "none";
  return {
    state,
    document: row.document_key ? row.document_at : null,
    face: row.face_key ? row.face_at : null,
    reason: state === "sent_back" ? row.refused_reason : "",
    keptUntil: sent > 0 ? row.updated_at + KEEP_MS : null,
  };
}

/**
 * Notes that one of the two pictures has been stored. Returns the file it
 * replaces, if there was one, for deleting. When it makes the pair complete,
 * the admin is told there is something to look at.
 */
export function saveIdPart(db: Db, tradesman: TradesmanRow, part: IdPart, file: { key: string; mime: string }, now: number): string | null {
  if (tradesman.id_verified_at !== null) throw conflict("Your ID has already been checked. There's nothing more to send.", "already_verified");
  return db.transaction((): string | null => {
    const before = idCheckFor(db, tradesman.id);
    const replaced = before ? before[`${part}_key`] : null;
    // `part` is one of two fixed words (see `isIdPart`), never anything a visitor typed.
    db.prepare(
      `INSERT INTO id_checks (tradesman_id, ${part}_key, ${part}_mime, ${part}_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(tradesman_id) DO UPDATE SET ${part}_key = excluded.${part}_key, ${part}_mime = excluded.${part}_mime, ${part}_at = excluded.${part}_at,
         refused_at = NULL, refused_reason = '', updated_at = excluded.updated_at`,
    ).run(tradesman.id, file.key, file.mime, now, now, now);
    const after = idCheckFor(db, tradesman.id);
    if (after && sentCount(after) === 2 && after.ready_at === null) {
      db.prepare("UPDATE id_checks SET ready_at = ? WHERE tradesman_id = ?").run(now, tradesman.id);
      logEvent(db, { type: "tradesman.id_sent", actor: "tradesman", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} sent their ID to be checked. It's waiting under ID checks` }, now);
    }
    return replaced;
  })();
}

/** Takes one of the two pictures back. Returns its file, for deleting. */
export function removeIdPart(db: Db, tradesmanId: string, part: IdPart, now: number): string | null {
  return db.transaction((): string | null => {
    const row = idCheckFor(db, tradesmanId);
    const key = row ? row[`${part}_key`] : null;
    if (!row || !key) return null;
    db.prepare(`UPDATE id_checks SET ${part}_key = NULL, ${part}_mime = NULL, ${part}_at = NULL, ready_at = NULL, updated_at = ? WHERE tradesman_id = ?`).run(now, tradesmanId);
    // With nothing left of it, and nothing ever sent back, there is no check any more.
    db.prepare("DELETE FROM id_checks WHERE tradesman_id = ? AND document_key IS NULL AND face_key IS NULL AND refused_at IS NULL").run(tradesmanId);
    return key;
  })();
}

/** Forgets a check altogether. Returns its files, for deleting. Used when the admin gives the tick some other way. */
export function clearIdCheck(db: Db, tradesmanId: string): string[] {
  return db.transaction((): string[] => {
    const row = idCheckFor(db, tradesmanId);
    if (!row) return [];
    db.prepare("DELETE FROM id_checks WHERE tradesman_id = ?").run(tradesmanId);
    return [row.document_key, row.face_key].filter((k): k is string => Boolean(k));
  })();
}

/**
 * Marks a tradesman's ID as checked, or takes the tick away. `by` says who
 * looked: the admin, or the name of a checking service.
 */
export function setIdVerified(db: Db, tradesman: TradesmanRow, verified: boolean, by: string, now: number, summary?: string): void {
  if (verified === (tradesman.id_verified_at !== null)) return;
  db.transaction(() => {
    db.prepare("UPDATE tradesmen SET id_verified_at = ?, id_verified_by = ?, updated_at = ? WHERE id = ?").run(verified ? now : null, verified ? by : null, now, tradesman.id);
    logEvent(
      db,
      {
        type: verified ? "tradesman.id_verified" : "tradesman.id_unverified",
        actor: by === "admin" ? "admin" : "system",
        tradesmanId: tradesman.id,
        summary: summary ?? (verified ? `${tradeName(tradesman)} is marked as ID verified` : `${tradeName(tradesman)} is no longer marked as ID verified`),
      },
      now,
    );
  })();
}

/** What somebody is told when the admin says no to their ID without any pictures to send back. */
export const ASK_FOR_ID = "Please send a photo of your passport or driving licence, and a selfie.";

/**
 * The admin's yes or no where there are no pictures to look at: yes is having
 * seen it in person, no asks for it (and takes away a tick already given).
 * With pictures waiting this is refused, because those are decided on with
 * the pictures on screen, and deleted as they are (`decideIdCheck`).
 */
export function decideIdUnseen(db: Db, tradesman: TradesmanRow, decision: "yes" | "no" | "clear", now: number): void {
  db.transaction(() => {
    const row = idCheckFor(db, tradesman.id);
    if (row && sentCount(row) > 0) throw conflict("They've sent pictures of their ID. Open them to decide.", "pictures_waiting");
    setIdVerified(db, tradesman, decision === "yes", "admin", now);
    db.prepare("DELETE FROM id_checks WHERE tradesman_id = ?").run(tradesman.id);
    if (decision !== "no") return;
    db.prepare("INSERT INTO id_checks (tradesman_id, refused_at, refused_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(tradesman.id, now, ASK_FOR_ID, now, now);
    logEvent(db, { type: "tradesman.id_sent_back", actor: "admin", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} was asked to send their ID` }, now);
  })();
}

export type IdDecision = { verify: true } | { verify: false; reason: SendBackId; note: string };

/** What the tradesman is told when a check is sent back: the reason's own sentence, then anything the admin added. */
export function sendBackWords(reason: SendBackId, note: string): string {
  const extra = note.replace(/\s+/g, " ").trim().slice(0, 240);
  return [SEND_BACK[reason].told, extra].filter(Boolean).join(" ");
}

/**
 * The admin's decision on what somebody sent. Saying yes gives the blue tick;
 * saying no tells them why and lets them try again. Either way both pictures
 * are finished with: their files are returned so the caller can delete them,
 * and nothing here still points at them.
 */
export function decideIdCheck(db: Db, tradesman: TradesmanRow, decision: IdDecision, now: number): string[] {
  return db.transaction((): string[] => {
    const row = idCheckFor(db, tradesman.id);
    if (!row || sentCount(row) === 0) throw notFound("There's nothing of theirs to check.");
    const files = [row.document_key, row.face_key].filter((k): k is string => Boolean(k));
    if (decision.verify) {
      // A licence with no face to hold it against proves nothing, so it takes both to say yes.
      if (sentCount(row) < 2) throw conflict("They have only sent one of the two pictures. Wait for the other, or send it back.", "not_ready");
      setIdVerified(db, tradesman, true, "admin", now, `${tradeName(tradesman)}'s ID was checked and they are marked as ID verified. Both pictures have been deleted`);
      db.prepare("DELETE FROM id_checks WHERE tradesman_id = ?").run(tradesman.id);
    } else {
      db.prepare(
        `UPDATE id_checks SET document_key = NULL, document_mime = NULL, document_at = NULL, face_key = NULL, face_mime = NULL, face_at = NULL,
           ready_at = NULL, refused_at = ?, refused_reason = ?, updated_at = ? WHERE tradesman_id = ?`,
      ).run(now, sendBackWords(decision.reason, decision.note), now, tradesman.id);
      logEvent(db, { type: "tradesman.id_sent_back", actor: "admin", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)}'s ID was sent back to be done again. What they sent has been deleted` }, now);
    }
    return files;
  })();
}

/* ------------------------------- the admin's list ------------------------------- */

type Listed = Pick<TradesmanRow, "id" | "url_key" | "name" | "business_name" | "phone" | "trades" | "base_lat" | "base_lng" | "base_town" | "photo_key" | "photo_updated_at" | "is_demo" | "id_verified_at"> & {
  g_lat: number | null;
  g_lng: number | null;
  g_town: string | null;
};

const LISTED = `t.id, t.url_key, t.name, t.business_name, t.phone, t.trades, t.base_lat, t.base_lng, t.base_town, t.photo_key, t.photo_updated_at, t.is_demo, t.id_verified_at,
  g.lat AS g_lat, g.lng AS g_lng, g.town AS g_town`;
const WITH_LISTING = "LEFT JOIN trade_links g ON g.tradesman_id = t.id AND g.kind = 'google'";

function trades(json: string): CategoryId[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter(isCategoryId) : [];
  } catch {
    return [];
  }
}

function toDTO(who: Listed, check: IdCheckRow | null, stage: IdStage, since: number): IdCheckDTO {
  const place = whereabouts(who, { lat: who.g_lat, lng: who.g_lng, town: who.g_town ?? "" });
  const picture = (part: IdPart) => (check && check[`${part}_key`] ? `/api/admin/id-checks/${who.id}/${part}?v=${check[`${part}_at`] ?? 0}` : null);
  return {
    tradesmanId: who.id,
    urlKey: who.url_key,
    name: who.name,
    businessName: who.business_name,
    phone: who.phone,
    trades: trades(who.trades),
    town: place.town,
    lat: place.where?.lat ?? null,
    lng: place.where?.lng ?? null,
    photoUrl: who.photo_key ? `/api/admin/tradesmen/${who.id}/photo?v=${who.photo_updated_at ?? 0}` : null,
    stage,
    since,
    documentUrl: picture("document"),
    faceUrl: picture("face"),
    reason: stage === "sent_back" ? (check?.refused_reason ?? "") : "",
    keptUntil: check && sentCount(check) > 0 ? check.updated_at + KEEP_MS : null,
    isDemo: who.is_demo === 1,
  };
}

function stageOf(check: IdCheckRow): { stage: Exclude<IdStage, "verified">; since: number } | null {
  const sent = sentCount(check);
  if (sent === 2) return { stage: "ready", since: check.ready_at ?? check.updated_at };
  if (sent === 1) return { stage: "part", since: Math.max(check.document_at ?? 0, check.face_at ?? 0) || check.updated_at };
  if (check.refused_at !== null) return { stage: "sent_back", since: check.refused_at };
  return null;
}

const ORDER: Record<IdStage, number> = { ready: 0, part: 1, sent_back: 2, verified: 3 };

/**
 * Everybody who has sent something and hasn't got the tick yet, the ones
 * waiting longest first, followed by the ones ticked lately. Somebody who has
 * been switched off isn't going to be verified, so they are left out.
 */
export function listIdChecks(db: Db, now: number): IdCheckDTO[] {
  const waiting = db.prepare(`SELECT c.*, ${LISTED} FROM id_checks c JOIN tradesmen t ON t.id = c.tradesman_id ${WITH_LISTING} WHERE t.active = 1 AND t.id_verified_at IS NULL`).all() as (IdCheckRow & Listed)[];
  const done = db.prepare(`SELECT ${LISTED} FROM tradesmen t ${WITH_LISTING} WHERE t.active = 1 AND t.id_verified_at IS NOT NULL AND t.id_verified_at > ?`).all(now - RECENTLY_VERIFIED_MS) as Listed[];
  return [
    ...waiting.flatMap((row) => {
      const at = stageOf(row);
      return at ? [toDTO(row, row, at.stage, at.since)] : [];
    }),
    ...done.map((who) => toDTO(who, null, "verified", who.id_verified_at ?? now)),
  ].sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || (a.stage === "verified" ? b.since - a.since : a.since - b.since));
}

/** One tradesman's entry in that list, or null when they have sent nothing and haven't just been ticked. */
export function idCheckOf(db: Db, tradesmanId: string, now: number): IdCheckDTO | null {
  return listIdChecks(db, now).find((check) => check.tradesmanId === tradesmanId) ?? null;
}

/** Where each tradesman who has sent something has got to, for showing on their card. */
export function idStages(db: Db): Map<string, Exclude<IdStage, "verified">> {
  const out = new Map<string, Exclude<IdStage, "verified">>();
  for (const row of db.prepare("SELECT c.* FROM id_checks c JOIN tradesmen t ON t.id = c.tradesman_id WHERE t.id_verified_at IS NULL").all() as IdCheckRow[]) {
    const at = stageOf(row);
    if (at) out.set(row.tradesman_id, at.stage);
  }
  return out;
}

/** How many people have sent both pictures and are waiting on the admin. This is the number on the pill. */
export function idChecksWaiting(db: Db): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM id_checks c JOIN tradesmen t ON t.id = c.tradesman_id WHERE t.active = 1 AND t.id_verified_at IS NULL AND c.document_key IS NOT NULL AND c.face_key IS NOT NULL")
    .get() as { n: number };
  return row.n;
}

/* --------------------------------- tidying up --------------------------------- */

/** How long a file with no record pointing at it is left alone, in case its record is still on its way. */
const ORPHAN_AFTER_MS = 60 * 60_000;

/**
 * Deletes what has been kept too long: pictures nobody has decided on in
 * `ID_KEEP_DAYS`, a sent-back note nobody has acted on in as long, and any
 * file in the folder that no record points at (an upload cut off between
 * being stored and being noted). Returns how many files went.
 */
export async function sweepIdChecks(db: Db, root: string, now: number): Promise<number> {
  const stale = db.prepare("SELECT c.*, t.name, t.business_name FROM id_checks c JOIN tradesmen t ON t.id = c.tradesman_id WHERE c.updated_at < ?").all(now - KEEP_MS) as (IdCheckRow & Pick<TradesmanRow, "name" | "business_name">)[];
  const gone: string[] = [];
  for (const row of stale) {
    const files = [row.document_key, row.face_key].filter((k): k is string => Boolean(k));
    db.transaction(() => {
      db.prepare("DELETE FROM id_checks WHERE tradesman_id = ?").run(row.tradesman_id);
      if (files.length > 0) {
        logEvent(db, { type: "tradesman.id_expired", actor: "system", tradesmanId: row.tradesman_id, summary: `What ${tradeName(row)} sent to have their ID checked was deleted: nobody had looked at it in ${ID_KEEP_DAYS} days` }, now);
      }
    })();
    gone.push(...files);
  }
  await deleteIdFiles(root, gone);

  let orphans = 0;
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    // The folder isn't there until the first picture arrives.
  }
  if (names.length > 0) {
    const known = new Set((db.prepare("SELECT document_key, face_key FROM id_checks").all() as Pick<IdCheckRow, "document_key" | "face_key">[]).flatMap((r) => [r.document_key, r.face_key]));
    for (const name of names) {
      const full = fileAt(root, name);
      if (!full || known.has(name)) continue;
      const age = await stat(full).then((s) => now - s.mtimeMs, () => 0);
      if (age > ORPHAN_AFTER_MS) {
        await rm(full, { force: true });
        orphans++;
      }
    }
  }
  return gone.length + orphans;
}

const SWEEP_EVERY_MS = 60 * 60_000;
const lastSweep = new WeakMap<Db, number>();

/** `sweepIdChecks`, at most once an hour however often it is asked for. Nothing waits for it. */
export function sweepIdChecksNowAndThen(db: Db, root: string, now: number): boolean {
  if (now - (lastSweep.get(db) ?? 0) < SWEEP_EVERY_MS) return false;
  lastSweep.set(db, now);
  void sweepIdChecks(db, root, now).catch((error) => console.error("[id-checks] tidy-up failed", error));
  return true;
}
