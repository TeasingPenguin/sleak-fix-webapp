import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeSoft, SOFT_EDGE, softFor, softKeyOf, withSoft } from "@/server/soft";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "sf-soft-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const KEY = "2026/11/abc.face.jpg";

/** A picture with the kind of detail a face or a van's lettering has: hard black on white. */
async function sharpPicture(key = KEY, options: { width?: number; height?: number; exif?: boolean } = {}): Promise<void> {
  const width = options.width ?? 900;
  const height = options.height ?? 600;
  // Stripes eight pixels wide (lettering), and one black square a tenth of the width across (an eye, a logo).
  const stripes = Array.from({ length: Math.floor(width / 16) }, (_, i) => `<rect x="${i * 16}" y="0" width="8" height="${Math.floor(height / 3)}" fill="#000"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${stripes}<rect x="${width / 2 - width / 20}" y="${height / 2}" width="${width / 10}" height="${width / 10}" fill="#000"/></svg>`;
  let picture = sharp(Buffer.from(svg)).jpeg({ quality: 92 });
  if (options.exif) picture = picture.withExif({ IFD0: { Copyright: "Hartley Plumbing 07700 900211", Make: "PhoneMaker" } });
  await mkdir(path.dirname(path.join(root, key)), { recursive: true });
  await writeFile(path.join(root, key), await picture.toBuffer());
}

/** The darkest and lightest any pixel gets, as grey levels from 0 (black) to 255 (white). */
async function range(file: string): Promise<{ min: number; max: number }> {
  const { data } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  let min = 255;
  let max = 0;
  for (const value of data) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

describe("where the blurred copy is kept", () => {
  it("is beside the photo, under the same name", () => {
    expect(softKeyOf("2026/11/abc.face.jpg")).toBe("2026/11/abc.face.soft.jpg");
    expect(softKeyOf("2026/11/abc.face.PNG")).toBe("2026/11/abc.face.soft.jpg");
    expect(softKeyOf("2026/11/abc.face.webp")).toBe("2026/11/abc.face.soft.jpg");
    expect(softKeyOf("2026/11/abc.face")).toBe("2026/11/abc.face.soft.jpg");
  });

  it("is deleted along with it", () => {
    expect(withSoft(KEY)).toEqual([KEY, "2026/11/abc.face.soft.jpg"]);
    expect(withSoft(null)).toEqual([]);
    expect(withSoft(undefined)).toEqual([]);
  });
});

describe("the blurred copy of a photo", () => {
  it("is a small square picture with nothing in it that can be made out", async () => {
    await sharpPicture();
    // The photo itself goes all the way from black to white.
    const before = await range(path.join(root, KEY));
    expect(before.min).toBeLessThan(20);
    expect(before.max).toBeGreaterThan(235);

    expect(await makeSoft(root, KEY)).toBe(softKeyOf(KEY));
    const made = path.join(root, softKeyOf(KEY));
    expect(await sharp(made).metadata()).toMatchObject({ format: "jpeg", width: SOFT_EDGE, height: SOFT_EDGE });
    // Nothing is black any more: the lettering has gone to grey and the square to a smudge.
    const after = await range(made);
    expect(after.min).toBeGreaterThan(70);

    // Where the stripes were, next-door pixels are now almost the same: there are no edges left to read.
    const { data, info } = await sharp(made).greyscale().raw().toBuffer({ resolveWithObject: true });
    let steepest = 0;
    for (let y = 0; y < info.height; y++) for (let x = 1; x < info.width; x++) steepest = Math.max(steepest, Math.abs(data[y * info.width + x] - data[y * info.width + x - 1]));
    expect(steepest).toBeLessThan(12);
  });

  it("carries nothing the phone or the tradesman wrote into the file", async () => {
    await sharpPicture(KEY, { exif: true });
    expect((await readFile(path.join(root, KEY))).toString("latin1")).toContain("07700 900211");
    await makeSoft(root, KEY);
    const made = await readFile(path.join(root, softKeyOf(KEY)));
    for (const hidden of ["07700", "Hartley", "PhoneMaker", "Exif"]) expect(made.toString("latin1"), hidden).not.toContain(hidden);
    expect((await sharp(made).metadata()).exif).toBeUndefined();
  });

  it("is made from a real picture that has a web page and a place hidden in it, and brings neither along", async () => {
    const seg = (marker: number, text: string) => {
      const data = Buffer.from(text, "latin1");
      const head = Buffer.from([0xff, marker, 0, 0]);
      head.writeUInt16BE(data.length + 2, 2);
      return Buffer.concat([head, data]);
    };
    const real = await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: 200, g: 120, b: 60 } } }).jpeg({ quality: 90 }).toBuffer();
    // A made-up Exif block naming a place, a script in a comment, and a web page after the end of the picture.
    const hidden = Buffer.concat([real.subarray(0, 2), seg(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332 OLGASHOUSE"), seg(0xfe, "<script>alert(document.cookie)</script>"), real.subarray(2), Buffer.from("<html><body><script>alert(1)</script>", "latin1")]);
    await mkdir(path.join(root, "2026/11"), { recursive: true });
    await writeFile(path.join(root, KEY), hidden);
    expect(await makeSoft(root, KEY)).toBe(softKeyOf(KEY));
    const made = (await readFile(path.join(root, softKeyOf(KEY)))).toString("latin1");
    for (const word of ["OLGASHOUSE", "GPSLatitude", "script", "<html", "alert"]) expect(made, word).not.toContain(word);
    // Half a picture is not a picture.
    await writeFile(path.join(root, "2026/11/half.face.jpg"), real.subarray(0, Math.floor(real.length / 2)));
    expect(await makeSoft(root, "2026/11/half.face.jpg")).toBeNull();
  });

  it("is cut from the middle of a tall or a wide photo, not squashed", async () => {
    await sharpPicture("2026/11/tall.face.jpg", { width: 400, height: 1200 });
    await makeSoft(root, "2026/11/tall.face.jpg");
    expect(await sharp(path.join(root, softKeyOf("2026/11/tall.face.jpg"))).metadata()).toMatchObject({ width: SOFT_EDGE, height: SOFT_EDGE });
  });

  it("is not made from something that isn't a picture, and leaves nothing behind", async () => {
    await mkdir(path.join(root, "2026/11"), { recursive: true });
    // It starts the way a JPEG does, which is all the upload check looks at.
    await writeFile(path.join(root, KEY), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("<script>alert(1)</script> not a picture at all")]));
    expect(await makeSoft(root, KEY)).toBeNull();
    expect(await makeSoft(root, "2026/11/not-there.face.jpg")).toBeNull();
    expect(await readdir(path.join(root, "2026/11"))).toEqual(["abc.face.jpg"]);
  });

  it("is never made from, or put, outside the uploads folder", async () => {
    expect(await makeSoft(root, "../outside.jpg")).toBeNull();
    expect(await makeSoft(root, "/etc/hostname")).toBeNull();
    expect(await softFor(root, "../../outside.jpg")).toBeNull();
  });

  it("is made once and kept: a photo from before there was such a thing gets its copy the first time it is asked for", async () => {
    await sharpPicture();
    expect(await softFor(root, KEY)).toBe(softKeyOf(KEY));
    const first = await stat(path.join(root, softKeyOf(KEY)));
    await new Promise((done) => setTimeout(done, 15));
    expect(await softFor(root, KEY)).toBe(softKeyOf(KEY));
    expect((await stat(path.join(root, softKeyOf(KEY)))).mtimeMs).toBe(first.mtimeMs);
    // Asked for by several people at once, there is still one whole file and nothing half-made beside it.
    await Promise.all(Array.from({ length: 6 }, () => makeSoft(root, KEY)));
    expect((await readdir(path.join(root, "2026/11"))).sort()).toEqual(["abc.face.jpg", "abc.face.soft.jpg"]);
    expect(await sharp(path.join(root, softKeyOf(KEY))).metadata()).toMatchObject({ width: SOFT_EDGE, height: SOFT_EDGE });
  });
});
