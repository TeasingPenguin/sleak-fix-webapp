import { describe, expect, it } from "vitest";
import { customerJobSchema, type CustomerJobInput } from "@/lib/schemas";
import { getJob, insertMedia, listJobs, mediaByJob, pendingMedia } from "@/server/jobs";
import { createLink, createTrackingLink, getLink, getLinkByToken, linkStatus, listLinks, patchLink, recordOpen, submitJobViaLink } from "@/server/links";
import { customerLinkState } from "@/server/views";
import { addJob, DAY, HOUR, JOB, makeDb, NOW, SECRET } from "./helpers";
import type { Db } from "@/server/db";

const LINK = { customerName: "Sarah Whitmore", customerPhone: "07700 900107", customerEmail: "", note: "", expiresInHours: 168 };

const INPUT: CustomerJobInput = customerJobSchema.parse({
  title: JOB.title,
  description: JOB.description,
  category: "plumbing",
  timeframe: "emergency",
  budgetMin: null,
  budgetMax: 150,
  propertyType: "house",
  customerType: "owner",
  accessNotes: "",
  customerName: "Sarah Whitmore",
  customerPhone: "07700 900107",
  customerEmail: "",
  preferredContact: "phone",
  addressLine: "9 Demo Close",
  postcode: "m21 9fu",
  town: "Manchester",
  areaLabel: "Chorlton, Manchester",
  lat: JOB.lat,
  lng: JOB.lng,
  mediaIds: [],
});

function upload(db: Db, owner: { linkId: string } | { draftKey: string }, name: string) {
  return insertMedia(
    db,
    { kind: "image", mime: "image/jpeg", fileKey: `2026/11/${name}.jpg`, bytes: 1000, width: 800, height: 600, duration: null, originalName: `${name}.jpg`, owner },
    NOW,
  );
}

describe("link status", () => {
  it("is active until the moment it expires", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    expect(link.expires_at).toBe(NOW + 7 * DAY);
    expect(linkStatus(link, NOW)).toBe("active");
    expect(linkStatus(link, NOW + 7 * DAY - 1)).toBe("active");
    expect(linkStatus(link, NOW + 7 * DAY)).toBe("expired");
  });

  it("revoked wins over everything else", () => {
    expect(linkStatus({ revoked_at: NOW, job_id: "j1", used_at: NOW, expires_at: NOW + DAY }, NOW)).toBe("revoked");
    expect(linkStatus({ revoked_at: NOW, job_id: null, used_at: null, expires_at: NOW - DAY }, NOW)).toBe("revoked");
  });

  it("a used link stays used after its expiry date, so the customer can keep tracking", () => {
    expect(linkStatus({ revoked_at: null, job_id: "j1", used_at: NOW, expires_at: NOW - 30 * DAY }, NOW)).toBe("used");
  });

  it("only looks up well-formed tokens", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    expect(getLinkByToken(db, link.token)?.id).toBe(link.id);
    expect(getLinkByToken(db, link.token.slice(0, 10))).toBeUndefined();
    expect(getLinkByToken(db, `${link.token}' OR '1'='1`)).toBeUndefined();
    expect(getLinkByToken(db, "")).toBeUndefined();
  });
});

