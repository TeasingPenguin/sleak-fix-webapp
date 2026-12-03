import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  excerpt,
  firstName,
  formatBudget,
  formatPence,
  initials,
  normalisePostcode,
  outcodeOf,
  parsePounds,
  phoneDigits,
  slugify,
  timeAgo,
  untilLabel,
} from "@/lib/format";
import { describePlace, lookupPostcode, reverseGeocode, type Fetcher } from "@/server/geo";
import { attachMedia, insertMedia, pendingMedia, reorderMedia, mediaByJob, sweepOrphanMedia, assertRoomFor } from "@/server/jobs";
import { pictureSize } from "@/lib/filetype";
import { fileSlice, parseRange, resolveKey, sniff, storeUpload } from "@/server/storage";
import { addJob, DAY, HOUR, makeDb, NOW, tempDir } from "./helpers";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(8)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from("ftypqt  "), Buffer.alloc(8)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(12)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(8)]);

function streamOf(...chunks: Buffer[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
}

describe("file type detection", () => {
  it("recognises the formats browsers can show", () => {
    expect(sniff(JPEG)).toEqual({ kind: "image", mime: "image/jpeg", ext: "jpg" });
    expect(sniff(PNG)).toEqual({ kind: "image", mime: "image/png", ext: "png" });
    expect(sniff(WEBP)).toEqual({ kind: "image", mime: "image/webp", ext: "webp" });
    expect(sniff(MP4)).toEqual({ kind: "video", mime: "video/mp4", ext: "mp4" });
    expect(sniff(MOV)).toEqual({ kind: "video", mime: "video/quicktime", ext: "mov" });
    expect(sniff(WEBM)).toEqual({ kind: "video", mime: "video/webm", ext: "webm" });
  });

  it("rejects everything else, whatever it claims to be", () => {
    expect(sniff(HEIC)).toBeNull();
    expect(sniff(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"))).toBeNull();
    expect(sniff(Buffer.from("<!doctype html><script>alert(1)</script>"))).toBeNull();
    expect(sniff(Buffer.from("%PDF-1.7 ..........."))).toBeNull();
    expect(sniff(Buffer.from("MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00"))).toBeNull();
    expect(sniff(Buffer.from("GIF89a..........."))).toBeNull();
    expect(sniff(Buffer.alloc(0))).toBeNull();
    expect(sniff(Buffer.from([0xff]))).toBeNull();
  });
});

describe("storing an upload", () => {
  it("writes the file under a server-chosen name with the detected extension", async () => {
    const root = tempDir();
    const stored = await storeUpload({ root, folder: "2026/11", name: "abc123", body: streamOf(JPEG, Buffer.alloc(500)), maxBytes: 10_000, allow: ["image"] });
    expect(stored).toEqual({ fileKey: "2026/11/abc123.jpg", bytes: JPEG.length + 500, sniffed: { kind: "image", mime: "image/jpeg", ext: "jpg" } });
    expect(readFileSync(path.join(root, stored.fileKey)).length).toBe(JPEG.length + 500);
  });

  it("detects the type even when the first bytes arrive split across chunks", async () => {
    const root = tempDir();
    const stored = await storeUpload({
      root,
      folder: "f",
      name: "split",
      body: streamOf(PNG.subarray(0, 3), PNG.subarray(3, 9), PNG.subarray(9), Buffer.alloc(50)),
      maxBytes: 10_000,
      allow: ["image"],
    });
    expect(stored.sniffed.mime).toBe("image/png");
  });

  it("stops at the size limit and leaves nothing behind", async () => {
    const root = tempDir();
    const big = [JPEG, Buffer.alloc(4000), Buffer.alloc(4000), Buffer.alloc(4000)];
    await expect(storeUpload({ root, folder: "f", name: "big", body: streamOf(...big), maxBytes: 5000, allow: ["image"] })).rejects.toMatchObject({
      status: 413,
      code: "too_large",
    });
    expect(readdirSync(path.join(root, "f"))).toEqual([]);
  });

  it("refuses a video where only photos are allowed, and a script dressed up as a photo", async () => {
    const root = tempDir();
    await expect(storeUpload({ root, folder: "f", name: "v", body: streamOf(MP4, Buffer.alloc(100)), maxBytes: 10_000, allow: ["image"] })).rejects.toMatchObject({
      status: 415,
    });
    await expect(
      storeUpload({ root, folder: "f", name: "x", body: streamOf(Buffer.from("<svg onload=alert(1)>............")), maxBytes: 10_000, allow: ["image", "video"] }),
    ).rejects.toMatchObject({ status: 415, code: "unsupported_type" });
    expect(readdirSync(path.join(root, "f"))).toEqual([]);
  });

  it("refuses an empty body and a missing one", async () => {
    const root = tempDir();
    await expect(storeUpload({ root, folder: "f", name: "e", body: streamOf(), maxBytes: 100, allow: ["image"] })).rejects.toMatchObject({ status: 400 });
    await expect(storeUpload({ root, folder: "f", name: "n", body: null, maxBytes: 100, allow: ["image"] })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a file too short to identify", async () => {
    const root = tempDir();
    await expect(storeUpload({ root, folder: "f", name: "tiny", body: streamOf(Buffer.from([0xff, 0xd8])), maxBytes: 100, allow: ["image"] })).rejects.toMatchObject({
      status: 415,
    });
    expect(existsSync(path.join(root, "f", "tiny.part"))).toBe(false);
  });

  it("won't resolve a key that climbs out of the uploads folder", () => {
    const root = tempDir();
    expect(resolveKey(root, "2026/11/a.jpg")).toBe(path.join(root, "2026/11/a.jpg"));
    expect(resolveKey(root, "../secret.key")).toBeNull();
    expect(resolveKey(root, "2026/../../etc/passwd")).toBeNull();
    expect(resolveKey(root, "/etc/passwd")).toBeNull();
  });
});

describe("reading a file back out", () => {
  async function drain(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  function fixture(size: number) {
    const root = tempDir();
    const file = path.join(root, "clip.bin");
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = i % 251;
    writeFileSync(file, bytes);
    return { file, bytes };
  }

  it("returns exactly the requested slice, across several chunks", async () => {
    const { file, bytes } = fixture(700_000);
    expect((await drain(fileSlice(file, 0, bytes.length - 1))).equals(bytes)).toBe(true);
    expect((await drain(fileSlice(file, 100, 199))).equals(bytes.subarray(100, 200))).toBe(true);
    expect((await drain(fileSlice(file, 300_000, 650_000))).equals(bytes.subarray(300_000, 650_001))).toBe(true);
    expect((await drain(fileSlice(file, bytes.length - 1, bytes.length - 1))).equals(bytes.subarray(-1))).toBe(true);
  });

  it("stops quietly when the reader walks away mid-file, as a seeking video player does", async () => {
    const { file } = fixture(900_000);
    const reader = fileSlice(file, 0, 899_999).getReader();
    const first = await reader.read();
    expect(first.value?.length).toBeGreaterThan(0);
    await expect(reader.cancel()).resolves.toBeUndefined();
    // Cancelling before anything was read is fine too.
    await expect(fileSlice(file, 0, 10).cancel()).resolves.toBeUndefined();
  });

  it("ends early rather than hanging if the file is shorter than expected", async () => {
    const { file, bytes } = fixture(1000);
    expect((await drain(fileSlice(file, 0, 4999))).equals(bytes)).toBe(true);
  });

  it("reports a missing file as an error on the stream", async () => {
    await expect(drain(fileSlice(path.join(tempDir(), "gone.bin"), 0, 10))).rejects.toThrow();
  });
});

describe("video seeking (Range requests)", () => {
  it.each([
    ["bytes=0-99", { start: 0, end: 99 }],
    ["bytes=100-", { start: 100, end: 999 }],
    ["bytes=-200", { start: 800, end: 999 }],
    ["bytes=0-5000", { start: 0, end: 999 }],
    ["bytes=999-999", { start: 999, end: 999 }],
    ["bytes=-5000", { start: 0, end: 999 }],
  ])("%s of a 1000-byte file", (header, expected) => {
    expect(parseRange(header, 1000)).toEqual(expected);
  });

  it.each(["bytes=1000-", "bytes=500-100", "bytes=-0", "bytes=2000-3000"])("%s can't be satisfied", (header) => {
    expect(parseRange(header, 1000)).toBe("invalid");
  });

  it.each([null, "", "bytes=-", "items=0-5", "bytes=0-5,10-15", "bytes=abc-def"])("%j is ignored and the whole file is sent", (header) => {
    expect(parseRange(header, 1000)).toBeNull();
  });
});

describe("media bookkeeping", () => {
  const image = (owner: Parameters<typeof insertMedia>[1]["owner"], kind: "image" | "video" = "image") => ({
    kind,
    mime: kind === "image" ? "image/jpeg" : "video/mp4",
    fileKey: `k/${Math.random().toString(36).slice(2)}.jpg`,
    bytes: 10,
    width: 1,
    height: 1,
    duration: null,
    originalName: "a.jpg",
    owner,
  });

  it("appends to a job that already has photos, keeping the order", () => {
    const db = makeDb();
    const job = addJob(db);
    const first = insertMedia(db, image({ jobId: job.id, sort: 0 }), NOW);
    const a = insertMedia(db, image({ draftKey: "d1" }), NOW);
    const b = insertMedia(db, image({ draftKey: "d1" }), NOW);
    expect(attachMedia(db, job.id, [b.id, a.id], { draftKey: "d1" }, 1)).toBe(2);
    expect(mediaByJob(db, [job.id]).get(job.id)!.map((m) => m.id)).toEqual([first.id, b.id, a.id]);
    expect(pendingMedia(db, { draftKey: "d1" })).toEqual([]);
  });

  it("reorders a job's media and ignores ids from other jobs", () => {
    const db = makeDb();
    const job = addJob(db);
    const other = addJob(db);
    const [a, b, c] = [0, 1, 2].map((sort) => insertMedia(db, image({ jobId: job.id, sort }), NOW));
    const foreign = insertMedia(db, image({ jobId: other.id, sort: 0 }), NOW);
    reorderMedia(db, job.id, [c.id, foreign.id, a.id]);
    expect(mediaByJob(db, [job.id]).get(job.id)!.map((m) => m.id)).toEqual([c.id, a.id, b.id]);
    expect(mediaByJob(db, [other.id]).get(other.id)!.map((m) => m.id)).toEqual([foreign.id]);
  });

  it("caps how many photos and videos one form can hold", () => {
    const db = makeDb();
    const owner = { draftKey: "d1" };
    for (let i = 0; i < 12; i++) insertMedia(db, image(owner), NOW);
    expect(() => assertRoomFor(db, "image", pendingMedia(db, owner))).toThrowError(/up to 12 photos/);
    expect(() => assertRoomFor(db, "video", pendingMedia(db, owner))).not.toThrow();
    for (let i = 0; i < 7; i++) {
      expect(() => assertRoomFor(db, "video", pendingMedia(db, owner))).not.toThrow();
      insertMedia(db, image(owner, "video"), NOW);
    }
    expect(() => assertRoomFor(db, "video", pendingMedia(db, owner))).toThrowError(/up to 7 videos/);
  });

  it("sweeps up week-old uploads that never reached a job, and nothing else", () => {
    const db = makeDb();
    const job = addJob(db);
    const kept = insertMedia(db, image({ jobId: job.id, sort: 0 }), NOW - 30 * DAY);
    const stale = insertMedia(db, image({ draftKey: "old" }), NOW - 8 * DAY);
    const recent = insertMedia(db, image({ draftKey: "new" }), NOW - HOUR);
    expect(sweepOrphanMedia(db, NOW)).toEqual([stale.file_key]);
    const left = (db.prepare("SELECT id FROM media ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    expect(left.sort()).toEqual([kept.id, recent.id].sort());
  });
});

describe("postcode lookup", () => {
  const body = {
    status: 200,
    result: {
      postcode: "L20 3BN",
      outcode: "L20",
      latitude: 53.448561,
      longitude: -2.984635,
      admin_district: "Sefton",
      admin_ward: "Bootle East",
      region: "North West",
      bua: "Bootle (Sefton)",
      country: "England",
    },
  };

  function fake(responses: (Response | Error)[]): { fetcher: Fetcher; calls: string[] } {
    const calls: string[] = [];
    const fetcher: Fetcher = async (url) => {
      calls.push(url);
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      if (next instanceof Error) throw next;
      return next;
    };
    return { fetcher, calls };
  }

  it("finds a postcode, tidies the place name and caches the answer", async () => {
    const db = makeDb();
    const { fetcher, calls } = fake([Response.json(body)]);
    const first = await lookupPostcode(db, " l20 3bn ", NOW, fetcher);
    expect(first).toEqual({ ok: true, result: { postcode: "L20 3BN", outcode: "L20", lat: 53.448561, lng: -2.984635, town: "Bootle", areaLabel: "Bootle East, Bootle" } });
    expect(calls).toEqual(["https://api.postcodes.io/postcodes/L20%203BN"]);
    // Second time round it doesn't touch the network.
    expect(await lookupPostcode(db, "L203BN", NOW + DAY, fetcher)).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("rejects something that isn't a postcode without asking the service", async () => {
    const db = makeDb();
    const { fetcher, calls } = fake([]);
    expect(await lookupPostcode(db, "Manchester", NOW, fetcher)).toEqual({ ok: false, reason: "invalid" });
    expect(await lookupPostcode(db, "", NOW, fetcher)).toEqual({ ok: false, reason: "invalid" });
    expect(calls).toEqual([]);
  });

  it("remembers that a postcode doesn't exist", async () => {
    const db = makeDb();
    const { fetcher, calls } = fake([Response.json({ status: 404, error: "Postcode not found" }, { status: 404 })]);
    expect(await lookupPostcode(db, "ZZ99 9ZZ", NOW, fetcher)).toEqual({ ok: false, reason: "not_found" });
    expect(await lookupPostcode(db, "ZZ99 9ZZ", NOW, fetcher)).toEqual({ ok: false, reason: "not_found" });
    expect(calls).toHaveLength(1);
  });

  it("reports the service being down as unavailable, and tries again next time", async () => {
    const db = makeDb();
    const { fetcher, calls } = fake([new Error("ECONNREFUSED"), new Response("oops", { status: 503 }), Response.json(body)]);
    expect(await lookupPostcode(db, "L20 3BN", NOW, fetcher)).toEqual({ ok: false, reason: "unavailable" });
    expect(await lookupPostcode(db, "L20 3BN", NOW, fetcher)).toEqual({ ok: false, reason: "unavailable" });
    expect((await lookupPostcode(db, "L20 3BN", NOW, fetcher)).ok).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("treats a postcode with no coordinates (Channel Islands, Isle of Man) as not found", async () => {
    const db = makeDb();
    const { fetcher } = fake([Response.json({ status: 200, result: { ...body.result, postcode: "JE2 3AB", latitude: null, longitude: null } })]);
    expect(await lookupPostcode(db, "JE2 3AB", NOW, fetcher)).toEqual({ ok: false, reason: "not_found" });
  });

  it("finds the nearest postcode to a point and returns null over open sea or when offline", async () => {
    const db = makeDb();
    const online = fake([Response.json({ status: 200, result: [body.result] })]);
    expect((await reverseGeocode(db, 53.4486, -2.9846, NOW, online.fetcher))?.postcode).toBe("L20 3BN");
    expect(online.calls[0]).toContain("lon=-2.9846&lat=53.4486");

    const sea = fake([Response.json({ status: 200, result: null })]);
    expect(await reverseGeocode(db, 54.2, -4.9, NOW, sea.fetcher)).toBeNull();

    const offline = fake([new Error("offline")]);
    expect(await reverseGeocode(db, 51.5, -0.1, NOW, offline.fetcher)).toBeNull();
  });

  it.each([
    [{ admin_district: "Manchester", admin_ward: "Chorlton", region: "North West", bua: "Manchester" }, "Manchester", "Chorlton, Manchester"],
    [{ admin_district: "Lambeth", admin_ward: "Clapham Town", region: "London", bua: "Lambeth" }, "London", "Clapham Town, London"],
    [{ admin_district: "Leeds", admin_ward: "Kirkstall", region: "Yorkshire and The Humber", bua: "Leeds (Leeds)" }, "Leeds", "Kirkstall, Leeds"],
    [{ admin_district: "Sefton", admin_ward: "Bootle East", region: "North West", bua: "Bootle (Sefton)" }, "Bootle", "Bootle East, Bootle"],
    [{ admin_district: "Eden", admin_ward: null, region: "North West", bua: null }, "Eden", "Eden"],
    [{ admin_district: "Blackpool", admin_ward: "Blackpool", region: "North West", bua: "Blackpool" }, "Blackpool", "Blackpool"],
    [{ admin_district: null, admin_ward: null, region: null, bua: null }, "", ""],
  ])("names %j as %s / %s", (input, town, areaLabel) => {
    expect(describePlace(input)).toEqual({ town, areaLabel });
  });
});

describe("formatting", () => {
  it("shows money the way a quote would be written", () => {
    expect(formatPence(9500)).toBe("£95");
    expect(formatPence(125000)).toBe("£1,250");
    expect(formatPence(12550)).toBe("£125.50");
    expect(formatPence(5)).toBe("£0.05");
  });

  it("describes a budget in one phrase", () => {
    expect(formatBudget(null, null)).toBe("Budget open");
    expect(formatBudget(100, 250)).toBe("£100 – £250");
    expect(formatBudget(null, 150)).toBe("Up to £150");
    expect(formatBudget(2500, null)).toBe("£2,500+");
    expect(formatBudget(300, 300)).toBe("£300");
    expect(formatBudget(0, 100)).toBe("£0 – £100");
  });

  it("reads a typed price into pence", () => {
    expect(parsePounds("95")).toBe(9500);
    expect(parsePounds("£1,250.50")).toBe(125050);
    expect(parsePounds(" 80.5 ")).toBe(8050);
    expect(parsePounds("0.07")).toBe(7);
    expect(parsePounds("19.99")).toBe(1999);
    expect(parsePounds("")).toBeNull();
    expect(parsePounds("abc")).toBeNull();
    expect(parsePounds("12.345")).toBeNull();
    expect(parsePounds("-50")).toBeNull();
    expect(parsePounds("1e5")).toBeNull();
  });

  it("normalises UK postcodes", () => {
    expect(normalisePostcode("m1 1ae")).toBe("M1 1AE");
    expect(normalisePostcode("SW1A1AA")).toBe("SW1A 1AA");
    expect(normalisePostcode("  fy1   4bj ")).toBe("FY1 4BJ");
    expect(normalisePostcode("L18 9SQ")).toBe("L18 9SQ");
    expect(normalisePostcode("M21")).toBeNull();
    expect(normalisePostcode("12345")).toBeNull();
    expect(normalisePostcode("")).toBeNull();
    expect(outcodeOf("m21 9fu")).toBe("M21");
    expect(outcodeOf("SW1A 1AA")).toBe("SW1A");
  });

  it("turns phone numbers into something WhatsApp accepts", () => {
    expect(phoneDigits("07700 900123")).toBe("447700900123");
    expect(phoneDigits("+44 7700 900123")).toBe("447700900123");
    expect(phoneDigits("0044 7700 900123")).toBe("447700900123");
    expect(phoneDigits("(01632) 960-123")).toBe("441632960123");
  });

  it("slugifies names for links", () => {
    expect(slugify("Hartley Plumbing & Heating")).toBe("hartley-plumbing-and-heating");
    expect(slugify("  Zoë's Décor!! ")).toBe("zoe-s-decor");
    expect(slugify("---")).toBe("");
    expect(slugify("a".repeat(80)).length).toBe(40);
    expect(slugify("ends with dash at the cut-off point -x")).not.toMatch(/-$/);
  });

  it("tells the time in human terms", () => {
    expect(timeAgo(NOW - 20_000, NOW)).toBe("just now");
    expect(timeAgo(NOW - 12 * 60_000, NOW)).toBe("12 min ago");
    expect(timeAgo(NOW - 3 * HOUR, NOW)).toBe("3h ago");
    expect(timeAgo(NOW - 30 * HOUR, NOW)).toBe("yesterday");
    expect(timeAgo(NOW - 4 * DAY, NOW)).toBe("4 days ago");
    expect(timeAgo(NOW - 40 * DAY, NOW)).toMatch(/Oct 2026/);
    // A clock that is slightly ahead on the server shouldn't produce "-1 min ago".
    expect(timeAgo(NOW + 5000, NOW)).toBe("just now");

    expect(untilLabel(NOW + 5 * DAY, NOW)).toBe("in 5 days");
    expect(untilLabel(NOW + DAY, NOW)).toBe("in 1 day");
    expect(untilLabel(NOW + 5 * HOUR, NOW)).toBe("in 5 hours");
    expect(untilLabel(NOW + 30_000, NOW)).toBe("in 1 min");
    expect(untilLabel(NOW - 60_000, NOW)).toBe("expired just now");
    expect(untilLabel(NOW - 3 * DAY, NOW)).toBe("expired 3 days ago");
  });

  it("shortens and abbreviates names and text", () => {
    expect(initials("Dan Hartley")).toBe("DH");
    expect(initials("Cher")).toBe("CH");
    expect(initials("  ")).toBe("?");
    expect(firstName("  Priya  Shah ")).toBe("Priya");
    expect(excerpt("Short", 20)).toBe("Short");
    expect(excerpt("The quick brown fox jumps over the lazy dog", 20)).toBe("The quick brown fox…");
    expect(excerpt("Line one\n\nLine two", 50)).toBe("Line one Line two");
  });
});

describe("a picture's size, read from its header", () => {
  const u32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const le16 = (n: number) => Buffer.from([n & 255, (n >> 8) & 255]);
  const le24 = (n: number) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);
  const png = (width: number, height: number) => Buffer.concat([PNG, u32(width), u32(height), Buffer.alloc(5)]);
  const riff = (form: string, rest: Buffer) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x40, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from(form), Buffer.from([0x20, 0, 0, 0]), rest, Buffer.alloc(16)]);
  /** A JPEG's opening: its marker, an "application" segment, then the frame header that says how big it is. */
  const jpeg = (width: number, height: number, frame = 0xc0) =>
    Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, frame, 0, 11, 8]), Buffer.from([height >> 8, height & 255, width >> 8, width & 255]), Buffer.alloc(8)]);

  it("is found in each kind of picture a phone or a scanner makes", () => {
    expect(pictureSize(png(333, 222), "image/png")).toEqual({ width: 333, height: 222 });
    expect(pictureSize(jpeg(1200, 1600), "image/jpeg")).toEqual({ width: 1200, height: 1600 });
    // Progressive JPEGs keep it in a different segment.
    expect(pictureSize(jpeg(640, 480, 0xc2), "image/jpeg")).toEqual({ width: 640, height: 480 });
    expect(pictureSize(riff("VP8 ", Buffer.concat([Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a]), le16(640), le16(480)])), "image/webp")).toEqual({ width: 640, height: 480 });
    expect(pictureSize(riff("VP8X", Buffer.concat([Buffer.alloc(4), le24(1999), le24(999)])), "image/webp")).toEqual({ width: 2000, height: 1000 });
    // A real (lossless) WebP, 321 by 123.
    expect(pictureSize(Buffer.from("UklGRigAAABXRUJQVlA4TBsAAAAvQIEeAAdQsiJXpv8BBWkbMPVvvzsR/U/uv7IA", "base64"), "image/webp")).toEqual({ width: 321, height: 123 });
    // And a real photo: one of the demo ones.
    expect(pictureSize(readFileSync(path.join(__dirname, "..", "..", "seed", "media", "leak-tap.jpg")), "image/jpeg")).toEqual({ width: 1200, height: 1600 });
  });

  it("reads what a file claims, however small the file: that is how an absurd one is caught", () => {
    expect(pictureSize(png(100_000, 100_000), "image/png")).toEqual({ width: 100_000, height: 100_000 });
    expect(pictureSize(jpeg(65_535, 65_535), "image/jpeg")).toEqual({ width: 65_535, height: 65_535 });
  });

  it("is nothing at all for bytes that only start like a picture", () => {
    for (const [bytes, mime] of [
      [PNG, "image/png"],
      [png(0, 50), "image/png"],
      [JPEG, "image/jpeg"],
      [Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 1, 2]), Buffer.alloc(20)]), "image/jpeg"],
      [Buffer.concat([Buffer.from([0xff, 0xd8, 0x00, 0x00]), Buffer.alloc(20)]), "image/jpeg"],
      [WEBP, "image/webp"],
      [riff("VP8 ", Buffer.alloc(10)), "image/webp"],
      [riff("JUNK", Buffer.alloc(10)), "image/webp"],
      [png(10, 10), "image/gif"],
      [Buffer.alloc(0), "image/png"],
    ] as const) {
      expect(pictureSize(bytes, mime), `${mime} ${bytes.length}`).toBeNull();
    }
  });
});
