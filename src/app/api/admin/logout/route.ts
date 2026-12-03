import { handle, json } from "@/server/http";
import { endAdminSession } from "@/server/session";

export const POST = handle(async () => {
  await endAdminSession();
  return json({ ok: true });
});
