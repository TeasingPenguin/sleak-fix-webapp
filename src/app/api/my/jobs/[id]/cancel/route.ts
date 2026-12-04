import { cancelRequestSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { requestCancel, withdrawCancel } from "@/server/cancels";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";

type Ctx = { params: Promise<{ id: string }> };

async function jobOf(id: string) {
  const account = await requireCustomer();
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  return job;
}

/** A signed-in customer asks to cancel. Nothing is cancelled until the tradesman agrees or the admin decides. */
export const POST = handle(async (request, { params }: Ctx) => {
  const job = await jobOf((await params).id);
  const { reason } = await readJson(request, cancelRequestSchema);
  requestCancel(db(), job.id, reason ?? "", Date.now());
  return json({ ok: true }, { status: 201 });
});

/** They change their mind while it waits. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  withdrawCancel(db(), (await jobOf((await params).id)).id, Date.now());
  return json({ ok: true });
});
