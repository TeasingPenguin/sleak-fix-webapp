import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireLink } from "@/server/http";
import { linkStatus } from "@/server/links";
import { tradesmanForPrice, tradesmanReviews, tradesmanSummary } from "@/server/reviews";

type Ctx = { params: Promise<{ token: string; id: string }> };

/** The reviews of whoever one of the prices on this link's job is from. The address is the price's, so it says nothing about whose they are. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { token, id } = await params;
  const link = requireLink(token);
  const who = linkStatus(link, Date.now()) === "used" && link.job_id ? tradesmanForPrice(db(), link.job_id, id) : null;
  if (!who) throw notFound("Those reviews aren't available.");
  return json({ about: "tradesman", summary: tradesmanSummary(db(), who), reviews: tradesmanReviews(db(), who) });
});
