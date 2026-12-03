import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireAdmin } from "@/server/http";
import { servePhoto } from "@/server/media-http";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const tradesman = getTradesman(db(), id);
  if (!tradesman?.photo_key) throw notFound("There's no photo.");
  return servePhoto(request, tradesman.photo_key);
});