describe("posting a job through a link", () => {
  it("creates the job, marks the link used and normalises the postcode", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    const job = submitJobViaLink(db, link.id, INPUT, NOW + HOUR, SECRET);

    expect(job.source).toBe("customer");
    expect(job.link_id).toBe(link.id);
    expect(job.status).toBe("open");
    expect(job.postcode).toBe("M21 9FU");
    expect(job.outcode).toBe("M21");
    expect(job.ref).toBe("SF-1001");

    const after = getLink(db, link.id)!;
    expect(after.job_id).toBe(job.id);
    expect(linkStatus(after, NOW + HOUR)).toBe("used");
  });

  it("refuses a second job from the same link", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    submitJobViaLink(db, link.id, INPUT, NOW, SECRET);
    expect(() => submitJobViaLink(db, link.id, INPUT, NOW, SECRET)).toThrowError(/already been sent/);
    expect(listJobs(db)).toHaveLength(1);
  });

  it("refuses an expired link", () => {
    const db = makeDb();
    const link = createLink(db, { ...LINK, expiresInHours: 24 }, NOW);
    expect(() => submitJobViaLink(db, link.id, INPUT, NOW + 24 * HOUR, SECRET)).toThrowError(/expired/);
    expect(listJobs(db)).toHaveLength(0);
  });

  it("refuses a revoked link, and works again once restored", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    patchLink(db, link.id, "revoke", NOW);
    expect(() => submitJobViaLink(db, link.id, INPUT, NOW, SECRET)).toThrowError(/no longer active/);
    patchLink(db, link.id, "restore", NOW);
    expect(submitJobViaLink(db, link.id, INPUT, NOW, SECRET).id).toBeTruthy();
  });

  it("an extended link works again after it had expired", () => {
    const db = makeDb();
    const link = createLink(db, { ...LINK, expiresInHours: 1 }, NOW);
    const later = NOW + 5 * HOUR;
    expect(linkStatus(getLink(db, link.id)!, later)).toBe("expired");
    const extended = patchLink(db, link.id, "extend", later, 48);
    expect(extended.expires_at).toBe(later + 48 * HOUR);
    expect(submitJobViaLink(db, link.id, INPUT, later, SECRET).id).toBeTruthy();
  });

  it("can't extend a link that has already been used", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    submitJobViaLink(db, link.id, INPUT, NOW, SECRET);
    expect(() => patchLink(db, link.id, "extend", NOW, 48)).toThrowError(/already been used/);
  });

  it("attaches the customer's photos in the order they chose, first one as the cover", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    const a = upload(db, { linkId: link.id }, "a");
    const b = upload(db, { linkId: link.id }, "b");
    const c = upload(db, { linkId: link.id }, "c");

    const job = submitJobViaLink(db, link.id, { ...INPUT, mediaIds: [c.id, a.id] }, NOW, SECRET);
    const media = mediaByJob(db, [job.id]).get(job.id)!;
    expect(media.map((m) => m.id)).toEqual([c.id, a.id]);
    // The one they removed from the form stays unattached and gets swept up later.
    expect(pendingMedia(db, { linkId: link.id }).map((m) => m.id)).toEqual([b.id]);
  });

  it("ignores photo ids that belong to a different link or to the admin", () => {
    const db = makeDb();
    const mine = createLink(db, LINK, NOW);
    const theirs = createLink(db, LINK, NOW);
    const own = upload(db, { linkId: mine.id }, "own");
    const stolen = upload(db, { linkId: theirs.id }, "stolen");
    const draft = upload(db, { draftKey: "admin-draft-1" }, "draft");
    const existingJob = addJob(db);
    const onJob = insertMedia(
      db,
      { kind: "image", mime: "image/jpeg", fileKey: "x.jpg", bytes: 1, width: 1, height: 1, duration: null, originalName: "x.jpg", owner: { jobId: existingJob.id, sort: 0 } },
      NOW,
    );

    const job = submitJobViaLink(db, mine.id, { ...INPUT, mediaIds: [stolen.id, draft.id, onJob.id, own.id, "nope"] }, NOW, SECRET);
    expect(mediaByJob(db, [job.id]).get(job.id)!.map((m) => m.id)).toEqual([own.id]);
    // Nothing was moved off the job it was already on.
    expect(mediaByJob(db, [existingJob.id]).get(existingJob.id)!.map((m) => m.id)).toEqual([onJob.id]);
  });
});

describe("what a link's page shows", () => {
  it("an unused link shows the form, prefilled, with any photos already uploaded", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    const photo = upload(db, { linkId: link.id }, "a");
    const state = customerLinkState(db, link, NOW);
    expect(state.status).toBe("active");
    if (state.status !== "active") return;
    expect(state.prefill.name).toBe("Sarah Whitmore");
    expect(state.pending.map((m) => m.id)).toEqual([photo.id]);
    expect(state.pending[0].url).toBe(`/api/c/${link.token}/media/${photo.id}`);
  });

  it("a used link shows the job; expired and revoked links show nothing about anyone", () => {
    const db = makeDb();
    const used = createLink(db, LINK, NOW);
    submitJobViaLink(db, used.id, INPUT, NOW, SECRET);
    const usedState = customerLinkState(db, getLink(db, used.id)!, NOW);
    expect(usedState.status).toBe("used");

    const expired = createLink(db, { ...LINK, expiresInHours: 1 }, NOW);
    expect(customerLinkState(db, expired, NOW + DAY)).toEqual({ status: "expired", expiresAt: expired.expires_at });

    const revoked = patchLink(db, createLink(db, LINK, NOW).id, "revoke", NOW);
    expect(customerLinkState(db, revoked, NOW)).toEqual({ status: "revoked" });
  });

  it("revoking a used link cuts off the tracking page", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    submitJobViaLink(db, link.id, INPUT, NOW, SECRET);
    const revoked = patchLink(db, link.id, "revoke", NOW);
    expect(customerLinkState(db, revoked, NOW)).toEqual({ status: "revoked" });
  });

  it("if the job is deleted the link stops showing anything", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    const job = submitJobViaLink(db, link.id, INPUT, NOW, SECRET);
    db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
    expect(customerLinkState(db, getLink(db, link.id)!, NOW)).toEqual({ status: "revoked" });
  });
});

