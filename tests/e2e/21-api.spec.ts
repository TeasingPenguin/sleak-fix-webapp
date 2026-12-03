import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { expect, mapReady, PASSCODE, test, visitor } from "./support/fixtures";

const run = promisify(execFile);

// A developer is given a key and adds a job with photos, using the script they'd really use.

test("a key made on a phone adds a job with clean photos, then is turned off", async ({ admin, browser, baseURL }) => {
  const { page, context } = await visitor(browser, { mobile: true });
  await page.request.post("/api/admin/login", { data: { passcode: PASSCODE } });
  await page.goto("/admin");
  await mapReady(page);
  await page.getByTestId("admin-menu").click();
  await page.getByTestId("menu-api-keys").click();
  const dialog = page.getByTestId("api-keys-dialog");
  await dialog.getByTestId("create-api-key").click();
  await expect(dialog).toContainText("Say who or what it's for");
  await dialog.getByLabel("Who or what is it for?").fill("Alex the developer");
  await dialog.getByTestId("create-api-key").click();
  const key = (await dialog.getByTestId("api-key-value").innerText()).trim();
  expect(key).toMatch(/^sfk_[A-Za-z0-9]{40}$/);
  const auth = { authorization: `Bearer ${key}` };

  // A sideways photo and a PNG, both saying where they were taken.
  const dir = mkdtempSync(path.join(tmpdir(), "sleakfix-api-"));
  const gps = { IFD0: { Make: "SECRETCAMERA" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "53/1 28/1 0/1" } };
  const blank = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#336699" } });
  writeFileSync(path.join(dir, "a.jpg"), await blank(3000, 1500).withExif(gps).withMetadata({ orientation: 6, exif: gps }).jpeg().toBuffer());
  const png = await blank(300, 200).withExif(gps).png().toBuffer();
  expect(png.includes("SECRETCAMERA")).toBe(true);
  writeFileSync(path.join(dir, "b.png"), png);
  writeFileSync(
    path.join(dir, "job.json"),
    JSON.stringify({ externalId: "ghl:e2e-message", title: "From a WhatsApp message", description: "The kitchen tap drips all night.", category: "plumbing", postcode: "M1 1AE", customerName: "Wanda Sender", customerPhone: "07700 900881", preferredContact: "whatsapp" }),
  );
  const send = async () => JSON.parse((await run("node", [path.resolve("scripts/post-job.mjs"), ...["job.json", "a.jpg", "b.png"].map((f) => path.join(dir, f))], { env: { ...process.env, SLEAKFIX_API_KEY: key, SLEAKFIX_URL: baseURL } })).stdout);
  const first = await send();
  expect(first).toMatchObject({ created: true, job: { status: "paused", photos: 2, externalId: "ghl:e2e-message" } });
  expect(await send()).toMatchObject({ created: false, job: { id: first.job.id } });

  const job = (await (await admin.get("/api/admin/feed")).json()).jobs.find((j: { id: string }) => j.id === first.job.id);
  expect(job).toMatchObject({ customer: { name: "Wanda Sender" } });
  expect(job.media.map((m: { width: number; height: number }) => [m.width, m.height])).toEqual([[1000, 2000], [300, 200]]);
  for (const media of job.media) {
    for (const url of [media.url, media.thumbUrl]) {
      const bytes = await (await admin.get(url)).body();
      const meta = await sharp(bytes).metadata();
      expect([meta.format, meta.exif, bytes.includes("SECRETCAMERA")]).toEqual(["jpeg", undefined, false]);
    }
  }

  const guide = await page.request.get("/api/v1/guide", { headers: auth });
  expect(await guide.text()).toContain("/api/v1/jobs");
  const typo = await page.request.post("/api/v1/jobs", { headers: auth, data: { externalId: "ghl:typo", titel: "x" } });
  expect(typo.status()).toBe(400);
  const fake = await page.request.post("/api/v1/media?draft=fake-draft", { headers: { ...auth, "content-type": "application/octet-stream" }, data: Buffer.from("<html>not a photo</html>") });
  expect(fake.status()).toBe(415);

  await page.screenshot({ path: ".playwright/shots/api-keys-made.png" });
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).not.toContainText(key);
  await page.screenshot({ path: ".playwright/shots/api-keys-list.png" });
  await dialog.getByTestId("api-key").filter({ hasText: "Alex the developer" }).getByTestId("revoke-api-key").click();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(dialog.getByTestId("api-key").filter({ hasText: "Alex the developer" })).toHaveCount(0);
  expect((await page.request.get("/api/v1/jobs", { headers: auth })).status()).toBe(401);
  await context.close();
});
