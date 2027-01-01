import "server-only";
import type { NextRequest } from "next/server";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { pictureSize } from "@/lib/filetype";
import { ID_FILE_BYTES, ID_MAX_EDGE, ID_MIN_EDGE } from "@/lib/idcheck";
import { LIMITS } from "@/lib/schemas";
import type { MediaDTO } from "@/lib/types";
import { db, uploadsRoot } from "./app";
import type { MediaRow } from "./db";
import { AppError, badRequest, notFound, tooLarge } from "./errors";
import { assertRoomFor, insertMedia, pendingMedia, setMediaThumb, type MediaOwner } from "./jobs";
import { newId } from "./ids";
import { keptUrl } from "./keeper";
import { r2Config } from "./r2";
import { scrubStored, withoutJpegNotes } from "./scrub";
import { makeSoft, softFor } from "./soft";
import { deleteKeys, fileSize, fileSlice, monthFolder, parseRange, resolveKey, sniff, storeUpload, type StoredFile } from "./storage";
import { mediaDTO } from "./views";

/**
 * Sends a stored photo or video. Supports byte ranges, which is what lets a
 * browser (Safari in particular) seek around a video instead of downloading
 * all of it first.
 *
 * The caller has already checked that this viewer may see the file.
 */
export async function serveMedia(request: NextRequest, row: MediaRow): Promise<Response> {
  const wantsThumb = request.nextUrl.searchParams.get("v") === "thumb";
  const key = wantsThumb && row.thumb_key ? row.thumb_key : row.file_key;
  const mime = wantsThumb && row.thumb_key ? (row.thumb_mime ?? "image/jpeg") : row.mime;
  return serveFile(request, key, mime);
}

const PHOTO_MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Sends a tradesman's photo. The caller has already checked that this viewer may see it. */
export function servePhoto(request: NextRequest, fileKey: string): Promise<Response> {
  return serveFile(request, fileKey, PHOTO_MIME[fileKey.split(".").pop() ?? ""] ?? "image/jpeg");
}

/**
 * Sends the blurred copy of a tradesman's photo: what a customer gets while
 * they are still choosing. A browser may keep it for an hour and no longer,
 * since what this address serves changes the day the price is accepted.
 */
export async function serveSoftPhoto(request: NextRequest, fileKey: string): Promise<Response> {
  const soft = await softFor(uploadsRoot(), fileKey);
  if (!soft) throw notFound("That photo isn't available.");
  return serveFile(request, soft, "image/jpeg", "private, max-age=3600");
}

/**
 * Sends the photo that goes with one of the prices on a customer's job: the
 * blurred copy while they are choosing, the clear one once that price is the
 * one they accepted. Which it is was decided from the job (`photoForPrice`),
 * never from what was asked for. The address says which is expected (`soft=1`
 * for the blurred copy) only so a browser can't keep one and show it as the
 * other; an address that doesn't match what they may have is refused.
 */
export function servePricePhoto(request: NextRequest, found: { key: string; soft: boolean } | null): Promise<Response> {
  const askedSoft = request.nextUrl.searchParams.get("soft") === "1";
  if (!found || (found.soft && !askedSoft)) throw notFound("That photo isn't available.");
  return found.soft || askedSoft ? serveSoftPhoto(request, found.key) : servePhoto(request, found.key);
}

/**
 * Receives a tradesman's photo: one small picture, checked by what it is,
 * stored under a name the server chooses and cleaned of where it was taken.
 * Returns the stored file's key.
 */
export async function receivePhoto(request: NextRequest): Promise<string> {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > LIMITS.photoBytes) throw tooLarge("That photo is too big. Try a smaller one.");
  const stored = await storeUpload({ root: uploadsRoot(), folder: monthFolder(Date.now()), name: `${newId()}${newId()}.face`, body: request.body, maxBytes: LIMITS.photoBytes, allow: ["image"] });
  const full = resolveKey(uploadsRoot(), stored.fileKey);
  if (full) await scrubStored(full, stored.sniffed.mime);
  // Its blurred copy is made now, which is also where a file that only starts like a picture is found out.
  if (!(await makeSoft(uploadsRoot(), stored.fileKey))) {
    await deleteKeys(uploadsRoot(), [stored.fileKey]);
    throw new AppError(415, "unsupported_type", "That photo couldn't be read. Try another one.");
  }
  return stored.fileKey;
}

