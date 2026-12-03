import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireCustomer } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { receiveThumb } from "@/server/media-http";
import { CUSTOMER_ACCOUNT_BASE } from "@/server/views";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = handle(async (request, { params }: Ctx) => {
  const { id } = await params;
  const account = await requireCustomer();
  const media = getMedia(db(), id);
  if (!media || media.job_id !== null || media.account_id !== account.id) throw notFound("That upload no longer exists.");
  return json({ media: await receiveThumb(request, media, CUSTOMER_ACCOUNT_BASE) });
});
