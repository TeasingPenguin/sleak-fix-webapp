import { linkSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { createLink, listLinks, toLinkDTO } from "@/server/links";

export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  return json({ links: listLinks(db(), now), now });
});

export const POST = handle(async (request) => {
  await requireAdmin();
  const input = await readJson(request, linkSchema);
  const now = Date.now();
  return json({ link: toLinkDTO(db(), createLink(db(), input, now), now) }, { status: 201 });
});
