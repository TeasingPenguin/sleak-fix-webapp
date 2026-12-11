import { describe, expect, it } from "vitest";
import { apiGuide } from "@/lib/api-guide";
import { apiJobSchema } from "@/lib/schemas";
import { API_LIMITS, apiDraft, assertFewWaiting, createApiKey, findApiKey, jobsPostedBy, listApiKeys, postJob, revokeApiKey } from "@/server/apikeys";
import type { Db } from "@/server/db";
import { createJob, deleteJob, insertMedia, mediaByJob } from "@/server/jobs";
import { adminFeed, apiJob } from "@/server/views";
import { DAY, JOB, makeDb, NOW, SECRET } from "./helpers";
import { originWords } from "@/lib/origin";

const PLACE = { postcode: "M21 9FU", outcode: "M21", lat: JOB.lat, lng: JOB.lng, town: "Manchester", areaLabel: "Chorlton, Manchester" };
const input = (over: Record<string, unknown> = {}) => apiJobSchema.parse({ externalId: "ghl:one", title: JOB.title, description: JOB.description, category: "plumbing", postcode: "m219fu", customerName: "Priya Shah", addressLine: "41 Demo Street", customerPhone: "07700 900163", ...over });
const post = (db: Db, key: { id: string }, over: Record<string, unknown> = {}, now = NOW) => postJob(db, key, input(over), PLACE, now, SECRET);
const file = (db: Db, key: { id: string }, draft = "draft-one") =>
  insertMedia(db, { kind: "image", mime: "image/jpeg", fileKey: `f${Math.random()}`, bytes: 1, width: 1, height: 1, duration: null, originalName: "", owner: apiDraft(key, draft) }, NOW);