describe("link housekeeping", () => {
  it("counts opens at most once a minute", () => {
    const db = makeDb();
    const link = createLink(db, LINK, NOW);
    recordOpen(db, getLink(db, link.id)!, NOW);
    recordOpen(db, getLink(db, link.id)!, NOW + 10_000);
    recordOpen(db, getLink(db, link.id)!, NOW + 61_000);
    const after = getLink(db, link.id)!;
    expect(after.open_count).toBe(2);
    expect(after.first_opened_at).toBe(NOW);
  });

  it("gives a hand-entered job a tracking link that can only ever show that job", () => {
    const db = makeDb();
    const job = addJob(db);
    const link = createTrackingLink(db, job, NOW);
    expect(linkStatus(link, NOW)).toBe("used");
    expect(getJob(db, job.id)?.link_id).toBe(link.id);
    // Asking again returns the same link rather than minting another.
    expect(createTrackingLink(db, getJob(db, job.id)!, NOW).id).toBe(link.id);
    expect(() => submitJobViaLink(db, link.id, INPUT, NOW, SECRET)).toThrowError(/already been sent/);
  });

  it("lists links newest first with their job", () => {
    const db = makeDb();
    const first = createLink(db, LINK, NOW);
    const second = createLink(db, { ...LINK, customerName: "Gary" }, NOW + 1000);
    const job = submitJobViaLink(db, first.id, INPUT, NOW + 2000, SECRET);
    const list = listLinks(db, NOW + 3000);
    expect(list.map((l) => l.id)).toEqual([second.id, first.id]);
    expect(list[1].job).toEqual({ id: job.id, ref: job.ref, title: job.title });
    expect(list[1].status).toBe("used");
    expect(list[0].status).toBe("active");
  });
});

describe("customer job validation", () => {
  const base = { ...INPUT, postcode: "M21 9FU" };

  it("accepts a complete job", () => {
    expect(customerJobSchema.safeParse(base).success).toBe(true);
  });

  it.each([
    ["no name", { customerName: "" }, "customerName"],
    ["no phone", { customerPhone: "" }, "customerPhone"],
    ["a phone number that is too short", { customerPhone: "0161" }, "customerPhone"],
    ["a title that is too short", { title: "ab" }, "title"],
    ["a one-word description", { description: "leak" }, "description"],
    ["a made-up category", { category: "wizardry" }, "category"],
    ["a postcode that isn't one", { postcode: "not a postcode" }, "postcode"],
    ["a location in France", { lat: 48.85, lng: 2.35 }, "lat"],
    ["latitude and longitude swapped", { lat: -2.28, lng: 53.43 }, "lat"],
    ["a budget that goes backwards", { budgetMin: 500, budgetMax: 100 }, "budgetMax"],
    ["a negative budget", { budgetMin: -5 }, "budgetMin"],
    ["a bad email", { customerEmail: "not-an-email" }, "customerEmail"],
    ["far too many photos", { mediaIds: Array.from({ length: 40 }, (_, i) => `m${i}`) }, "mediaIds"],
  ])("rejects %s", (_label, change, field) => {
    const result = customerJobSchema.safeParse({ ...base, ...change });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((i) => String(i.path[0]))).toContain(field);
  });

  it("trims whitespace and leaves an open-ended budget alone", () => {
    const parsed = customerJobSchema.parse({ ...base, title: "  Leaky tap  ", budgetMin: null, budgetMax: null });
    expect(parsed.title).toBe("Leaky tap");
    expect(parsed.budgetMin).toBeNull();
  });
});
