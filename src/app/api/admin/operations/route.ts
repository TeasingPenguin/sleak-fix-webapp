import { handle, requireAdmin } from "@/server/http";
import { operationsHttp } from "@/server/operations";
import { owner } from "@/lib/operations";
export const GET = handle(async (req) => {
  await requireAdmin();
  return operationsHttp(req, owner);
});
export const POST = GET;
