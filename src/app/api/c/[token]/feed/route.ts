import { db } from "@/server/app";
import { clientIp, handle, json, rateLimit, requireLink } from "@/server/http";
import { syncPaymentsNowAndThen } from "@/server/payments";
import { customerFeed } from "@/server/views";

type Ctx = { params: Promise<{ token: string }> };

export const GET = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("link", clientIp(request), 120, 60_000);
  const now = Date.now();
  // A customer who has just paid is looking at this page: a card payment still open is looked at again, at most once a minute.
  syncPaymentsNowAndThen(db(), now);
  return json(customerFeed(db(), requireLink(token), now));
});
