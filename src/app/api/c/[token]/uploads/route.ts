import { clientIp, handle, requireLink } from "@/server/http";
import { linkStatus, linkUnusable } from "@/server/links";
import { assertUploadRoom, receiveUpload } from "@/server/media-http";
import { limitUploads, takeUpload } from "@/server/parts-http";

type Ctx = { params: Promise<{ token: string }> };

/** A photo or video for the job being written. Body is the raw file, or one part of a video. */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  const link = requireLink(token);
  const status = linkStatus(link, Date.now());
  if (status !== "active") throw linkUnusable(status);
  limitUploads(request, "upload", `${link.id}:${clientIp(request)}`, 60, 10 * 60_000);
  const owner = { linkId: link.id };
  return takeUpload(request, {
    owner: `link:${link.id}`,
    before: () => assertUploadRoom(request, owner),
    finish: async (file) => ({ media: await receiveUpload(request, owner, `/api/c/${link.token}`, file) }),
  });
});
