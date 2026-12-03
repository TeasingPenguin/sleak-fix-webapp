import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireLink } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { linkStatus, linkUnusable } from "@/server/links";
import { receiveThumb } from "@/server/media-http";

type Ctx = { params: Promise<{ token: string; id: string }> };

export const PUT = handle(async (request, { params }: Ctx) => {
  const { token, id } = await params;
  const link = requireLink(token);
  const status = linkStatus(link, Date.now());
  if (status !== "active") throw linkUnusable(status);
  const media = getMedia(db(), id);
  if (!media || media.job_id !== null || media.link_id !== link.id) throw notFound("That upload no longer exists.");
  return json({ media: await receiveThumb(request, media, `/api/c/${link.token}`) });
});
