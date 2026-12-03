import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireAdmin } from "@/server/http";
import { getMedia } from "@/server/jobs";
import { receiveThumb } from "@/server/media-http";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const media = getMedia(db(), id);
  if (!media) throw notFound("That upload no longer exists.");
  return json({ media: await receiveThumb(request, media, "/api/admin") });
});
