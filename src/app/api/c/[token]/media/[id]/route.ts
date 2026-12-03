import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireLink } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { serveMedia } from "@/server/media-http";

type Ctx = { params: Promise<{ token: string; id: string }> };

/**
 * A customer can see two kinds of file through their link: photos they have
 * uploaded but not yet submitted, and the photos on the job they posted.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token, id } = await params;
  const link = requireLink(token);
  const status = linkStatus(link, Date.now());
  const media = getMedia(db(), id);
  const pending = media && media.job_id === null && media.link_id === link.id && status === "active";
  const onTheirJob = media && media.job_id !== null && media.job_id === link.job_id && status === "used";
  if (!media || !(pending || onTheirJob)) throw notFound("That file isn't available.");
  return serveMedia(request, media);
});
