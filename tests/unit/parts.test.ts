import { existsSync, readdirSync, readFileSync, utimesSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/schemas";
import { KEEP_FREE_BYTES, takePart } from "@/server/parts";
import { tempDir } from "./helpers";

// Big videos arrive in parts. What matters: the file comes out exactly as it was sent whatever
// goes wrong on the way, nobody can fill the disk, and one person's parts never touch another's.

const NOW = Date.now();
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(12), Buffer.from("the rest of the film, in order")]);
const plenty = async () => KEEP_FREE_BYTES * 10;

const streamOf = (...chunks: Buffer[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(new Uint8Array(chunk));
      c.close();
    },
  });

function sender(root: string, owner = "link:a", upload = "upload-number-0001", whole = VIDEO, free = plenty) {
  return (offset: number, end: number, body: ReadableStream<Uint8Array> | null = streamOf(whole.subarray(offset, end)), now = NOW) =>
    takePart({ root, owner, part: { upload, offset, total: whole.length }, body, now, free });
}

const waiting = (root: string) => readdirSync(path.join(root, "parts"));

describe("a video sent in parts", () => {
  it("comes out exactly as it was sent", async () => {
    const root = tempDir();
    const send = sender(root);
    expect(await send(0, 20)).toEqual({ received: 20 });
    expect(await send(20, 40)).toEqual({ received: 40 });
    const { file } = await send(40, VIDEO.length);
    expect(file).toMatchObject({ bytes: VIDEO.length, sniffed: { kind: "video" } });
    expect(readFileSync(path.join(root, file!.fileKey)).equals(VIDEO)).toBe(true);
    expect(waiting(root)).toEqual([]);
  });

  it("says where to carry on from when a part is repeated or skipped, and is unharmed", async () => {
    const root = tempDir();
    const send = sender(root);
    await expect(send(20, 40)).rejects.toMatchObject({ code: "part_offset", extra: { at: 0 } });
    await send(0, 20);
    await expect(send(0, 20)).rejects.toMatchObject({ code: "part_offset", extra: { at: 20 } });
    await expect(send(30, 40)).rejects.toMatchObject({ code: "part_offset", extra: { at: 20 } });
    const { file } = await send(20, VIDEO.length);
    expect(readFileSync(path.join(root, file!.fileKey)).equals(VIDEO)).toBe(true);
  });

  it("forgets a part that was cut off half way, and takes it again", async () => {
    const root = tempDir();
    const send = sender(root);
    await send(0, 20);
    let pulls = 0;
    const cut = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls++ === 0) c.enqueue(new Uint8Array(Buffer.from("rubbish")));
        else c.error(new Error("connection lost"));
      },
    });
    await expect(send(20, 40, cut)).rejects.toMatchObject({ status: 400 });
    const { file } = await send(20, VIDEO.length);
    expect(readFileSync(path.join(root, file!.fileKey)).equals(VIDEO)).toBe(true);
  });

  it("takes only one of two copies of the same part sent at once", async () => {
    const root = tempDir();
    const send = sender(root);
    const both = await Promise.allSettled([send(0, 20), send(0, 20)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const { file } = await send(20, VIDEO.length);
    expect(readFileSync(path.join(root, file!.fileKey)).equals(VIDEO)).toBe(true);
  });

  it("refuses what isn't a video, more than was promised, an empty part and one that's too big, keeping none of it", async () => {
    const root = tempDir();
    await expect(sender(root)(0, 20, streamOf(Buffer.from("<html>not a film at all</html>")))).rejects.toMatchObject({ status: 415 });
    await expect(sender(root)(0, 20, streamOf(VIDEO, VIDEO))).rejects.toMatchObject({ status: 400 });
    await expect(sender(root)(0, 20, streamOf())).rejects.toMatchObject({ status: 400 });
    const big = Buffer.alloc(LIMITS.partMaxBytes + 1);
    VIDEO.copy(big);
    await expect(sender(root, "link:a", "upload-number-0001", Buffer.concat([big, VIDEO]))(0, big.length)).rejects.toMatchObject({ status: 413 });
    expect(waiting(root)).toEqual([]);
  });

  it("keeps two people's uploads apart, even under the same name", async () => {
    const root = tempDir();
    await sender(root, "link:a")(0, 20);
    await expect(sender(root, "link:b")(20, 40)).rejects.toMatchObject({ code: "part_offset", extra: { at: 0 } });
    // Nothing anybody sends ends up in a file name.
    await sender(root, "../../x", "../../../etc/passwd")(0, 20);
    expect(waiting(root).every((n) => /^[0-9a-f]{24}-[0-9a-f]{24}-\d+\.mp4$/.test(n))).toBe(true);
  });
});

describe("the disk", () => {
  it("always has some kept free, counting what unfinished uploads have still to send", async () => {
    const root = tempDir();
    const free = async () => KEEP_FREE_BYTES + VIDEO.length + 10;
    await sender(root, "link:a", "upload-number-0001", VIDEO, free)(0, 20);
    await expect(sender(root, "link:b", "upload-number-0002", VIDEO, free)(0, 20)).rejects.toMatchObject({ status: 507 });
    const full = async () => KEEP_FREE_BYTES - 1;
    await expect(sender(root, "link:a", "upload-number-0001", VIDEO, full)(20, 40)).rejects.toMatchObject({ status: 507 });
    expect(waiting(root)).toHaveLength(1);
  });

  it("counts uploads that start at the same moment", async () => {
    const root = tempDir();
    const free = async () => KEEP_FREE_BYTES + VIDEO.length + 30;
    const all = await Promise.allSettled([1, 2, 3, 4].map((n) => sender(root, `link:${n}`, "upload-number-0001", VIDEO, free)(0, 20)));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("lets one person have only a few unfinished videos, making room by dropping one they've left", async () => {
    const root = tempDir();
    const start = (n: number, now = NOW) => sender(root, "link:a", `upload-number-000${n}`)(0, 20, undefined, now);
    for (const n of [1, 2, 3]) await start(n);
    await expect(start(4)).rejects.toMatchObject({ code: "uploads_full" });
    await sender(root, "link:b")(0, 20);
    await start(4, NOW + 90_000);
    expect(waiting(root)).toHaveLength(4);
  });

  it("clears out uploads abandoned hours ago when the next one starts", async () => {
    const root = tempDir();
    await sender(root, "link:a")(0, 20);
    const [old] = waiting(root);
    const longAgo = (NOW - 7 * 60 * 60_000) / 1000;
    utimesSync(path.join(root, "parts", old), longAgo, longAgo);
    await sender(root, "link:b")(0, 20);
    expect(existsSync(path.join(root, "parts", old))).toBe(false);
  });
});
