import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { awardedJob, createLink, expect, openWizard, SEED_MEDIA, STUB, test, visitor } from "./support/fixtures";

const run = promisify(execFile);
const PLACE = "+53.4776-002.2332/";

/** A real video made `mb` bigger with empty space, with a place written right at its end. */
function bigVideo(mb: number): Buffer {
  const pad = Buffer.alloc(mb * 1024 * 1024);
  pad.writeUInt32BE(pad.length, 0);
  pad.write("free", 4, "latin1");
  pad.write(PLACE, pad.length - 40, "latin1");
  return Buffer.concat([readFileSync(path.join(SEED_MEDIA, "patio-walkround.mp4")), pad]);
}

/** What should come back: the same film, byte for byte, but for its box of notes and the place, both blanked. */
const cleaned = (video: Buffer) => {
  const copy = Buffer.from(video);
  copy.fill(0, copy.indexOf(PLACE), copy.indexOf(PLACE) + PLACE.length);
  const notes = copy.indexOf("udta");
  copy.fill(0, notes + 4, notes - 4 + copy.readUInt32BE(notes - 4));
  copy.write("free", notes, "latin1");
  return copy;
};

test("a big video carries on after a part fails and after the last answer is lost, and arrives once", async ({ admin, browser }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(path.join(tmpdir(), "sleakfix-big-"));
  const video = bigVideo(20);
  writeFileSync(path.join(dir, "walk.mp4"), video);
  const link = await createLink(admin, "Vic Video");
  const { page, context } = await visitor(browser, { mobile: true });
  await openWizard(page, link.token);
  await page.getByTestId("category-tiling").click();
  await page.getByLabel("Give it a short title").fill("Big video");
  await page.getByLabel("Describe the job").fill("A long video of everything that needs doing.");
  await page.getByTestId("wizard-next").click();

  const offsets: number[] = [];
  let lost = false;
  await page.route(/\/uploads\?.*upload=/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
    offsets.push(offset);
    // The second part never gets there. The last one does, but its answer doesn't get back.
    if (offsets.length === 2) return route.abort("connectionreset");
    if (offset === 16 * 1024 * 1024 && !lost) {
      lost = true;
      await route.fetch();
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.getByTestId("upload-input").setInputFiles(path.join(dir, "walk.mp4"));
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(1, { timeout: 60_000 });
  const part = 8 * 1024 * 1024;
  expect(offsets).toEqual([0, part, part, 2 * part, 2 * part]);

  const state = (await (await context.request.get(`/api/c/${link.token}`)).json()) as { pending: { url: string }[] };
  expect(state.pending).toHaveLength(1);
  const stored = await (await context.request.get(state.pending[0].url)).body();
  expect(stored.equals(cleaned(video))).toBe(true);
  rmSync(dir, { recursive: true });
  await context.close();
});

test("a tradesman's before video, and the API script, send big videos too", async ({ admin, baseURL }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(path.join(tmpdir(), "sleakfix-big-"));
  const video = bigVideo(40);
  writeFileSync(path.join(dir, "walk.mp4"), video);

  const { job, trade } = await awardedJob(admin, "Big before video", "Bev Before", "Before Building");
  await admin.post(`/api/t/${trade.urlKey}/jobs/${job.id}/progress`, { data: { action: "confirm" } });
  const half = 30 * 1024 * 1024;
  const to = (offset: number) => `/api/t/${trade.urlKey}/jobs/${job.id}/photos?phase=before&kind=video&upload=before-video-00001&offset=${offset}&total=${video.length}`;
  const headers = { "content-type": "application/octet-stream" };
  expect((await admin.post(to(0), { data: video.subarray(0, half), headers })).status()).toBe(202);
  const done = await admin.post(to(half), { data: video.subarray(half), headers });
  expect(done.status(), await done.text()).toBe(201);
  const stored = (await done.json()) as { url: string; kind: string };
  expect(stored.kind).toBe("video");
  expect((await (await admin.get(stored.url)).body()).equals(cleaned(video))).toBe(true);

  const made = await admin.post("/api/admin/api-keys", { data: { name: "Big video script" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { key } = (await made.json()) as { key: string };
  writeFileSync(path.join(dir, "job.json"), JSON.stringify({ externalId: "ghl:big-video", title: "Big video from the script", description: "Sent with the script, in parts.", category: "plumbing", postcode: "M1 1AE" }));
  const { stdout } = await run("node", [path.resolve("scripts/post-job.mjs"), path.join(dir, "job.json"), path.join(dir, "walk.mp4")], { env: { ...process.env, SLEAKFIX_API_KEY: key, SLEAKFIX_URL: baseURL } });
  const posted = JSON.parse(stdout) as { created: boolean; job: { id: string; videos: number } };
  expect(posted).toMatchObject({ created: true, job: { videos: 1 } });
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; media: { url: string }[] }[] };
  const url = feed.jobs.find((j) => j.id === posted.job.id)!.media[0].url;
  expect((await (await admin.get(url)).body()).equals(cleaned(video))).toBe(true);
  rmSync(dir, { recursive: true });
});

test("seven videos chosen together all arrive, even after three cancelled uploads", async ({ admin, browser }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(path.join(tmpdir(), "sleakfix-seven-"));
  const video = bigVideo(9);
  const files = Array.from({ length: 8 }, (_, n) => path.join(dir, `clip-${n + 1}.mp4`));
  for (const file of files) writeFileSync(file, video);
  const link = await createLink(admin, "Sev Seven");
  const { page, context } = await visitor(browser, { mobile: true });
  // Three that were started and given up on.
  for (const n of [1, 2, 3]) {
    const res = await context.request.post(`/api/c/${link.token}/uploads?kind=video&upload=given-up-on-000${n}&offset=0&total=${video.length}`, { data: video.subarray(0, 1024 * 1024), headers: { "content-type": "application/octet-stream" } });
    expect(res.status()).toBe(202);
  }
  await openWizard(page, link.token);
  await page.getByTestId("category-tiling").click();
  await page.getByLabel("Give it a short title").fill("Seven videos");
  await page.getByLabel("Describe the job").fill("Seven long videos of everything that needs doing.");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("upload-input").setInputFiles(files);
  // The eighth is left out, and the rest wait their turn.
  await expect(page.getByText("You can add up to 12 photos and 7 videos. 1 file was left out.")).toBeVisible();
  await expect(page.locator('[data-testid="upload-tile"][data-status="done"]')).toHaveCount(7, { timeout: 180_000 });
  await expect(page.locator('[data-testid="upload-tile"][data-status="error"]')).toHaveCount(0);
  rmSync(dir, { recursive: true });
  await context.close();
});

test("a job's video and a before video move to R2, still play, and their backups outlive the job", async ({ admin, adminPage }) => {
  test.setTimeout(120_000);
  const video = bigVideo(1);
  const headers = { "content-type": "application/octet-stream" };
  const kept = async () => ((await (await fetch(`${STUB}/r2-kept`)).json()) as { files: string[] }).files;
  const { job, trade } = await awardedJob(admin, "Kept in R2", "Rory Two", "Rory Storage");
  await admin.post(`/api/t/${trade.urlKey}/jobs/${job.id}/progress`, { data: { action: "confirm" } });
  const before = await admin.post(`/api/t/${trade.urlKey}/jobs/${job.id}/photos?phase=before&kind=video`, { data: video, headers });
  expect(before.status(), await before.text()).toBe(201);
  const work = (await before.json()) as { url: string };
  const draftKey = "keptinr2draft1";
  const up = await admin.post(`/api/admin/uploads?draft=${draftKey}&kind=video`, { data: video, headers });
  const { media } = (await up.json()) as { media: { id: string; url: string } };
  expect((await admin.patch(`/api/admin/jobs/${job.id}`, { data: { draftKey, mediaIds: [media.id] } })).ok()).toBe(true);

  for (const url of [work.url, media.url]) {
    // Once it has moved, its address sends whoever is allowed to see it to a link that runs out.
    await expect.poll(async () => (await admin.get(url, { maxRedirects: 0 })).status(), { timeout: 20_000 }).toBe(302);
    const moved = await admin.get(url, { maxRedirects: 0 });
    expect(moved.headers()["cache-control"]).toBe("no-store");
    expect(moved.headers().location).toMatch(/^http:\/\/127\.0\.0\.1:3311\/e2e-videos\/.*X-Amz-Expires=7200/);
    expect((await (await admin.get(url)).body()).equals(cleaned(video))).toBe(true);
    const some = await admin.get(url, { headers: { range: "bytes=100-199" } });
    expect([some.status(), (await some.body()).equals(cleaned(video).subarray(100, 200))]).toEqual([206, true]);
    const tail = await admin.get(url, { headers: { range: "bytes=-50" } });
    expect([tail.status(), (await tail.body()).equals(cleaned(video).subarray(-50))]).toEqual([206, true]);
    expect((await admin.get(url, { headers: { range: `bytes=${video.length + 10}-` } })).status()).toBe(416);
    // And the page's security policy lets it play, and skip about.
    const at = await adminPage.evaluate(async (src) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = src;
      await new Promise((ok, no) => {
        v.onloadeddata = ok;
        v.onerror = () => no(new Error("it wouldn't play"));
      });
      await new Promise((ok) => {
        v.onseeked = ok;
        v.currentTime = v.duration / 2;
      });
      return v.currentTime;
    }, url);
    expect(at).toBeGreaterThan(0);
  }
  const stranger = await fetch(new URL(media.url, adminPage.url()), { redirect: "manual" });
  expect(stranger.status).toBe(401);

  const names = await Promise.all([work.url, media.url].map(async (url) => new URL((await admin.get(url, { maxRedirects: 0 })).headers().location).pathname.replace("/e2e-videos/", "")));
  expect((await admin.delete(`/api/admin/jobs/${job.id}`)).ok()).toBe(true);
  await expect.poll(async () => (await kept()).filter((f) => names.some((n) => f === `/e2e-videos/${n}`)), { timeout: 20_000 }).toEqual([]);
  expect(await kept()).toEqual(expect.arrayContaining([`/e2e-backup/work/${names[0]}`, `/e2e-backup/job/${names[1]}`]));

  await adminPage.getByTestId("admin-menu").click();
  await adminPage.getByTestId("menu-connections").click();
  await expect(adminPage.getByTestId("connection-storage")).toHaveAttribute("data-on", "true");
});
