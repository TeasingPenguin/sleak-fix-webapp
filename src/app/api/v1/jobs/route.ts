import { apiJobSchema } from "@/lib/schemas";
import { jobsPostedBy, postedJob, postJob } from "@/server/apikeys";
import { db, secret } from "@/server/app";
import { AppError, badRequest } from "@/server/errors";
import { lookupPostcode } from "@/server/geo";
import { handle, json, readJson, requireApiKey } from "@/server/http";
import { mediaByJob } from "@/server/jobs";
import { apiJob } from "@/server/views";

/** The jobs this key has added, newest first. `?externalId=` finds one. */
export const GET = handle(async (request) => {
  const key = requireApiKey(request);
  const posted = jobsPostedBy(db(), key, request.nextUrl.searchParams.get("externalId"));
  const media = mediaByJob(db(), posted.map((p) => p.job.id));
  return json({ jobs: posted.map((p) => apiJob(p.job, p.externalId, media.get(p.job.id) ?? [])) });
});

/** Adds a job. Sending the same `externalId` again answers with the job it already made. */
export const POST = handle(async (request) => {
  const key = requireApiKey(request);
  const input = await readJson(request, apiJobSchema);
  let job = postedJob(db(), key, input.externalId);
  let created = false;
  if (!job) {
    const found = await lookupPostcode(db(), input.postcode, Date.now());
    if (!found.ok && found.reason === "unavailable") throw new AppError(503, "lookup_unavailable", "Postcode lookup isn't available right now. Try again shortly.");
    if (!found.ok) throw badRequest("We couldn't find that postcode.", { postcode: "We couldn't find that postcode" });
    ({ job, created } = postJob(db(), key, input, found.result, Date.now(), secret()));
  }
  const media = mediaByJob(db(), [job.id]).get(job.id) ?? [];
  return json({ job: apiJob(job, input.externalId, media), created }, { status: created ? 201 : 200 });
});
