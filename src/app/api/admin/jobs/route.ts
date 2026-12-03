import { adminJobSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { logEvent } from "@/server/events";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { attachMedia, createJob } from "@/server/jobs";

/** The admin adding a job by hand, for a customer who rang or was quoted in person. */
export const POST = handle(async (request) => {
  await requireAdmin();
  const input = await readJson(request, adminJobSchema);
  const now = Date.now();
  const job = db().transaction(() => {
    const created = createJob(db(), input, { now, secret: secret(), source: "admin" });
    attachMedia(db(), created.id, input.mediaIds, { draftKey: input.draftKey });
    logEvent(db(), { type: "job.created", actor: "admin", jobId: created.id, summary: `You added ${created.ref} ${created.title}` }, now);
    return created;
  })();
  return json({ id: job.id, ref: job.ref }, { status: 201 });
});
