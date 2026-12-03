import { open, readFile, rename, writeFile, type FileHandle } from "node:fs/promises";
import type { Db, MediaRow } from "./db";
import { resolveKey } from "./storage";

/**
 * Takes out of an uploaded file the notes a phone writes into it about where
 * and on what it was made.
 *
 * A tradesman is shown a job's photos and videos while only being told
 * roughly where the job is. Phones stamp the exact spot into every video
 * (and into photos, though those are redrawn in the browser before they are
 * sent, which drops it). Left in, anyone who saved a customer's video could
 * read their address straight out of it.
 *
 * Nothing here re-encodes anything. The picture and sound are untouched; only
 * the labelled side-notes are blanked.
 *
 * A video is gone over twice. First by its structure: the boxes that hold
 * notes are found and emptied. Then byte by byte, for a position written out
 * as text anywhere at all, because a real phone's file can carry an old copy
 * of its notes loose in the middle of the picture data, where the structure
 * says nothing about it. (The first iPhone video put through this had exactly
 * that: clean to every player, and its position still there for anyone who
 * searched the file.)
 */

/* ----------------------------------- video ----------------------------------- */

/** Boxes that only ever hold descriptive notes: titles, the camera model, the location. */
const NOTES = new Set(["udta", "meta"]);
/** Boxes that hold other boxes, and are worth looking inside for notes. */
const HOLDERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "moof", "traf", "mvex"]);
/** At the top of the file, a `uuid` box is somebody's own extension: in practice the camera's XMP notes. */
const TOP_NOTES = new Set(["udta", "meta", "uuid"]);

const MAX_DEPTH = 8;
/** A file with more boxes than this isn't a film, it's an attempt to keep the server busy. */
const MAX_BOXES = 20_000;
const ZEROS = Buffer.alloc(64 * 1024);

type Box = { type: string; start: number; payload: number; end: number };

async function readBox(file: FileHandle, offset: number, limit: number): Promise<Box | null> {
  if (offset + 8 > limit) return null;
  const head = Buffer.alloc(16);
  const { bytesRead } = await file.read(head, 0, 16, offset);
  if (bytesRead < 8) return null;
  let size = head.readUInt32BE(0);
  const type = head.toString("latin1", 4, 8);
  let headerLength = 8;
  if (size === 1) {
    // A 64-bit size follows the type.
    if (bytesRead < 16) return null;
    const big = head.readBigUInt64BE(8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(big);
    headerLength = 16;
  } else if (size === 0) {
    // "The rest of the file."
    size = limit - offset;
  }
  if (size < headerLength || offset + size > limit) return null;
  return { type, start: offset, payload: offset + headerLength, end: offset + size };
}

/** Blanks a box's contents and relabels it as empty space. Its size stays as it was, so nothing after it moves. */
async function blank(file: FileHandle, box: Box): Promise<void> {
  for (let at = box.payload; at < box.end; at += ZEROS.length) {
    await file.write(ZEROS, 0, Math.min(ZEROS.length, box.end - at), at);
  }
  await file.write(Buffer.from("free", "latin1"), 0, 4, box.start + 4);
}

/**
 * A position the way a phone writes one into a film: `+53.4776-002.2332/`,
 * sometimes with a height on the end. At least fourteen characters of signs,
 * digits and full stops in exactly this order, which picture data never comes
 * out as by chance, so blanking every match can't hurt the film.
 */
const POSITION = /[+-]\d{2}\.\d{2,12}[+-]\d{3}\.\d{2,12}(?:[+-]\d{1,5}(?:\.\d{1,12})?)?\/?/g;
/** The longest thing POSITION can match is 53 bytes. This much of each chunk is looked at again with the next. */
const OVERLAP = 96;
/**
 * A match that ends this close to the end of a chunk might be the front of a longer one (its height
 * could be over the join), so it is left for the next round. It always starts inside the overlap
 * (53 + 32 is under 96), which is what guarantees the next round sees all of it.
 */
const UNSURE = 32;
const CHUNK = 4 * 1024 * 1024;

/**
 * Goes through a whole file for positions written as text and blanks each
 * one where it lies. Returns how many it found. `chunkBytes` is only there so
 * the tests can make the joins between chunks fall wherever they like.
 */
export async function blankPositions(file: FileHandle, chunk = CHUNK): Promise<number> {
  // A chunk has to be longer than what is carried over from the one before it.
  const chunkBytes = Math.max(chunk, OVERLAP * 2);
  const buffer = Buffer.alloc(chunkBytes + OVERLAP);
  let found = 0;
  let start = 0; // where buffer[0] sits in the file
  let carried = 0; // how much of the last chunk's tail is at the front of the buffer
  for (;;) {
    const { bytesRead } = await file.read(buffer, carried, chunkBytes, start + carried);
    const length = carried + bytesRead;
    if (length === 0) break;
    // A read that comes back short, or empty, means the end of the file. An empty one still leaves
    // the tail carried over from the last chunk to finish off, with whatever was left for this round.
    const last = bytesRead < chunkBytes;
    for (const match of buffer.toString("latin1", 0, length).matchAll(POSITION)) {
      const at = match.index;
      const span = match[0].length;
      // One that ends near the join may carry on past it. It is seen whole next time round.
      if (!last && at + span > length - UNSURE) continue;
      await file.write(ZEROS, 0, span, start + at);
      buffer.fill(0, at, at + span);
      found++;
    }
    if (last) break;
    buffer.copy(buffer, 0, length - OVERLAP, length);
    start += length - OVERLAP;
    carried = OVERLAP;
  }
  return found;
}

/**
 * Blanks the notes in an MP4 or MOV file, in place: first the boxes that hold
 * them, then any position written out as text anywhere in the file. Returns
 * how many things it blanked. A file whose structure it can't make sense of
 * keeps that structure exactly as it was (it stops at the first thing that
 * doesn't add up rather than guess), and is still gone through for positions.
 */
export async function scrubVideoNotes(fullPath: string): Promise<number> {
  const file = await open(fullPath, "r+");
  let blanked = 0;
  let seen = 0;
  try {
    const { size } = await file.stat();
    const walk = async (from: number, to: number, depth: number): Promise<void> => {
      let offset = from;
      while (offset < to) {
        const box = await readBox(file, offset, to);
        if (!box || ++seen > MAX_BOXES) return;
        if ((depth === 0 ? TOP_NOTES : NOTES).has(box.type)) {
          await blank(file, box);
          blanked++;
        } else if (HOLDERS.has(box.type) && depth < MAX_DEPTH) {
          await walk(box.payload, box.end, depth + 1);
        }
        offset = box.end;
      }
    };
    await walk(0, size, 0);
    blanked += await blankPositions(file);
  } finally {
    await file.close();
  }
  return blanked;
}

/* ----------------------------------- photos ----------------------------------- */

/**
 * Removes the notes from a JPEG: the EXIF block (which is where a location
 * goes), XMP, IPTC and comments. Colour information is kept, so the picture
 * looks the same. Returns the cleaned bytes, or null when there was nothing
 * to remove or the file didn't read as a JPEG all the way to its picture data.
 */
export function withoutJpegNotes(bytes: Buffer): Buffer | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const keep: Buffer[] = [bytes.subarray(0, 2)];
  let dropped = false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // Fill bytes between segments.
    if (marker === 0xff) {
      at++;
      continue;
    }
    // The picture itself starts here: everything from this point on is kept as it is.
    if (marker === 0xda) {
      if (!dropped) return null;
      keep.push(bytes.subarray(at));
      return Buffer.concat(keep);
    }
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > bytes.length) return null;
    const segment = bytes.subarray(at, at + 2 + length);
    // APP1 is EXIF and XMP, APP13 is IPTC, COM is a free-text comment.
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) dropped = true;
    else keep.push(segment);
    at += 2 + length;
  }
  return null;
}

