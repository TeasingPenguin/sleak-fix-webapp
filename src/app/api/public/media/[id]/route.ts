import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { clientIp, handle, rateLimit } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { serveMedia } from "@/server/media-http";
import { publicMapJobs } from "@/server/views";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A picture of a job on the public map, to anyone, while the job is open and
 * real. A photo, or a video's poster frame: never a video itself, which needs
 * an account.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  rateLimit("public-media", clientIp(request), 600, 10 * 60_000);
  const media = getMedia(db(), (await params).id);
  const listed = media ? publicMapJobs(db()).some((job) => job.id === media.job_id) : false;
  if (!media || !listed) throw notFound("That file isn't available.");
  if (media.kind === "video" && !(request.nextUrl.searchParams.get("v") === "thumb" && media.thumb_key)) throw notFound("Video playback is available with an account.");
  return serveMedia(request, media);
});
