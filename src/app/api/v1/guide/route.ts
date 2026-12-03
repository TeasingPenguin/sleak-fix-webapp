import { apiGuide } from "@/lib/api-guide";
import { handle, requireApiKey, siteOrigin } from "@/server/http";

/** How to use this API, for a developer or an AI tool holding a key. */
export const GET = handle(async (request) => {
  requireApiKey(request);
  return new Response(apiGuide(siteOrigin(request)), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
});