/** The biggest a photo of finished work, or of an insurance certificate, can be. They are shrunk in the browser first, so this is generous. */
export const PICTURE_BYTES = 12 * 1024 * 1024;
/** The longest edge one may claim. Past this it is not a photo off a phone, and the admin's browser would be asked to draw it. */
const PICTURE_MAX_EDGE = 12_000;

/**
 * Receives a plain picture that is kept as it is: a tradesman's photo of the
 * work, or of their insurance certificate. Checked by what it is, stored
 * under a name the server chooses, and cleaned of where it was taken. `tag`
 * goes in the file's name so the two kinds can be told apart on disk.
 */
export async function receivePicture(request: NextRequest, tag: "work" | "cover" | "folio"): Promise<{ fileKey: string; mime: string; bytes: number }> {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > PICTURE_BYTES) throw tooLarge(`That photo is too big. The limit is ${Math.round(PICTURE_BYTES / 1024 / 1024)} MB.`);
  const stored = await storeUpload({ root: uploadsRoot(), folder: monthFolder(Date.now()), name: `${newId()}${newId()}.${tag}`, body: request.body, maxBytes: PICTURE_BYTES, allow: ["image"] });
  const full = resolveKey(uploadsRoot(), stored.fileKey);
  try {
    if (!full) throw new Error("nowhere to put it");
    await scrubStored(full, stored.sniffed.mime);
    // Read from its header, without decoding it: a file that only starts like a picture, or claims to be vast, goes no further.
    const { width, height } = await sharp(full, { limitInputPixels: 150_000_000, failOn: "error" }).metadata();
    if (!width || !height || Math.max(width, height) > PICTURE_MAX_EDGE) throw new Error("not a photo");
  } catch {
    await deleteKeys(uploadsRoot(), [stored.fileKey]);
    throw new AppError(415, "unsupported_type", "That photo couldn't be read. Try another one.");
  }
  return { fileKey: stored.fileKey, mime: stored.sniffed.mime, bytes: stored.bytes };
}

const TOO_BIG_WHOLE = `That video is too big to send in one go. Over ${LIMITS.wholeBytes / 1024 / 1024} MB, send it in parts.`;

/** A photo or a video of the work. A video is kept as it was filmed, with where it was filmed blanked out; a photo goes through `receivePicture`. */
export async function receiveWorkFile(request: NextRequest, kind: "image" | "video", inParts?: StoredFile): Promise<{ fileKey: string; mime: string; bytes: number }> {
  if (kind === "image") return receivePicture(request, "work");
  const length = Number(request.headers.get("content-length"));
  if (!inParts && Number.isFinite(length) && length > LIMITS.wholeBytes) throw tooLarge(TOO_BIG_WHOLE);
  const stored = inParts ?? await storeUpload({ root: uploadsRoot(), folder: monthFolder(Date.now()), name: `${newId()}${newId()}.work`, body: request.body, maxBytes: LIMITS.wholeBytes, allow: ["video"] });
  try {
    const full = resolveKey(uploadsRoot(), stored.fileKey);
    if (!full) throw new Error("nowhere to put it");
    await scrubStored(full, stored.sniffed.mime);
  } catch {
    await deleteKeys(uploadsRoot(), [stored.fileKey]);
    throw new AppError(415, "unsupported_type", "That video couldn't be read. Try another one.");
  }
  return { fileKey: stored.fileKey, mime: stored.sniffed.mime, bytes: stored.bytes };
}

/** Sends a photo or video of the work. The caller has already checked that this viewer may see it. */
export function serveWorkFile(request: NextRequest, row: { file_key: string; mime: string }): Promise<Response> {
  return serveFile(request, row.file_key, row.mime);
}

/** The biggest an invoice a tradesman uploads can be. */
export const INVOICE_BYTES = 10 * 1024 * 1024;

