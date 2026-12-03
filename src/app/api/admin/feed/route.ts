import { db } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { syncPaymentsNowAndThen } from "@/server/payments";
import { adminFeed } from "@/server/views";

export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  // The admin's screen asks for this every few seconds, which is what keeps card payments being checked without a timer.
  syncPaymentsNowAndThen(db(), now);
  return json(adminFeed(db(), now));
});
