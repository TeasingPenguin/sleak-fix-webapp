// Gets a job's files back out of the backup, even after the job has been deleted.
//
//   node --env-file=.env.local scripts/get-backup.mjs                      lists every job with a backup
//   node --env-file=.env.local scripts/get-backup.mjs SF-1010 ./somewhere  saves that job's files there
//
// It only reads. Nothing is put back on the site: add the files to a job with Edit.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { ask, r2Config } from "../src/server/r2.ts";

const r2 = r2Config();
if (!r2) {
  console.error("R2 isn't connected. Run it with --env-file=.env.local from the app's folder.");
  process.exit(2);
}
const db = new Database(path.join(process.env.DATA_DIR || "data", "sleakfix.db"), { readonly: true });
const [ref, folder] = process.argv.slice(2);
if (!ref) {
  for (const row of db.prepare("SELECT job_ref, job_title, COUNT(*) AS files, MAX(gone_at) AS gone FROM kept_files WHERE backup_at IS NOT NULL GROUP BY job_id ORDER BY job_ref").all()) {
    console.log(`${row.job_ref}  ${row.job_title}  ${row.files} ${row.files === 1 ? "file" : "files"}${row.gone ? "  (some deleted)" : ""}`);
  }
} else if (!folder) {
  console.error("Say where to save them, like: get-backup.mjs SF-1010 ./somewhere");
  process.exitCode = 2;
} else {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const rows = db.prepare("SELECT * FROM kept_files WHERE job_ref = ? AND backup_at IS NOT NULL ORDER BY created_at").all(ref);
  if (rows.length === 0) console.log("There's no backup for that job.");
  for (const [n, row] of rows.entries()) {
    const to = path.join(folder, `${ref}-${row.phase || "job"}-${n + 1}${path.extname(row.file_key)}`);
    const part = `${to}.part`;
    const answer = await ask(r2, "GET", r2.backup, `${row.work ? "work" : "job"}/${row.file_key}`);
    if (answer.statusCode !== 200) {
      answer.resume();
      console.error(`${to}: R2 answered ${answer.statusCode}`);
      process.exitCode = 1;
      continue;
    }
    const hash = createHash("md5");
    const check = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(answer, check, createWriteStream(part, { mode: 0o600 }));
    if (hash.digest("hex") !== row.md5) {
      await rm(part);
      console.error(`${to}: the copy doesn't match, so it wasn't saved`);
      process.exitCode = 1;
      continue;
    }
    await rename(part, to);
    console.log(to);
  }
}
