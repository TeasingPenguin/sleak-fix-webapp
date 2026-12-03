import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db, KeptFileRow } from "@/server/db";
import { deleteJob, insertMedia, setJobStatus } from "@/server/jobs";
import { assertBackedUp, backupUntil, keepFiles, keptUrl, sixMonthsAfter, storageState, takeStock } from "@/server/keeper";
import { r2Config, signedUrl, type R2 } from "@/server/r2";
import { addWorkPhoto } from "@/server/workphotos";
import { addJob, awardedJob, DAY, makeDb, NOW, tempDir } from "./helpers";

// The one thing that must never happen: this server's copy of a video going before both others are known to be good.

let server: Server;
let r2: R2;
/** What R2 has, and how it should misbehave. */
let files: Map<string, Buffer>;
let trouble: { refuse?: RegExp; damage?: RegExp; locked?: boolean; drop?: boolean };
let puts: string[];

beforeEach(async () => {
  files = new Map();
  trouble = {};
  puts = [];
  (globalThis as { __sleakfixKeeperWaits?: unknown }).__sleakfixKeeperWaits = undefined;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  server = createServer(async (req, res) => {
    const key = req.url as string;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (trouble.drop) return req.socket.destroy();
    if (req.method === "PUT") {
      puts.push(key);
      if (trouble.refuse?.test(key)) return res.writeHead(503).end();
      const body = Buffer.concat(chunks);
      files.set(key, trouble.damage?.test(key) ? body.subarray(1) : body);
      return res.writeHead(200).end();
    }
    if (req.method === "DELETE") {
      if (trouble.locked && key.startsWith("/backup/")) return res.writeHead(409).end();
      files.delete(key);
      return res.writeHead(204).end();
    }
    const file = files.get(key);
    if (!file) return res.writeHead(404).end();
    return res.writeHead(200, { "content-length": file.length, etag: `"${createHash("md5").update(file).digest("hex")}"` }).end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  r2 = r2Config({ R2_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET: "main", R2_BACKUP_BUCKET: "backup" }) as R2;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  vi.restoreAllMocks();
});

function store(root: string, key: string): string {
  mkdirSync(path.dirname(path.join(root, key)), { recursive: true });
  writeFileSync(path.join(root, key), `the film called ${key}`);
  return path.join(root, key);
}

function jobVideo(db: Db, root: string) {
  const job = addJob(db);
  insertMedia(db, { kind: "video", mime: "video/mp4", fileKey: "2026/12/a.mp4", bytes: 5, width: null, height: null, duration: null, originalName: "", owner: { jobId: job.id, sort: 0 }, scrubbed: true }, NOW);
  return { job, full: store(root, "2026/12/a.mp4") };
}

function workFiles(db: Db, root: string) {
  const { job, tradesman } = awardedJob(db);
  setJobStatus(db, job.id, "in_progress", NOW);
  const won = { ...job, status: "in_progress" as const };
  addWorkPhoto(db, won, tradesman, { phase: "before", mime: "image/jpeg", fileKey: "2026/12/w.jpg", bytes: 5 }, "tradesman", NOW);
  addWorkPhoto(db, won, tradesman, { phase: "after", mime: "video/mp4", fileKey: "2026/12/w.mp4", bytes: 5 }, "tradesman", NOW);
  return { job, tradesman, photo: store(root, "2026/12/w.jpg"), film: store(root, "2026/12/w.mp4") };
}

const row = (db: Db, key: string) => db.prepare("SELECT * FROM kept_files WHERE file_key = ?").get(key) as KeptFileRow;

describe("moving files to R2", () => {
  it("deletes this server's video only once both copies are there, and can then play it", async () => {
    const db = makeDb();
    const root = tempDir();
    const { job, full } = jobVideo(db, root);
    expect(() => assertBackedUp(db, job.id)).toThrowError(expect.objectContaining({ code: "backing_up" }));
    expect(keptUrl(db, r2, "2026/12/a.mp4", "video/mp4", "GET", NOW)).toBeNull();
    await keepFiles(db, r2, root, NOW);
    expect([...files.keys()].sort()).toEqual(["/backup/job/2026/12/a.mp4", "/main/2026/12/a.mp4"]);
    expect(existsSync(full)).toBe(false);
    expect(keptUrl(db, r2, "2026/12/a.mp4", "video/mp4", "GET", NOW)).toContain("/main/2026/12/a.mp4?");
    expect(keptUrl(db, null, "2026/12/a.mp4", "video/mp4", "GET", NOW)).toBeNull();
    expect(() => assertBackedUp(db, job.id)).not.toThrow();
    expect(storageState(db, r2, NOW)).toEqual({ on: true, waiting: 0, stuck: 0 });
    await keepFiles(db, r2, root, NOW + 1000);
    expect(puts).toHaveLength(2);
  });

  it.each([
    ["the backup is refused", { refuse: /^\/backup/ }],
    ["the main copy is refused", { refuse: /^\/main/ }],
    ["the backup arrives damaged", { damage: /^\/backup/ }],
    ["the main copy arrives damaged", { damage: /^\/main/ }],
    ["the connection drops", { drop: true }],
  ])("keeps the video here when %s, and manages it later", async (_name, problem) => {
    const db = makeDb();
    const root = tempDir();
    const { full } = jobVideo(db, root);
    trouble = problem;
    await keepFiles(db, r2, root, NOW);
    expect(existsSync(full)).toBe(true);
    expect(row(db, "2026/12/a.mp4").local_gone_at).toBeNull();
    expect(storageState(db, r2, Date.now() + 10 * 365 * DAY).stuck).toBe("refuse" in problem && problem.refuse?.test("/main") ? 0 : "damage" in problem && problem.damage?.test("/main") ? 0 : 1);
    trouble = {};
    await keepFiles(db, r2, root, NOW + 1000);
    expect(existsSync(full), "it waits before trying again").toBe(true);
    await keepFiles(db, r2, root, NOW + 6 * 60_000);
    expect(existsSync(full)).toBe(false);
    expect(files.get("/main/2026/12/a.mp4")?.equals(files.get("/backup/job/2026/12/a.mp4") as Buffer)).toBe(true);
  });

  it("doesn't send a locked backup again when the answer to it was lost", async () => {
    const db = makeDb();
    const root = tempDir();
    const { full } = jobVideo(db, root);
    await keepFiles(db, r2, root, NOW);
    writeFileSync(full, "the film called 2026/12/a.mp4");
    db.prepare("UPDATE kept_files SET backup_at = NULL, local_gone_at = NULL").run();
    await keepFiles(db, r2, root, NOW + 1000);
    expect(puts).toHaveLength(2);
    expect(existsSync(full)).toBe(false);
  });

  it("leaves photos of the work here, with a backup, and moves the videos", async () => {
    const db = makeDb();
    const root = tempDir();
    const { photo, film } = workFiles(db, root);
    await keepFiles(db, r2, root, NOW);
    expect([...files.keys()].sort()).toEqual(["/backup/work/2026/12/w.jpg", "/backup/work/2026/12/w.mp4", "/main/2026/12/w.mp4"]);
    expect([existsSync(photo), existsSync(film)]).toEqual([true, false]);
  });
});

describe("deleting", () => {
  it("takes the video down at once and keeps its backup for 30 days", async () => {
    const db = makeDb();
    const root = tempDir();
    const { job } = jobVideo(db, root);
    await keepFiles(db, r2, root, NOW);
    deleteJob(db, job.id, NOW);
    await keepFiles(db, r2, root, NOW + 1000);
    expect([...files.keys()]).toEqual(["/backup/job/2026/12/a.mp4"]);
    expect(keptUrl(db, r2, "2026/12/a.mp4", "video/mp4", "GET", NOW)).toBeNull();
    await keepFiles(db, r2, root, NOW + 29 * DAY);
    expect(files.size).toBe(1);
    // Still locked: left alone, and asked again later.
    trouble = { locked: true };
    await keepFiles(db, r2, root, NOW + 31 * DAY);
    expect([files.size, row(db, "2026/12/a.mp4") !== undefined]).toEqual([1, true]);
    trouble = {};
    await keepFiles(db, r2, root, NOW + 32 * DAY);
    expect([files.size, row(db, "2026/12/a.mp4")]).toEqual([0, undefined]);
  });

  it("copies a file again if its job is put back", async () => {
    const db = makeDb();
    const root = tempDir();
    const { job, full } = jobVideo(db, root);
    await keepFiles(db, r2, root, NOW);
    const [j, m] = [db.prepare("SELECT * FROM jobs").get(), db.prepare("SELECT * FROM media").get()] as Record<string, unknown>[];
    deleteJob(db, job.id, NOW);
    await keepFiles(db, r2, root, NOW + 1000);
    for (const [table, r] of [["jobs", j], ["media", m]] as const) db.prepare(`INSERT INTO ${table} (${Object.keys(r).join(",")}) VALUES (${Object.keys(r).map(() => "?").join(",")})`).run(...Object.values(r));
    writeFileSync(full, "the film called 2026/12/a.mp4");
    await keepFiles(db, r2, root, NOW + 10 * 60_000);
    expect([...files.keys()].sort()).toEqual(["/backup/job/2026/12/a.mp4", "/main/2026/12/a.mp4"]);
    expect(row(db, "2026/12/a.mp4")).toMatchObject({ gone_at: null, main_gone_at: null });
  });
});

describe("before and afters", () => {
  it("are kept for six months from the job being finished, even once it's deleted", async () => {
    const db = makeDb();
    const root = tempDir();
    const { job } = workFiles(db, root);
    await keepFiles(db, r2, root, NOW);
    setJobStatus(db, job.id, "completed", NOW + DAY);
    await keepFiles(db, r2, root, NOW + DAY);
    deleteJob(db, job.id, NOW + 2 * DAY);
    await keepFiles(db, r2, root, NOW + 2 * DAY);
    expect([...files.keys()].sort()).toEqual(["/backup/work/2026/12/w.jpg", "/backup/work/2026/12/w.mp4"]);
    const end = sixMonthsAfter(NOW + DAY);
    await keepFiles(db, r2, root, end - DAY);
    expect(files.size).toBe(2);
    await keepFiles(db, r2, root, end + DAY);
    expect(files.size).toBe(0);
  });

  it("come off a finished job after six months, but not while its tradesman is still to be paid or if it's reopened", () => {
    const db = makeDb();
    const { job, tradesman } = workFiles(db, tempDir());
    takeStock(db, NOW);
    // Not finished: never, however long it takes.
    expect(takeStock(db, NOW + 900 * DAY)).toEqual([]);
    setJobStatus(db, job.id, "completed", NOW);
    takeStock(db, NOW);
    setJobStatus(db, job.id, "in_progress", NOW + DAY);
    takeStock(db, NOW + DAY);
    setJobStatus(db, job.id, "completed", NOW + 100 * DAY);
    takeStock(db, NOW + 100 * DAY);
    expect(takeStock(db, sixMonthsAfter(NOW) + DAY)).toEqual([]);
    db.prepare("INSERT INTO invoices (id, number, job_id, tradesman_id, job_ref, job_title, job_area, amount_pence, vat_mode, status, created_at, updated_at) VALUES ('i', 'INV-9', ?, ?, '', '', '', 1, 'none', 'due', ?, ?)").run(job.id, tradesman.id, NOW, NOW);
    const end = sixMonthsAfter(NOW + 100 * DAY) + DAY;
    expect(takeStock(db, end)).toEqual([]);
    db.prepare("UPDATE invoices SET status = 'paid'").run();
    setJobStatus(db, job.id, "archived", end);
    expect(takeStock(db, end).sort()).toEqual(["2026/12/w.jpg", "2026/12/w.mp4"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_photos").get()).toEqual({ n: 0 });
  });

  it("count six calendar months, and from being deleted if the job was never finished", () => {
    expect(new Date(sixMonthsAfter(Date.UTC(2026, 7, 31))).toISOString().slice(0, 10)).toBe("2027-02-28");
    expect(new Date(sixMonthsAfter(Date.UTC(2026, 11, 1))).toISOString().slice(0, 10)).toBe("2027-06-01");
    expect(backupUntil({ work: 1, finished_at: null, gone_at: NOW })).toBe(sixMonthsAfter(NOW));
    expect(backupUntil({ work: 1, finished_at: null, gone_at: null })).toBeNull();
  });
});

describe("the settings and links", () => {
  it("is off unless every setting is there, and only talks to R2", () => {
    const all = { R2_ENDPOINT: "https://abc.eu.r2.cloudflarestorage.com", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "b", R2_BUCKET: "c", R2_BACKUP_BUCKET: "d" };
    expect(r2Config(all)).not.toBeNull();
    for (const name of Object.keys(all)) expect(r2Config({ ...all, [name]: "" })).toBeNull();
    expect(r2Config({ ...all, R2_BACKUP_BUCKET: "c" })).toBeNull();
    for (const R2_ENDPOINT of ["https://evil.example", "http://abc.eu.r2.cloudflarestorage.com", "https://abc.r2.cloudflarestorage.com.evil.example"]) expect(r2Config({ ...all, R2_ENDPOINT })).toBeNull();
  });

  it("signs the one file, for the time given, and never shows the secret", () => {
    const at = { mime: "video/mp4", seconds: 60, now: NOW };
    const url = signedUrl(r2, "2026/12/a.mp4", at);
    const other = signedUrl(r2, "2026/12/b.mp4", at);
    const signature = (u: string) => new URL(u).searchParams.get("X-Amz-Signature");
    expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("60");
    expect(signature(url)).not.toBe(signature(other));
    expect(url).not.toContain("secret");
  });
});
