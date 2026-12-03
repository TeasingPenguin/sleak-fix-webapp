import { randomBytes } from "node:crypto";
import { access, rename, rm } from "node:fs/promises";
import sharp from "sharp";
import { resolveKey, softKeyOf } from "./storage";

export { softKeyOf, withSoft } from "./storage";

/**
 * The blurred copy of a tradesman's photo: what a customer is shown before
 * the job is theirs.
 *
 * A customer choosing between prices is told nothing that says who a price is
 * from, and a clear photo of somebody's face says exactly that. So until they
 * have accepted, they get this instead: the same picture made small and then
 * blurred until there is a person in it but no features, and nothing written
 * in it can be read.
 *
 * It is made here, on the server, and kept as a file of its own. Blurring it
 * in the page would mean sending the clear photo to the customer's phone and
 * asking it not to look.
 */

/** How big the blurred copy is, in pixels each way. */
export const SOFT_EDGE = 160;
/** How far it is blurred, in pixels of that size. At this, eyes and a mouth are gone and hair and clothes are colours. */
export const SOFT_SIGMA = 12;

/**
 * Makes the blurred copy of a stored photo. Returns its key, or null when the
 * file can't be read as a picture at all (which makes this the one place a
 * photo is really checked to be one).
 */
export async function makeSoft(root: string, photoKey: string): Promise<string | null> {
  const from = resolveKey(root, photoKey);
  const softKey = softKeyOf(photoKey);
  const to = resolveKey(root, softKey);
  if (!from || !to) return null;
  // Written beside it under a name of its own and then moved into place, so nobody is ever sent half a picture
  // (two people can open the same price at the same moment, and each would otherwise be making this file).
  const making = `${to}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    // Turned the way it is meant to be looked at first, then cut square, shrunk and blurred. Nothing the phone wrote into the file comes across.
    // A picture a phone wrote slightly wrongly is still a picture: only one that can't be read, or stops half-way, is turned down.
    await sharp(from, { limitInputPixels: 40_000_000, failOn: "error" }).rotate().resize(SOFT_EDGE, SOFT_EDGE, { fit: "cover" }).blur(SOFT_SIGMA).jpeg({ quality: 72 }).toFile(making);
    await rename(making, to);
    return softKey;
  } catch {
    await rm(making, { force: true });
    return null;
  }
}

/** A photo's blurred copy, made now if it hasn't been yet (a photo stored before there was such a thing). */
export async function softFor(root: string, photoKey: string): Promise<string | null> {
  const softKey = softKeyOf(photoKey);
  const full = resolveKey(root, softKey);
  if (!full) return null;
  try {
    await access(full);
    return softKey;
  } catch {
    return makeSoft(root, photoKey);
  }
}
