import { describe, expect, it } from "vitest";
import { blurbOf, publicMap } from "@/server/views";
import { addJob, makeDb, NOW } from "./helpers";

const media = (db: ReturnType<typeof makeDb>, jobId: string, kind: "image" | "video", thumb: string | null) =>
  db
    .prepare("INSERT INTO media (id, job_id, kind, mime, file_key, thumb_key, bytes, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)")
    .run(`${kind}${jobId}`.slice(0, 20), jobId, kind, kind === "image" ? "image/jpeg" : "video/mp4", `${kind}.bin`, thumb, NOW);

describe("the public map", () => {
  it("shows open, real jobs only, with a rough point, a short description and no customer details", () => {
    const db = makeDb();
    const job = addJob(db, { description: "The kitchen tap drips all night and the washer needs replacing, ideally before the weekend because we have guests coming over to stay for the whole of the following week." });
    const shown = publicMap(db);
    expect(shown.map((j) => j.id)).toEqual([job.id]);
    const [one] = shown;
    expect(one.blurb!.length).toBeLessThanOrEqual(141);
    expect(one.blurb!.endsWith("…")).toBe(true);
    expect(one.lat).toBe(Math.round(job.approx_lat * 100) / 100);
    const text = JSON.stringify(one);
    for (const secret of [job.customer_name, job.customer_phone, job.customer_email, job.postcode, job.address_line].filter(Boolean)) expect(text).not.toContain(secret);

    db.prepare("UPDATE jobs SET status = 'paused' WHERE id = ?").run(job.id);
    expect(publicMap(db)).toEqual([]);
    db.prepare("UPDATE jobs SET status = 'open', is_demo = 1 WHERE id = ?").run(job.id);
    expect(publicMap(db)).toEqual([]);
  });

  it("gives a photo an address, and a video only its poster frame", () => {
    const db = makeDb();
    const job = addJob(db);
    media(db, job.id, "image", null);
    media(db, job.id, "video", "poster.jpg");
    const [one] = publicMap(db);
    const video = one.media.find((m) => m.kind === "video")!;
    expect(video.url).toBeNull();
    expect(video.thumbUrl).toMatch(/\?v=thumb$/);
    expect(one.media.find((m) => m.kind === "image")!.url).toMatch(/^\/api\/public\/media\//);
  });

  it("drops a description that reads like a way to get in touch", () => {
    expect(blurbOf("Ring me on 07700 900123 about the boiler")).toBeNull();
    expect(blurbOf("Email me at a@b.com")).toBeNull();
    expect(blurbOf("Boiler won't fire")).toBe("Boiler won't fire");
  });
});
