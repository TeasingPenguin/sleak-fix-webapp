import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { haversineMiles } from "@/server/geo";
import { listJobs } from "@/server/jobs";
import { listLinks } from "@/server/links";
import { hasDemoData, removeDemoData, seedDemo } from "@/server/seed";
import { listTradesmen } from "@/server/tradesmen";
import { adminFeed, tradeFeed } from "@/server/views";
import { addJob, addTradesman, makeDb, NOW, SECRET, tempDir } from "./helpers";
import type { TradesmanRow } from "@/server/db";

const MEDIA_DIR = path.join(import.meta.dirname, "..", "..", "seed", "media");

function seeded() {
  const db = makeDb();
  const uploadsRoot = tempDir();
  const created = seedDemo(db, { now: NOW, secret: SECRET, uploadsRoot, mediaDir: MEDIA_DIR });
  return { db, uploadsRoot, created };
}

describe("demo data", () => {
  it("puts one job in London, Blackpool, Manchester and Leeds, and two in Liverpool", () => {
    const { db, created } = seeded();
    expect(created).toBe(true);
    const towns = listJobs(db)
      .map((j) => j.town)
      .sort();
    expect(towns).toEqual(["Blackpool", "Leeds", "Liverpool", "Liverpool", "London", "Manchester"]);
    expect(listJobs(db).every((j) => j.status === "open" && j.is_demo === 1)).toBe(true);
  });

  it("pins each job inside the city it names", () => {
    const { db } = seeded();
    const centres: Record<string, { lat: number; lng: number }> = {
      London: { lat: 51.5074, lng: -0.1278 },
      Blackpool: { lat: 53.8175, lng: -3.0357 },
      Manchester: { lat: 53.4808, lng: -2.2426 },
      Leeds: { lat: 53.8008, lng: -1.5491 },
      Liverpool: { lat: 53.4084, lng: -2.9916 },
    };
    for (const job of listJobs(db)) {
      expect(haversineMiles(centres[job.town], job), `${job.ref} ${job.town}`).toBeLessThan(6);
    }
  });

  it("keeps the two Liverpool jobs far enough apart to separate when zoomed in", () => {
    const { db } = seeded();
    const [a, b] = listJobs(db).filter((j) => j.town === "Liverpool");
    const miles = haversineMiles(a, b);
    expect(miles).toBeGreaterThan(2);
    expect(miles).toBeLessThan(8);
  });

  it("gives every job a cover photo, and copies the files to the uploads folder", () => {
    const { db, uploadsRoot } = seeded();
    const feed = adminFeed(db, NOW);
    for (const job of feed.jobs) {
      expect(job.media.length, job.ref).toBeGreaterThan(0);
      expect(job.media[0].kind).toBe("image");
      expect(job.media[0].thumbUrl).toMatch(/\?v=thumb$/);
    }
    expect(feed.jobs.flatMap((j) => j.media).filter((m) => m.kind === "video")).toHaveLength(1);
    const keys = db.prepare("SELECT file_key, thumb_key FROM media").all() as { file_key: string; thumb_key: string }[];
    for (const { file_key, thumb_key } of keys) {
      expect(existsSync(path.join(uploadsRoot, file_key)), file_key).toBe(true);
      expect(existsSync(path.join(uploadsRoot, thumb_key)), thumb_key).toBe(true);
    }
  });

  it("includes tradesmen, prices and links in every state", () => {
    const { db } = seeded();
    expect(listTradesmen(db, SECRET)).toHaveLength(5);
    expect(adminFeed(db, NOW).jobs.reduce((n, j) => n + j.quotes.length, 0)).toBe(7);
    const statuses = listLinks(db, NOW)
      .map((l) => l.status)
      .sort();
    expect(statuses).toEqual(["active", "expired", "used", "used"]);
    expect(adminFeed(db, NOW).jobs.filter((j) => j.source === "customer")).toHaveLength(2);
  });

  it("uses only reserved drama phone numbers and example.com addresses", () => {
    const { db } = seeded();
    const feed = adminFeed(db, NOW);
    for (const job of feed.jobs) {
      expect(job.customer.phone).toMatch(/^07700 900\d{3}$/);
      if (job.customer.email) expect(job.customer.email).toMatch(/@example\.com$/);
    }
    for (const t of listTradesmen(db, SECRET)) expect(t.phone).toMatch(/^07700 900\d{3}$/);
  });

  it("shows every demo tradesman all six jobs, at approximate locations", () => {
    const { db } = seeded();
    for (const row of db.prepare("SELECT * FROM tradesmen").all() as TradesmanRow[]) {
      const feed = tradeFeed(db, row, NOW);
      expect(feed.jobs).toHaveLength(6);
      expect(feed.jobs.every((j) => j.approximate)).toBe(true);
      expect(JSON.stringify(feed)).not.toContain("07700 9001");
    }
  });

  it("runs once: a second start doesn't add the demo again", () => {
    const { db, uploadsRoot } = seeded();
    expect(seedDemo(db, { now: NOW, secret: SECRET, uploadsRoot, mediaDir: MEDIA_DIR })).toBe(false);
    expect(listJobs(db)).toHaveLength(6);
  });

  it("stays away from a database that already has real data in it", () => {
    const db = makeDb();
    addJob(db);
    expect(seedDemo(db, { now: NOW, secret: SECRET, uploadsRoot: tempDir(), mediaDir: MEDIA_DIR })).toBe(false);
    expect(listJobs(db)).toHaveLength(1);
    expect(hasDemoData(db)).toBe(false);
  });

  it("still seeds the jobs when the photo folder is missing", () => {
    const db = makeDb();
    expect(seedDemo(db, { now: NOW, secret: SECRET, uploadsRoot: tempDir(), mediaDir: "/nonexistent/folder" })).toBe(true);
    expect(listJobs(db)).toHaveLength(6);
    expect(db.prepare("SELECT COUNT(*) AS n FROM media").get()).toEqual({ n: 0 });
  });

  it("can be removed in one go without touching real jobs, tradesmen or links", () => {
    const { db } = seeded();
    const realJob = addJob(db, { title: "A real job" });
    const realTrade = addTradesman(db, "Real Person", "Real Trade Ltd").row;
    expect(hasDemoData(db)).toBe(true);

    const removed = removeDemoData(db);
    expect(removed).toMatchObject({ jobs: 6, tradesmen: 5, links: 4 });
    expect(removed.files.length).toBe(24);
    expect(new Set(removed.files).size).toBe(24);
    expect(hasDemoData(db)).toBe(false);

    expect(listJobs(db).map((j) => j.id)).toEqual([realJob.id]);
    expect(listTradesmen(db, SECRET).map((t) => t.id)).toEqual([realTrade.id]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM quotes").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM media").get()).toEqual({ n: 0 });
    // Only the real tradesman's "added" entry is left in the activity log.
    expect((db.prepare("SELECT summary FROM events").all() as { summary: string }[]).map((e) => e.summary)).toEqual(["Real Trade Ltd was added as a tradesman"]);
  });
});
