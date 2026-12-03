import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireTradeAccess } from "@/server/http";
import { getJob, getMedia } from "@/server/jobs";
import { serveMedia } from "@/server/media-http";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

export const GET = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman } = await requireTradeAccess(key);
  const media = getMedia(db(), id);
  const job = media?.job_id ? getJob(db(), media.job_id) : undefined;
  if (!media || !job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That file isn't available.");
  return serveMedia(request, media);
});