/** Cleans a stored JPEG in place. Returns whether anything was removed. */
export async function scrubJpegNotes(fullPath: string): Promise<boolean> {
  const cleaned = withoutJpegNotes(await readFile(fullPath));
  if (!cleaned) return false;
  const temp = `${fullPath}.clean`;
  await writeFile(temp, cleaned);
  await rename(temp, fullPath);
  return true;
}

/**
 * Cleans a stored upload of whichever kind it is. Never throws: a file that
 * can't be cleaned is still a file the customer wanted to send, so it is kept
 * and the failure is logged.
 */
export async function scrubStored(fullPath: string, mime: string): Promise<void> {
  try {
    if (mime === "video/mp4" || mime === "video/quicktime") await scrubVideoNotes(fullPath);
    else if (mime === "image/jpeg") await scrubJpegNotes(fullPath);
  } catch (error) {
    console.error("[scrub] couldn't clean an upload", error);
  }
}

/**
 * Cleans every stored file that hasn't been looked at yet: the ones uploaded
 * before this existed, and the demo photos. Runs once in the background when
 * the app starts, a file at a time, and notes each one as done so it is never
 * gone over twice. Returns how many it went through.
 */
export async function scrubBacklog(db: Db, uploadsRoot: string, now: number): Promise<number> {
  const waiting = db
    .prepare("SELECT id, file_key, mime FROM media WHERE scrubbed_at IS NULL AND mime IN ('video/mp4', 'video/quicktime', 'image/jpeg') ORDER BY created_at")
    .all() as Pick<MediaRow, "id" | "file_key" | "mime">[];
  const done = db.prepare("UPDATE media SET scrubbed_at = ? WHERE id = ?");
  for (const row of waiting) {
    const full = resolveKey(uploadsRoot, row.file_key);
    if (full) await scrubStored(full, row.mime);
    done.run(now, row.id);
  }
  return waiting.length;
}
