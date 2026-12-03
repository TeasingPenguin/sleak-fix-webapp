import { handle, json } from "@/server/http";
import { endAccountSession } from "@/server/session";

/** Signs this device out of its account. */
export const POST = handle(async () => {
  await endAccountSession();
  return json({ ok: true });
});
