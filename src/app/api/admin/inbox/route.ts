import { handle, json, requireAdmin } from "@/server/http";
import { chatHttp } from "@/server/chat-http";
import { adminHistory } from "@/server/views";
import { db } from "@/server/app";
import { badRequest } from "@/server/errors";

export const GET = handle(async (req) => {
  await requireAdmin();
  const params = req.nextUrl.searchParams;
  const job = params.get("history");
  if (req.method === "GET" && job) {
    const before = Number(params.get("before") ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) throw badRequest("Choose a valid page.");
    return json(adminHistory(db(), job, before));
  }
  return chatHttp(req, { role: "admin", id: "desk" });
});
export const POST = GET;