/** Writes an invoice file under a name the server chooses. */
export async function storeInvoice(bytes: Uint8Array, ext: string): Promise<string> {
  const folder = monthFolder(Date.now());
  const key = `${folder}/${newId()}${newId()}.invoice.${ext}`;
  const full = resolveKey(uploadsRoot(), key);
  if (!full) throw new Error("nowhere to put it");
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, bytes, { flag: "wx" });
  return key;
}

/** Receives a tradesman's own invoice: a PDF, or a photo of one. Checked by what it is, not by what it says it is. */
export async function receiveInvoice(request: NextRequest): Promise<{ fileKey: string; mime: string }> {
  const bytes = await readWhole(request, INVOICE_BYTES, `That file is too big. The limit is ${Math.round(INVOICE_BYTES / 1024 / 1024)} MB.`);
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return { fileKey: await storeInvoice(bytes, "pdf"), mime: "application/pdf" };
  const wrong = () => new AppError(415, "unsupported_type", "Send your invoice as a PDF, or a JPG, PNG or WebP picture of it.");
  const sniffed = sniff(bytes.subarray(0, 12));
  if (!sniffed || sniffed.kind !== "image") throw wrong();
  const size = pictureSize(bytes, sniffed.mime);
  if (!size || Math.max(size.width, size.height) > PICTURE_MAX_EDGE) throw wrong();
  const clean = sniffed.mime === "image/jpeg" ? (withoutJpegNotes(bytes) ?? bytes) : bytes;
  return { fileKey: await storeInvoice(clean, sniffed.ext), mime: sniffed.mime };
}

/** Sends an invoice file, always as a download: a PDF can carry scripts, so it is never opened inside this site. */
export async function serveInvoice(request: NextRequest, invoice: { number: string; doc_key: string | null; doc_mime: string | null }): Promise<Response> {
  if (!invoice.doc_key || !invoice.doc_mime) throw notFound("There's no invoice file yet.");
  const response = await serveFile(request, invoice.doc_key, invoice.doc_mime, "private, no-store");
  response.headers.set("content-disposition", `attachment; filename="${invoice.number}.${invoice.doc_key.split(".").pop()}"`);
  return response;
}

/**
 * Receives one of the two pictures somebody sends to have their ID checked,
 * and hands it back as bytes. Unlike every other upload it is never written
 * to disk as it arrived: the caller encrypts it first. It is small enough to
 * hold in memory, and is checked by what it is, not by what it says it is.
 */
export async function receiveIdPicture(request: NextRequest): Promise<{ bytes: Buffer; mime: string }> {
  const all = await readWhole(request, ID_FILE_BYTES, `That picture is too big. The limit is ${Math.round(ID_FILE_BYTES / 1024 / 1024)} MB.`);
  const sniffed = sniff(all.subarray(0, 12));
  if (!sniffed || sniffed.kind !== "image") throw new AppError(415, "unsupported_type", "Send a photo: a JPG or PNG. A PDF won't work, so take a photo of it instead.");
  // Its size is read from its header, without decoding it. A few kilobytes can claim to be a picture a hundred thousand
  // pixels across, and the admin's browser would try to draw it. And one too small to read is no use to anybody.
  const size = pictureSize(all, sniffed.mime);
  if (!size) throw new AppError(415, "unsupported_type", "That picture couldn't be read. Take it again, or send a JPG or PNG.");
  if (Math.max(size.width, size.height) > ID_MAX_EDGE) throw tooLarge("That picture is too large. Take it with your phone's camera and send that.");
  if (Math.min(size.width, size.height) < ID_MIN_EDGE) throw badRequest("That picture is too small to read. Take it again, closer and in good light.");
  // Where a photo was taken is nobody's business here either.
  const bytes = sniffed.mime === "image/jpeg" ? (withoutJpegNotes(all) ?? all) : all;
  return { bytes, mime: sniffed.mime };
}

