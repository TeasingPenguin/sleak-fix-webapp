import { reviewWordsSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { adminReviews, decideReviewWords } from "@/server/reviews";

type Ctx = { params: Promise<{ id: string }> };

/** The admin showing a review's words to everybody, or hiding them. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { show } = await readJson(request, reviewWordsSchema);
  const jobId = decideReviewWords(db(), (await params).id, show, Date.now());
  return json({ reviews: adminReviews(db(), jobId) });
});
