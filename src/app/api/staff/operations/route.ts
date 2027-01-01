import { handle } from "@/server/http";
import { operationsHttp } from "@/server/operations";
import { currentStaff } from "@/server/session";
import { unauthorized } from "@/server/errors";
export const GET = handle(async (req) => {
  const op = await currentStaff();
  if (!op) throw unauthorized();
  return operationsHttp(req, op);
});
export const POST = GET;
