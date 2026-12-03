import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { insertMedia } from "@/server/jobs";
import { blankPositions, scrubBacklog, scrubJpegNotes, scrubStored, scrubVideoNotes, withoutJpegNotes } from "@/server/scrub";
import { makeDb, NOW, tempDir } from "./helpers";

// A phone writes where a video was taken into the file. Tradesmen are sent customers' videos
// while only being told roughly where the job is, so that has to be gone before anyone sees it.

const WHERE = "+53.4776-002.2332/";

/** An MP4 box: four bytes of size, four of type, then what it holds. */
function box(type: string, ...parts: (Buffer | string)[]): Buffer {
  const body = Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : p)));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}

/** The same with its size written the long way, as big files do. */
function bigBox(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1, 0);
  head.write(type, 4, "latin1");
  head.writeBigUInt64BE(BigInt(16 + body.length), 8);
  return Buffer.concat([head, body]);
}

const PICTURE = Buffer.from(`frames frames frames ${WHERE} more frames`, "latin1");
const OFFSETS = Buffer.from("chunk offsets that players need", "latin1");

/** A film shaped the way a phone writes one: the notes in three places, plus the camera's own XMP at the top. */
function phoneVideo(): Buffer {
  return Buffer.concat([
    box("ftyp", "isom\0\0\0\0isom"),
    bigBox("mdat", PICTURE),
    box(
      "moov",
      box("mvhd", Buffer.alloc(100, 7)),
      box("udta", box("\xa9xyz", `\0\x12\x15\xc7${WHERE}`)),
      box("meta", box("keys", "com.apple.quicktime.location.ISO6709"), box("ilst", `${WHERE}`, "iPhone 15 Pro")),
      box("trak", box("tkhd", Buffer.alloc(84, 3)), box("udta", box("name", "Core Media Video")), box("mdia", box("minf", box("stbl", box("stco", OFFSETS))))),
    ),
    box("uuid", "<x:xmpmeta><exif:GPSLatitude>53,28.656N</exif:GPSLatitude></x:xmpmeta>"),
  ]);
}

function written(name: string, bytes: Buffer): string {
  const file = path.join(tempDir(), name);
  writeFileSync(file, bytes);
  return file;
}

