import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { serveMedia } from "@/server/media-http";
import { publicJobRow } from "@/server/outreach";

type Ctx = { params: Promise<{ token: string; id: string }> };

/** A photo or video of the one job a trade's public link is for, while that link works. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token, id } = await params;
  const job = publicJobRow(db(), token, Date.now());
  const media = job ? getMedia(db(), id) : undefined;
  if (!job || !media || media.job_id !== job.id) throw notFound("That file isn't available.");
  return serveMedia(request, media);
});
