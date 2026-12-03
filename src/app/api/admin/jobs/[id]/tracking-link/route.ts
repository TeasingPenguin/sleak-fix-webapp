import { db } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { requireJob } from "@/server/jobs";
import { createTrackingLink } from "@/server/links";

type Ctx = { params: Promise<{ id: string }> };

/** Makes (or returns) the link a customer can use to follow a job the admin entered for them. */
export const POST = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const link = createTrackingLink(db(), requireJob(db(), id), Date.now());
  return json({ token: link.token });
});