describe("blanking the notes in a video", () => {
  it("takes out the location wherever a phone puts it, and leaves the film itself alone", async () => {
    const before = phoneVideo();
    const file = written("clip.mp4", before);
    // Four boxes of notes, and the copy of the position lying loose in the picture data.
    expect(await scrubVideoNotes(file)).toBe(5);

    const after = readFileSync(file);
    const text = after.toString("latin1");
    // Nothing moved: the file is the same length, and the picture data around the position, the
    // index a player finds it by and the film's own header are byte for byte what they were.
    expect(after.length).toBe(before.length);
    expect(text).toContain("frames frames frames ");
    expect(text).toContain(" more frames");
    expect(text).toContain(OFFSETS.toString("latin1"));
    expect(after.subarray(before.indexOf("mvhd"), before.indexOf("mvhd") + 104)).toEqual(before.subarray(before.indexOf("mvhd"), before.indexOf("mvhd") + 104));
    // The position is nowhere in the file: not in a note, and not loose in the picture data either,
    // which is where a real iPhone video turned out to be keeping a second copy.
    expect(text).not.toContain(WHERE);
    expect(text).not.toContain("53.4776");
    for (const gone of ["\xa9xyz", "ISO6709", "iPhone 15 Pro", "GPSLatitude", "Core Media Video", "udta", "meta", "uuid"]) expect(text).not.toContain(gone);
    // What was there is now marked as empty space, four times over.
    expect(text.split("free")).toHaveLength(5);
    // Going over it again finds nothing left to do.
    expect(await scrubVideoNotes(file)).toBe(0);
    expect(readFileSync(file)).toEqual(after);
  });

  it("copes with a last box that runs to the end of the file", async () => {
    const tail = box("udta", box("\xa9xyz", WHERE));
    tail.writeUInt32BE(0, 0);
    const file = written("tail.mp4", Buffer.concat([box("ftyp", "isom"), tail]));
    expect(await scrubVideoNotes(file)).toBe(1);
    expect(readFileSync(file).toString("latin1")).not.toContain(WHERE);
  });

  it("leaves a file it can't make sense of exactly as it was", async () => {
    for (const odd of [Buffer.from("not a film at all"), Buffer.concat([box("ftyp", "isom"), Buffer.from([0, 0, 0, 3, 0x6d, 0x6f, 0x6f, 0x76])]), Buffer.concat([box("ftyp", "isom"), box("moov", "x").subarray(0, 6)]), Buffer.alloc(0)]) {
      const file = written("odd.mp4", odd);
      expect(await scrubVideoNotes(file)).toBe(0);
      expect(readFileSync(file)).toEqual(odd);
    }
    // A box that claims to be bigger than the file is where it stops, with what came before it done.
    const liar = box("moov", box("udta", WHERE), box("trak", "abcd"));
    liar.writeUInt32BE(9999, liar.indexOf("trak") - 4);
    const file = written("liar.mp4", liar);
    expect(await scrubVideoNotes(file)).toBe(1);
    expect(readFileSync(file).toString("latin1")).not.toContain(WHERE);
  });

  it("doesn't get lost in a file built to keep it busy", async () => {
    // Boxes nested far deeper than any real film, each holding notes.
    let nest = box("udta", WHERE);
    for (let i = 0; i < 40; i++) nest = box("trak", nest);
    const file = written("deep.mp4", box("moov", nest));
    // Too deep to be followed as boxes, so only the search for a written-out position finds it.
    await expect(scrubVideoNotes(file)).resolves.toBe(1);
    expect(readFileSync(file).toString("latin1")).not.toContain(WHERE);
  });
});

