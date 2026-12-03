import { db } from "@/server/app";
import { clientIp, handle, json, rateLimit, requireLink } from "@/server/http";
import { currentAccount } from "@/server/session";
import { customerLinkState } from "@/server/views";

type Ctx = { params: Promise<{ token: string }> };

/** What this customer link should show: the form, their job, or that it has lapsed. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("link", clientIp(request), 120, 60_000);
  return json(customerLinkState(db(), requireLink(token), Date.now(), await currentAccount()));
});
