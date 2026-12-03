/**
 * Working out what a file really is from its first few bytes. The server uses
 * this to decide what to store; the browser uses the same check to turn away
 * a file it knows will be refused before uploading all of it.
 */

export type Sniffed = { kind: "image" | "video"; mime: string; ext: string };

/** How many bytes `sniff` needs to see to be sure. */
export const SNIFF_BYTES = 12;

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));

const startsWith = (bytes: Uint8Array, signature: number[]) => bytes.length >= signature.length && signature.every((value, i) => bytes[i] === value);

/** Identifies a file from its opening bytes. Only formats browsers can show are recognised. */
export function sniff(head: Uint8Array): Sniffed | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", mime: "image/png", ext: "png" };
  if (head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return { kind: "image", mime: "image/webp", ext: "webp" };
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return { kind: "video", mime: "video/webm", ext: "webm" };
  if (head.length >= 12 && ascii(head, 4, 8) === "ftyp") {
    const brand = ascii(head, 8, 12);
    // Still-image members of the same family (iPhone HEIC, AVIF) can't be shown by most browsers.
    if (/^(heic|heix|hevc|hevx|mif1|msf1|avif|avis)$/.test(brand)) return null;
    if (brand === "qt  ") return { kind: "video", mime: "video/quicktime", ext: "mov" };
    return { kind: "video", mime: "video/mp4", ext: "mp4" };
  }
  return null;
}

const sized = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);

/**
 * How many pixels wide and tall a picture is, read from its own header. Null
 * when the bytes don't hold together as the kind of picture they start like.
 *
 * It is there so a picture can be turned away for being absurdly large (a
 * file of a few kilobytes can claim to be a hundred thousand pixels across,
 * and a browser asked to draw it will try) or too small to be of any use,
 * without ever decoding it.
 */
export function pictureSize(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === "image/png") {
    // An eight-byte signature, then the first chunk, which is always the header: its length, "IHDR", width, height.
    if (bytes.length < 24 || ascii(bytes, 12, 16) !== "IHDR") return null;
    return sized(view.getUint32(16), view.getUint32(20));
  }
  if (mime === "image/jpeg") {
    let at = 2;
    while (at + 9 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1];
      // Fill bytes between segments.
      if (marker === 0xff) {
        at++;
        continue;
      }
      // Markers that stand alone, with no length after them.
      if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
        at += 2;
        continue;
      }
      // The picture data starts here (or the file ends) and no size has been given.
      if (marker === 0xda || marker === 0xd9) return null;
      const length = view.getUint16(at + 2);
      if (length < 2) return null;
      // Any of the "start of frame" segments, which is where the size is. (C4, C8 and CC share the range and are something else.)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return sized(view.getUint16(at + 7), view.getUint16(at + 5));
      at += 2 + length;
    }
    return null;
  }
  if (mime === "image/webp") {
    if (bytes.length < 30) return null;
    const form = ascii(bytes, 12, 16);
    if (form === "VP8X") return sized(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)));
    if (form === "VP8 ") return bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a ? sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff) : null;
    if (form === "VP8L") {
      if (bytes[20] !== 0x2f) return null;
      const bits = view.getUint32(21, true);
      return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
  }
  return null;
}
