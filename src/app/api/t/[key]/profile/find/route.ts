import { LINK_KINDS } from "@/lib/categories";
import { AppError, badRequest } from "@/server/errors";
import { handle, json, rateLimit, requireTradeAccount } from "@/server/http";
import { canSearch, find, LookupFailed } from "@/server/lookups";
import { isLinkKind } from "@/server/proofs";

type Ctx = { params: Promise<{ key: string }> };

/**
 * The magnifying glass: searches Google, Facebook or Companies House for what
 * was typed and gives back a short list to pick from. Where a service isn't
 * connected, what was typed is read as a link or a company number instead.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman } = await requireTradeAccount(key);
  // Each search can cost a few pence, so nobody gets to run hundreds: a dozen in ten minutes and forty in a day is
  // plenty for finding one business three ways.
  rateLimit("find", tradesman.id, 12, 10 * 60_000);
  rateLimit("find-day", tradesman.id, 40, 24 * 60 * 60_000);
  const kind = request.nextUrl.searchParams.get("kind");
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  if (!isLinkKind(kind)) throw badRequest("Search Google, Facebook, Yell or Companies House.");
  if (q.length < 2) throw badRequest("Type a name to search for.");
  try {
    return json({ results: await find(kind, q), searched: canSearch(kind) });
  } catch (error) {
    if (error instanceof LookupFailed) throw new AppError(503, "lookup_failed", `${LINK_KINDS[kind].label} couldn't be searched just now. Try again in a minute.`);
    throw error;
  }
});
