import { cancelRequestSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { requestCancel, withdrawCancel } from "@/server/cancels";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireLink } from "@/server/http";
import { getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";

type Ctx = { params: Promise<{ token: string }> };

function jobOf(token: string) {
  const link = requireLink(token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : null;
  if (!job) throw notFound("That job isn't available.");
  return job;
}

/** The customer asks to cancel. Nothing is cancelled until the tradesman agrees or the admin decides. */
export const POST = handle(async (request, { params }: Ctx) => {
  const job = jobOf((await params).token);
  const { reason } = await readJson(request, cancelRequestSchema);
  requestCancel(db(), job.id, reason ?? "", Date.now());
  return json({ ok: true }, { status: 201 });
});

/** The customer changes their mind while it waits. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  withdrawCancel(db(), jobOf((await params).token).id, Date.now());
  return json({ ok: true });
});