/** Reads a small upload into memory, stopping as soon as it is too big. */
export async function readWhole(request: NextRequest, maxBytes: number, tooBigWords: string): Promise<Buffer> {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) throw tooLarge(tooBigWords);
  if (!request.body) throw badRequest("No file was sent.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > maxBytes) throw tooLarge(tooBigWords);
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badRequest("The upload didn't finish. Please try again.");
  } finally {
    reader.releaseLock();
  }
  const all = Buffer.concat(chunks);
  if (all.length === 0) throw badRequest("That file is empty.");
  return all;
}

async function serveFile(request: NextRequest, key: string, mime: string, cache = "private, max-age=31536000, immutable"): Promise<Response> {
  const full = resolveKey(uploadsRoot(), key);
  const size = await fileSize(uploadsRoot(), key);
  if (!full) throw notFound("That file is missing.");
  if (size === null) {
    const elsewhere = keptUrl(db(), r2Config(), key, mime, request.method === "HEAD" ? "HEAD" : "GET", Date.now());
    if (!elsewhere) throw notFound("That file is missing.");
    // The link runs out, so it is never kept, and the address it came from is never passed on.
    return new Response(null, { status: 302, headers: { location: elsewhere, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }

  const headers: Record<string, string> = {
    "content-type": mime,
    "accept-ranges": "bytes",
    "content-disposition": "inline",
    // (next.config.ts gives these addresses a policy of their own: opened as a page, a file can do nothing at all.)
    // Files never change once stored, but they are private, so only the viewer's own browser may keep them.
    "cache-control": cache,
  };

  const range = parseRange(request.headers.get("range"), size);
  if (range === "invalid") {
    return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  // No Content-Length: Next.js removes it from route responses and sends them chunked. A ranged
  // reply still tells the browser the full size through Content-Range, which is what seeking needs.
  if (range) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });

  return new Response(fileSlice(full, start, end), { status: range ? 206 : 200, headers });
}

function intParam(request: NextRequest, name: string, max: number): number | null {
  const raw = request.nextUrl.searchParams.get(name);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n) : null;
}

/**
 * Receives one photo or video for a form that is still being filled in. The
 * body of the request is the raw file, streamed straight to disk.
 *
 * `base` is the API prefix the returned URLs should use for this uploader.
 */
/** Refuses a photo or video there's no room for on the job, before any of it is taken. */
export function assertUploadRoom(request: NextRequest, owner: MediaOwner): void {
  assertRoomFor(db(), request.nextUrl.searchParams.get("kind") === "video" ? "video" : "image", pendingMedia(db(), owner));
}

export async function receiveUpload(request: NextRequest, owner: MediaOwner, base: string, inParts?: StoredFile): Promise<MediaDTO> {
  const declared = request.nextUrl.searchParams.get("kind") === "video" ? "video" : "image";
  const maxBytes = declared === "video" ? LIMITS.wholeBytes : LIMITS.imageBytes;

  const length = Number(request.headers.get("content-length"));
  if (!inParts && Number.isFinite(length) && length > maxBytes) {
    throw tooLarge(declared === "video" ? TOO_BIG_WHOLE : `That file is too big. The limit is ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  assertRoomFor(db(), declared, pendingMedia(db(), owner));

  const now = Date.now();
  const stored = inParts ?? await storeUpload({
    root: uploadsRoot(),
    folder: monthFolder(now),
    name: newId() + newId(),
    body: request.body,
    maxBytes,
    allow: [declared],
  });

  // Re-check after the (possibly slow) upload: several files can be in flight at once.
  try {
    assertRoomFor(db(), stored.sniffed.kind, pendingMedia(db(), owner));
  } catch (error) {
    await deleteKeys(uploadsRoot(), [stored.fileKey]);
    throw error;
  }
  // Blank where it was taken before anybody else can be shown it.
  const storedPath = resolveKey(uploadsRoot(), stored.fileKey);
  if (storedPath) await scrubStored(storedPath, stored.sniffed.mime);

  const durationRaw = Number(request.nextUrl.searchParams.get("duration"));
  const row = insertMedia(
    db(),
    {
      kind: stored.sniffed.kind,
      mime: stored.sniffed.mime,
      fileKey: stored.fileKey,
      bytes: stored.bytes,
      width: intParam(request, "w", 20_000),
      height: intParam(request, "h", 20_000),
      duration: stored.sniffed.kind === "video" && Number.isFinite(durationRaw) && durationRaw > 0 && durationRaw < 86_400 ? Math.round(durationRaw * 10) / 10 : null,
      originalName: request.nextUrl.searchParams.get("name") ?? "",
      owner,
      scrubbed: true,
    },
    now,
  );
  return mediaDTO(row, base);
}

/** The sizes the browser's forms shrink a photo to (`lib/client/upload.ts`). */
const FULL_EDGE = 2000;
const THUMB_EDGE = 480;

/**
 * A photo from one of the team's tools. The app's own forms redraw a photo in
 * the browser, which drops where it was taken whatever kind of file it is. A
 * tool sends it as it came, so the same is done here: upright, shrunk, redrawn
 * as a JPEG and given its preview. The file that was sent is never stored.
 */
export async function receiveRawPhoto(request: NextRequest, owner: MediaOwner): Promise<MediaRow> {
  assertRoomFor(db(), "image", pendingMedia(db(), owner));
  const sent = await readWhole(request, LIMITS.imageBytes, `That photo is too big. The limit is ${Math.round(LIMITS.imageBytes / 1024 / 1024)} MB.`);
  const unreadable = () => new AppError(415, "unsupported_type", "That photo couldn't be read. Send a JPG, PNG or WebP photo. For a video, add kind=video.");
  if (sniff(sent.subarray(0, 12))?.kind !== "image") throw unreadable();
  const draw = (edge: number, quality: number) =>
    sharp(sent, { limitInputPixels: 60_000_000, failOn: "error" })
      .rotate()
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality })
      .toBuffer({ resolveWithObject: true });
  let full: Awaited<ReturnType<typeof draw>>;
  let thumb: Awaited<ReturnType<typeof draw>>;
  try {
    full = await draw(FULL_EDGE, 86);
    thumb = await draw(THUMB_EDGE, 78);
  } catch {
    throw unreadable();
  }

  const now = Date.now();
  const name = `${monthFolder(now)}/${newId()}${newId()}`;
  const fileKey = `${name}.jpg`;
  const thumbKey = `${name}.thumb.jpg`;
  try {
    for (const [key, data] of [[fileKey, full.data], [thumbKey, thumb.data]] as const) {
      const to = resolveKey(uploadsRoot(), key);
      if (!to) throw new Error("nowhere to put it");
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, data, { flag: "wx" });
    }
    // Nothing is awaited between this check and the row, so photos sent together can't all slip past it.
    assertRoomFor(db(), "image", pendingMedia(db(), owner));
    const row = insertMedia(
      db(),
      { kind: "image", mime: "image/jpeg", fileKey, bytes: full.data.length, width: full.info.width, height: full.info.height, duration: null, originalName: "", owner, scrubbed: true },
      now,
    );
    setMediaThumb(db(), row.id, thumbKey, "image/jpeg");
    return row;
  } catch (error) {
    await deleteKeys(uploadsRoot(), [fileKey, thumbKey]);
    throw error;
  }
}

/** Receives the small preview image for an upload: a shrunk copy of a photo, or a frame from a video. */
export async function receiveThumb(request: NextRequest, row: MediaRow, base: string): Promise<MediaDTO> {
  if (row.thumb_key) throw badRequest("That file already has a preview.");
  const stored = await storeUpload({
    root: uploadsRoot(),
    folder: monthFolder(Date.now()),
    name: `${newId()}${newId()}.thumb`,
    body: request.body,
    maxBytes: LIMITS.thumbBytes,
    allow: ["image"],
  });
  const thumbPath = resolveKey(uploadsRoot(), stored.fileKey);
  if (thumbPath) await scrubStored(thumbPath, stored.sniffed.mime);
  setMediaThumb(db(), row.id, stored.fileKey, stored.sniffed.mime);
  return mediaDTO({ ...row, thumb_key: stored.fileKey, thumb_mime: stored.sniffed.mime }, base);
}
