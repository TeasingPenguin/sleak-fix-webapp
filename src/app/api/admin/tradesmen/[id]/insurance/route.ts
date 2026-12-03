import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireAdmin } from "@/server/http";
import { servePhoto } from "@/server/media-http";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

/** The photo of a tradesman's insurance certificate. The admin's alone: this is the only address it is ever served from. */
export const GET = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const tradesman = getTradesman(db(), id);
  if (!tradesman?.pl_doc_key) throw notFound("There's no certificate.");
  return servePhoto(request, tradesman.pl_doc_key);
});
