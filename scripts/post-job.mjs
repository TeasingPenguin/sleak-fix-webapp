// Adds a job to Sleak Fix, with any photos and videos, through its API. It needs Node 20 or newer and nothing else.
//
//   SLEAKFIX_API_KEY=sfk_... node post-job.mjs job.json photo1.jpg video.mp4
//
// job.json is what the developer guide calls the job, without `draft` or `mediaIds`. The first file is the cover.
// SLEAKFIX_URL is the site's address, if it isn't https://sleakfix.com.
import { randomUUID } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import path from "node:path";

const key = process.env.SLEAKFIX_API_KEY;
const base = `${(process.env.SLEAKFIX_URL || "https://sleakfix.com").replace(/\/+$/, "")}/api/v1`;
const [jobFile, ...files] = process.argv.slice(2);
if (!key || !jobFile) {
  console.error("Usage: SLEAKFIX_API_KEY=sfk_... node post-job.mjs job.json [photo or video ...]");
  process.exit(2);
}

async function ask(method, url, body, type) {
  const res = await fetch(`${base}${url}`, { method, body, headers: { authorization: `Bearer ${key}`, "user-agent": "sleakfix-post-job", ...(type ? { "content-type": type } : {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 1000)}`);
  return JSON.parse(text);
}

async function sendWhole(draft, file) {
  return (await ask("POST", `/media?draft=${draft}`, await readFile(file), "application/octet-stream")).media.id;
}

// Videos go in parts of 32 MB, because nothing over 100 MB gets through in one request. A part that fails is sent again.
const PART = 32 * 1024 * 1024;
async function sendVideo(draft, file) {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    if (size === 0) throw new Error(`${file} is empty.`);
    const upload = randomUUID();
    let offset = 0;
    let tries = 0;
    for (;;) {
      const part = Buffer.alloc(Math.min(PART, size - offset));
      await handle.read(part, 0, part.length, offset);
      let res = null;
      let problem = "";
      try {
        res = await fetch(`${base}/media?draft=${draft}&kind=video&upload=${upload}&offset=${offset}&total=${size}`, { method: "POST", body: part, headers: { authorization: `Bearer ${key}`, "user-agent": "sleakfix-post-job", "content-type": "application/octet-stream" } });
        problem = await res.text();
      } catch (error) {
        res = null;
        problem = error.message;
      }
      const answer = (() => {
        try {
          return JSON.parse(problem);
        } catch {
          return {};
        }
      })();
      if (res?.ok && answer.media) return answer.media.id;
      if (res?.ok && answer.received > offset) {
        offset = answer.received;
        tries = 0;
        continue;
      }
      const again = !res || res.status === 429 || (res.status >= 500 && res.status !== 507) || answer.error === "part_busy" || answer.error === "uploads_full" || answer.error === "part_offset";
      if (!again || ++tries > 6) throw new Error(`${res?.status ?? "No answer"}: ${problem.slice(0, 1000)}`);
      if (answer.error === "part_offset") offset = answer.at;
      await new Promise((resolve) => setTimeout(resolve, Math.min(30, 2 ** tries) * 1000));
    }
  } finally {
    await handle.close();
  }
}

try {
  const job = JSON.parse(await readFile(jobFile, "utf8"));
  // Asked first, so running it again doesn't upload everything again.
  const before = (await ask("GET", `/jobs?externalId=${encodeURIComponent(job.externalId ?? "")}`)).jobs[0];
  if (before) {
    console.log(JSON.stringify({ job: before, created: false }, null, 2));
  } else {
    const draft = randomUUID();
    const mediaIds = [];
    for (const file of files) {
      const video = [".mp4", ".mov", ".webm"].includes(path.extname(file).toLowerCase());
      mediaIds.push(await (video ? sendVideo(draft, file) : sendWhole(draft, file)));
    }
    const body = JSON.stringify({ ...job, ...(mediaIds.length > 0 ? { draft, mediaIds } : {}) });
    console.log(JSON.stringify(await ask("POST", "/jobs", body, "application/json"), null, 2));
  }
} catch (error) {
  console.error(`The job wasn't confirmed. ${error.message}\nIt's safe to run this again with the same externalId.`);
  process.exitCode = 1;
}
