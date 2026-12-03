import { badRequest } from "@/server/errors";
import { handle, requireAdmin } from "@/server/http";
import { assertUploadRoom, receiveUpload } from "@/server/media-http";
import { takeUpload } from "@/server/parts-http";

/** Body is the raw file, or one part of a video. `draft` ties the upload to the form it was added in. */
export const POST = handle(async (request) => {
  await requireAdmin();
  const draftKey = request.nextUrl.searchParams.get("draft") ?? "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(draftKey)) throw badRequest("Missing draft key.");
  return takeUpload(request, {
    owner: `admin:${draftKey}`,
    before: () => assertUploadRoom(request, { draftKey }),
    finish: async (file) => ({ media: await receiveUpload(request, { draftKey }, "/api/admin", file) }),
  });
});
