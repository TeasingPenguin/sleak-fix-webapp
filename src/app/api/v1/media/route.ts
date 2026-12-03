import { API_LIMITS, apiDraft, assertFewWaiting } from "@/server/apikeys";
import { db } from "@/server/app";
import { badRequest } from "@/server/errors";
import { handle, requireApiKey } from "@/server/http";
import { assertUploadRoom, receiveRawPhoto, receiveUpload } from "@/server/media-http";
import { limitUploads, takeUpload } from "@/server/parts-http";

/** A photo, or with `kind=video` a video, for a job about to be added. Body is the raw file, or one part of a video. `draft` ties it to that job. */
export const POST = handle(async (request) => {
  const key = requireApiKey(request);
  const draft = request.nextUrl.searchParams.get("draft") ?? "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(draft)) throw badRequest("Add ?draft= with 8 to 64 letters, numbers, dashes or underscores. Use a new one for each job.");
  limitUploads(request, "api-files", key.id, API_LIMITS.filesADay, 24 * 60 * 60_000);
  const owner = apiDraft(key, draft);
  return takeUpload(request, {
    owner: `api:${key.id}`,
    before: () => {
      assertFewWaiting(db(), key);
      assertUploadRoom(request, owner);
    },
    finish: async (file) => {
      const { id, kind } = request.nextUrl.searchParams.get("kind") === "video" ? await receiveUpload(request, owner, "", file) : await receiveRawPhoto(request, owner);
      // Only what is needed to put it on the job: a key can't look at files.
      return { media: { id, kind } };
    },
  });
});