describe("searching a whole file for a position", () => {
  const PLANTED = ["+53.4776-002.2332/", "-33.8568+151.2153+005.123/", "+51.50-000.12", "+00.0000+000.0000+0.0/", "+53.477612-002.233287+064.251/"];

  it("finds every one exactly once, wherever the joins between chunks fall", async () => {
    // Filler that could never be mistaken for a position, with one planted every so often.
    const parts: string[] = [];
    for (let i = 0; i < 60; i++) parts.push(`<${"x".repeat(7 + ((i * 13) % 41))}>`, PLANTED[i % PLANTED.length]);
    const before = Buffer.from(`${parts.join("")}<end>`, "latin1");
    const filler = before.toString("latin1").split(/[+-]\d[\d.+\-/]*/).join("|");

    // Every chunk length from the smallest allowed up, so a join lands on every part of a position in turn.
    const lengths = [...Array.from({ length: 260 }, (_, i) => 192 + i), 1000, 4096, 1 << 20];
    for (const chunkBytes of lengths) {
      const file = written("scan.bin", before);
      const handle = await open(file, "r+");
      const found = await blankPositions(handle, chunkBytes);
      await handle.close();
      const after = readFileSync(file).toString("latin1");
      expect(found, `chunks of ${chunkBytes}`).toBe(60);
      expect(after.length).toBe(before.length);
      expect(/\d/.test(after), `chunks of ${chunkBytes}`).toBe(false);
      // Everything that wasn't a position is exactly where and what it was.
      expect(after.split(/\0+/).join("|")).toBe(filler);
    }
  });

  it("leaves alone things that only look a bit like one", async () => {
    const harmless = "version 2.5-3.2 +12.5-3.2 tel +44-161-496-0000 12.3456-123.4567 +5.1234-002.2332 1+1.00-0.00 size 1920x1080 +53.4-002.2";
    const file = written("harmless.bin", Buffer.from(harmless, "latin1"));
    const handle = await open(file, "r+");
    expect(await blankPositions(handle)).toBe(0);
    await handle.close();
    expect(readFileSync(file).toString("latin1")).toBe(harmless);
  });

  it("has nothing to do for an empty file", async () => {
    const file = written("empty.bin", Buffer.alloc(0));
    const handle = await open(file, "r+");
    expect(await blankPositions(handle)).toBe(0);
    await handle.close();
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

describe.skipIf(!hasFfmpeg)("a real film from ffmpeg", () => {
  const make = (file: string, extra: string[]) =>
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x120:rate=5", "-f", "lavfi", "-i", "sine=duration=1", "-shortest", ...extra, file]);
  const plays = (file: string) => spawnSync("ffmpeg", ["-v", "error", "-i", file, "-f", "null", "-"]);
  const notes = (file: string) => spawnSync("ffmpeg", ["-i", file, "-f", "ffmetadata", "-"]).stdout.toString("utf8");

  it("loses its location and still plays, as an MP4 and as an iPhone-style MOV", async () => {
    const dir = tempDir();
    const mp4 = path.join(dir, "android.mp4");
    const mov = path.join(dir, "iphone.mov");
    make(mp4, ["-metadata", `location=${WHERE}`, "-metadata", "title=Back garden"]);
    make(mov, ["-movflags", "use_metadata_tags", "-metadata", `com.apple.quicktime.location.ISO6709=${WHERE}`, "-metadata", "com.apple.quicktime.model=iPhone 15 Pro"]);

    // ffmpeg writes an MP4's location as a packed `loci` box, and a MOV's the way an iPhone does, as text.
    const has = (file: string, what: string) => readFileSync(file).toString("latin1").includes(what);
    expect(has(mp4, "loci")).toBe(true);
    expect(has(mov, WHERE)).toBe(true);
    expect(has(mov, "iPhone 15 Pro")).toBe(true);

    for (const file of [mp4, mov]) {
      expect(notes(file).includes(WHERE), `${file} before`).toBe(true);
      const size = readFileSync(file).length;

      expect(await scrubVideoNotes(file)).toBeGreaterThan(0);
      expect(readFileSync(file).length).toBe(size);
      for (const gone of [WHERE, "loci", "iPhone 15 Pro", "Back garden"]) expect(has(file, gone), `${file} still has ${gone}`).toBe(false);
      expect(notes(file).includes(WHERE), `${file} after`).toBe(false);
      // Every frame still decodes without a complaint.
      const run = plays(file);
      expect(run.status).toBe(0);
      expect(run.stderr.toString("utf8")).toBe("");
    }
  });
});

/** A JPEG segment: marker, two bytes of length, then what it holds. */
function segment(marker: number, body: string | Buffer): Buffer {
  const data = typeof body === "string" ? Buffer.from(body, "latin1") : body;
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

const SOI = Buffer.from([0xff, 0xd8]);
const PIXELS = Buffer.concat([segment(0xda, "scan header"), Buffer.from("compressed picture \xff\x00 data \xff\xe1 that only looks like a marker", "latin1"), Buffer.from([0xff, 0xd9])]);
const JFIF = segment(0xe0, "JFIF\0\x01\x01");
const COLOUR = segment(0xe2, "ICC_PROFILE\0 display p3");
const TABLES = segment(0xdb, Buffer.alloc(65, 9));

describe("blanking the notes in a photo", () => {
  it("drops EXIF, XMP, IPTC and comments, and keeps the picture and its colours", () => {
    const tagged = Buffer.concat([SOI, JFIF, segment(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332"), segment(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>"), COLOUR, segment(0xed, "Photoshop 3.0 8BIM caption"), segment(0xfe, "taken at 9 Secret Lane"), TABLES, PIXELS]);
    const clean = withoutJpegNotes(tagged);
    expect(clean).toEqual(Buffer.concat([SOI, JFIF, COLOUR, TABLES, PIXELS]));
    const text = (clean as Buffer).toString("latin1");
    for (const gone of ["GPSLatitude", "53.4776", "xmpmeta", "8BIM", "Secret Lane"]) expect(text).not.toContain(gone);
  });

  it("has nothing to do for a photo with no notes, and won't touch what isn't a JPEG", () => {
    expect(withoutJpegNotes(Buffer.concat([SOI, JFIF, TABLES, PIXELS]))).toBeNull();
    expect(withoutJpegNotes(Buffer.from("\x89PNG\r\n\x1a\n rest of a png", "latin1"))).toBeNull();
    expect(withoutJpegNotes(Buffer.alloc(0))).toBeNull();
    // Cut off before the picture starts: left alone rather than half-written.
    expect(withoutJpegNotes(Buffer.concat([SOI, segment(0xe1, "Exif\0\0 GPS"), TABLES]))).toBeNull();
    expect(withoutJpegNotes(Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff, 1, 2, 3])]))).toBeNull();
  });

  it("rewrites the stored file only when there was something to take out", async () => {
    const tagged = written("tagged.jpg", Buffer.concat([SOI, segment(0xe1, "Exif\0\0 GPSLatitude 53.4776"), TABLES, PIXELS]));
    expect(await scrubJpegNotes(tagged)).toBe(true);
    expect(readFileSync(tagged)).toEqual(Buffer.concat([SOI, TABLES, PIXELS]));
    expect(await scrubJpegNotes(tagged)).toBe(false);
  });
});

describe("going over what is already stored", () => {
  it("cleans each file once, notes it as done, and shrugs off one that has gone missing", async () => {
    const db = makeDb();
    const root = tempDir();
    writeFileSync(path.join(root, "clip.mp4"), phoneVideo());
    writeFileSync(path.join(root, "photo.jpg"), Buffer.concat([SOI, segment(0xe1, "Exif\0\0 GPSLatitude 53.4776"), TABLES, PIXELS]));
    writeFileSync(path.join(root, "drawing.png"), "\x89PNG left exactly alone", "latin1");
    const add = (fileKey: string, kind: "image" | "video", mime: string, scrubbed = false) =>
      insertMedia(db, { kind, mime, fileKey, bytes: 1, width: null, height: null, duration: null, originalName: "", owner: { draftKey: "backlog-test" }, scrubbed }, NOW);
    add("clip.mp4", "video", "video/mp4");
    add("photo.jpg", "image", "image/jpeg");
    add("drawing.png", "image", "image/png");
    add("gone.mov", "video", "video/quicktime");
    add("../outside.mp4", "video", "video/mp4");
    const already = add("clip.mp4", "video", "video/mp4", true);
    expect(already.scrubbed_at).toBe(NOW);

    expect(await scrubBacklog(db, root, NOW + 5)).toBe(4);
    expect(readFileSync(path.join(root, "clip.mp4")).toString("latin1")).not.toContain("ISO6709");
    expect(readFileSync(path.join(root, "photo.jpg")).toString("latin1")).not.toContain("GPSLatitude");
    expect(readFileSync(path.join(root, "drawing.png")).toString("latin1")).toBe("\x89PNG left exactly alone");
    expect(db.prepare("SELECT COUNT(*) AS n FROM media WHERE scrubbed_at = ?").get(NOW + 5)).toEqual({ n: 4 });
    // Nothing is left waiting, so a second pass has nothing to go over.
    expect(await scrubBacklog(db, root, NOW + 9)).toBe(0);
  });

  it("never throws at a caller, whatever it is pointed at", async () => {
    await expect(scrubStored(path.join(tempDir(), "nothing-here.mp4"), "video/mp4")).resolves.toBeUndefined();
    await expect(scrubStored(path.join(tempDir(), "nothing-here.jpg"), "image/jpeg")).resolves.toBeUndefined();
    await expect(scrubStored(path.join(tempDir(), "nothing-here.webm"), "video/webm")).resolves.toBeUndefined();
  });
});
