import { db } from "@/server/app";
import { handle, json, requireCustomer } from "@/server/http";
import { syncPaymentsNowAndThen } from "@/server/payments";
import { customerAccountFeed } from "@/server/views";

/** Every job on the signed-in customer's account. */
export const GET = handle(async () => {
  const account = await requireCustomer();
  const now = Date.now();
  syncPaymentsNowAndThen(db(), now);
  return json(customerAccountFeed(db(), account, now));
});