describe("API keys", () => {
  it("are kept as a hash, and stop working when turned off", () => {
    const db = makeDb();
    const { id, key } = createApiKey(db, "Alex", NOW);
    expect(key).toMatch(/^sfk_[A-Za-z0-9]{40}$/);
    expect(JSON.stringify([db.prepare("SELECT * FROM api_keys").all(), db.prepare("SELECT * FROM events").all(), listApiKeys(db)])).not.toContain(key);
    expect(findApiKey(db, key, NOW + 5)?.id).toBe(id);
    expect(listApiKeys(db)[0]).toMatchObject({ name: "Alex", hint: key.slice(-4), lastUsedAt: NOW + 5, jobs: 0 });
    expect(findApiKey(db, `${key.slice(0, -1)}!`, NOW)).toBeUndefined();
    revokeApiKey(db, id, NOW);
    expect(findApiKey(db, key, NOW)).toBeUndefined();
    expect(listApiKeys(db)).toEqual([]);
    expect(() => revokeApiKey(db, id, NOW)).toThrow(/already/);
    // Turned off while its postcode was being looked up.
    expect(() => post(db, { id })).toThrow(/isn't valid/);
  });
});

describe("adding a job with a key", () => {
  it("waits for the admin, and tells the tool nothing about the customer", () => {
    const db = makeDb();
    const key = createApiKey(db, "Alex", NOW);
    const { job, created } = post(db, key);
    expect(created).toBe(true);
    expect(job).toMatchObject({ status: "paused", postcode: "M21 9FU", customer_phone: "07700 900163", is_demo: 0 });
    expect(Object.keys(apiJob(job, "ghl:one", [])).sort()).toEqual(["createdAt", "externalId", "id", "photos", "ref", "status", "title", "videos"]);
    expect(post(db, key, { externalId: "ghl:two", status: "open" }).job.status).toBe("open");
    expect(db.prepare("SELECT summary FROM events WHERE job_id = ?").get(job.id)).toEqual({ summary: expect.stringContaining("Alex added SF-") });
  });

  it("is told apart on the admin's board from one the admin typed in or the customer posted", () => {
    const db = makeDb();
    const key = createApiKey(db, "Claude (T3)", NOW);
    const { job } = post(db, key);
    const typed = createJob(db, { ...JOB }, { now: NOW, secret: SECRET, source: "admin" });
    const origins = new Map(adminFeed(db, NOW).jobs.map((j) => [j.id, j.origin]));
    expect(origins.get(job.id)).toEqual({ how: "api", keyName: "Claude (T3)" });
    expect(origins.get(typed.id)).toEqual({ how: "admin", keyName: null });
    expect(originWords({ how: "api", keyName: "Claude (T3)" })).toMatchObject({ short: "Added by API", customer: false });
    expect(originWords({ how: "link", keyName: null })).toMatchObject({ short: "Customer posted", customer: true });
    // Revoking the key doesn't make the job look like the admin's own.
    revokeApiKey(db, key.id, NOW);
    expect(adminFeed(db, NOW).jobs.find((j) => j.id === job.id)?.origin.how).toBe("api");
  });

  it("never makes a second job from the same thing, even once the first is deleted", () => {
    const db = makeDb();
    const key = createApiKey(db, "Alex", NOW);
    const other = createApiKey(db, "Sam", NOW);
    const { job } = post(db, key);
    expect(post(db, key, { title: "Something else" })).toMatchObject({ created: false, job: { id: job.id, title: JOB.title } });
    expect(() => post(db, other)).toThrow(/another key/);
    expect(jobsPostedBy(db, other, null)).toEqual([]);
    expect(jobsPostedBy(db, key, "ghl:one")).toHaveLength(1);
    deleteJob(db, job.id, NOW);
    expect(() => post(db, key)).toThrow(/deleted/);
    expect(jobsPostedBy(db, key, null)).toEqual([]);
  });

  it("takes its own files, in order, or adds nothing", () => {
    const db = makeDb();
    const key = createApiKey(db, "Alex", NOW);
    const other = createApiKey(db, "Sam", NOW);
    const [a, b] = [file(db, key), file(db, key)];
    const theirs = file(db, other);
    for (const mediaIds of [[a.id, theirs.id], [a.id, "nothing"]]) expect(() => post(db, key, { draft: "draft-one", mediaIds })).toThrow(/weren't found/);
    expect(() => post(db, key, { draft: "draft-two", mediaIds: [a.id] })).toThrow(/weren't found/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    const { job } = post(db, key, { draft: "draft-one", mediaIds: [b.id, a.id, b.id] });
    expect(mediaByJob(db, [job.id]).get(job.id)?.map((m) => m.id)).toEqual([b.id, a.id]);
  });

  it("refuses what would give the customer away, wherever tradesmen would read it", () => {
    const db = makeDb();
    const key = createApiKey(db, "Alex", NOW);
    for (const field of ["title", "description", "scopeIn", "scopeOut"]) {
      for (const words of ["Call me on 07700 900163 please", "Email priya@example.com please", "Thanks, Priya Shah", "We're at 41 Demo Street", "The house is in M21 9FU", "The house is in m219fu"]) expect(() => post(db, key, { [field]: words }), `${field}: ${words}`).toThrow(/Take out/);
    }
    expect(() => post(db, key, { accessNotes: "Ring 07700 900163 at the gate" })).toThrow(/Take out/);
    // An ordinary word that's also somebody's first name is fine.
    expect(post(db, key, { customerName: "Will", description: "It will need a new waste pipe." }).created).toBe(true);
  });

  it("has limits, and the day's limit passes", () => {
    const db = makeDb();
    const key = createApiKey(db, "Alex", NOW);
    for (let i = 0; i < API_LIMITS.jobsADay; i++) post(db, key, { externalId: `ghl:${i}-job` });
    expect(() => post(db, key, { externalId: "ghl:over" })).toThrow(/50 jobs a day/);
    expect(post(db, key, { externalId: "ghl:0-job" }).created).toBe(false);
    expect(post(db, key, { externalId: "ghl:over" }, NOW + DAY + 1).created).toBe(true);

    for (let i = 0; i < API_LIMITS.filesWaiting; i++) file(db, key, `draft-${i}-long`);
    expect(() => assertFewWaiting(db, key)).toThrow(/waiting for a job/);
    expect(() => assertFewWaiting(db, createApiKey(db, "Sam", NOW))).not.toThrow();
  });

  it("refuses fields it doesn't know, a missing externalId or postcode, and files with no draft", () => {
    const good = { externalId: "ghl:one", title: "A title", description: "Long enough to say.", category: "other", postcode: "M21 9FU" };
    expect(apiJobSchema.safeParse(good).success).toBe(true);
    for (const bad of [{ descripton: "x" }, { customerPricePence: 1 }, { externalId: undefined }, { postcode: "" }, { status: "completed" }, { mediaIds: ["a"] }, { budgetMin: 5, budgetMax: 1 }]) expect(apiJobSchema.safeParse({ ...good, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });

  it("the guide covers every field and the real limits", () => {
    const guide = apiGuide("https://fix.example");
    for (const field of Object.keys(apiJobSchema.shape)) expect(guide).toContain(`\`${field}\``);
    expect(guide).toContain(`${API_LIMITS.jobsADay} jobs and upload ${API_LIMITS.filesADay} files`);
  });
});
