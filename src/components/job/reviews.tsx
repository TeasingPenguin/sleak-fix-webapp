"use client";

import { Star } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { BRAND } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { attributesFrom, COMMENT_MAX, FOR_CUSTOMER, FOR_TRADESMAN, type ReviewBy } from "@/lib/reviews";
import type { ReviewDTO, ReviewSlot, ReviewSummary } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { LogoMark } from "../ui/logo";

type Read = { about: "tradesman" | "customer"; summary: ReviewSummary | null; reviews: ReviewDTO[] };

const LABELS: Record<string, string> = Object.fromEntries([...FOR_TRADESMAN, ...FOR_CUSTOMER].map((a) => [a.id, a.label]));

/** Five stars, filled to the rating. */
export function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center", className)} aria-label={`${rating.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("size-3.5", rating >= n - 0.25 ? "fill-amber-400 text-amber-400" : "fill-zinc-200 text-zinc-200")} />
      ))}
    </span>
  );
}

/**
 * Sleak Fix's own reviews, beside Google's and the rest: the logo, the stars,
 * how many, and a blue [Read] that opens them. Nobody is named in them.
 */
export function SleakReviews({ summary, url, className }: { summary: ReviewSummary | null; url: string | null; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!summary) return null;
  return (
    <>
      <span className={cn("relative inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-100 pl-1.5 pr-2.5 text-[12.5px] font-medium text-zinc-800", className)} data-testid="trust-sleak">
        <LogoMark className="size-4" />
        <span className="inline-flex items-center gap-0.5 tabular-nums">
          <Star className="size-3 fill-amber-400 text-amber-400" />
          {summary.rating.toFixed(1)}
        </span>
        <span className="tabular-nums text-zinc-500">({summary.reviews})</span>
        {url && (
          <button type="button" onClick={() => setOpen(true)} className="font-semibold text-sky-600 hover:underline" data-testid="sleak-read">
            [Read]
          </button>
        )}
      </span>
      {url && <ReviewsDialog url={url} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Every review of somebody, newest first, with the stars each gave and the words the admin has passed. */
function ReviewsDialog({ url, open, onClose }: { url: string; open: boolean; onClose: () => void }) {
  const { data, error } = useSWR<Read>(open ? url : null, (path: string) => api<Read>(path));
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title={`${BRAND.name} reviews`} className="h-auto sm:max-w-md">
      {open && (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="reviews-dialog">
          <DialogHeader title={`${BRAND.name} reviews`} subtitle={data?.summary ? `${data.summary.rating.toFixed(1)} out of 5 from ${data.summary.reviews} ${data.summary.reviews === 1 ? "review" : "reviews"}` : undefined} />
          <div className="scroll-slim relative min-h-0 flex-1 space-y-3 overflow-y-auto p-5 sm:px-6">
            <p className="text-[12.5px] leading-relaxed text-zinc-500">{data?.about === "customer" ? "From tradesmen who've worked for this customer." : "From customers this tradesman has worked for."} Left after each job was finished. Nobody is named.</p>
            {error && <p className="text-sm text-red-700">{errorMessage(error)}</p>}
            {data?.reviews.map((review) => (
              <article key={review.id} className="rounded-xl p-3 ring-1 ring-inset ring-zinc-200" data-testid="review">
                <div className="flex items-center justify-between gap-2">
                  <Stars rating={review.rating} />
                  <span className="text-[12px] text-zinc-500">{formatDate(review.at)}</span>
                </div>
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12.5px]">
                  {Object.entries(review.scores).map(([id, score]) => (
                    <div key={id} className="contents">
                      <dt className="text-zinc-600">{LABELS[id] ?? id}</dt>
                      <dd>
                        <Stars rating={score} className="[&_svg]:size-3" />
                      </dd>
                    </div>
                  ))}
                </dl>
                {review.comment && <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-800">&ldquo;{review.comment}&rdquo;</p>}
              </article>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** One row of five stars to tap. */
function StarPicker({ label, value, onChange, testId }: { label: string; value: number; onChange: (n: number) => void; testId: string }) {
  return (
    <div className="flex items-center justify-between gap-3" role="radiogroup" aria-label={label} data-testid={testId}>
      <span className="text-[13.5px] text-zinc-800">{label}</span>
      <span className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} ${n === 1 ? "star" : "stars"}`} onClick={() => onChange(n)} className="grid size-9 place-items-center">
            <Star className={cn("size-6", value >= n ? "fill-amber-400 text-amber-400" : "fill-zinc-100 text-zinc-300")} />
          </button>
        ))}
      </span>
    </div>
  );
}

/**
 * Leaving a review of the other side once the job is finished: stars for each
 * thing that matters about them, and words if they like, which the admin reads
 * before anybody else does. Once left, it shows what they gave.
 */
export function ReviewCard({ slot, by, url, onDone }: { slot: ReviewSlot; by: ReviewBy; url: string; onDone: () => unknown }) {
  const wanted = attributesFrom(by);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const other = by === "customer" ? "the tradesman" : "the customer";

  if (slot.mine) {
    return (
      <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200" data-testid="review-left">
        <p className="text-[14px] font-semibold text-zinc-900">Your review of {other}</p>
        <Stars rating={slot.mine.rating} className="mt-1" />
        {slot.mine.comment && <p className="mt-2 text-[13px] leading-relaxed text-zinc-700">&ldquo;{slot.mine.comment}&rdquo;</p>}
        {slot.mine.commentState === "waiting" && <p className="mt-1 text-[12px] text-zinc-500">Your words will show once {BRAND.name} has read them. The stars show already.</p>}
        {slot.mine.commentState === "hidden" && <p className="mt-1 text-[12px] text-zinc-500">{BRAND.name} didn&apos;t show your words. The stars still count.</p>}
      </div>
    );
  }
  if (!slot.can) return null;

  const ready = wanted.every((a) => scores[a.id] >= 1);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await api(url, { body: { scores, comment: comment.trim() || undefined } });
      toast.success("Thanks for your review");
      await onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    }
    setBusy(false);
  };

  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200" data-testid="review-form">
      <p className="text-[14px] font-semibold text-zinc-900">How was {other}?</p>
      <p className="text-[12.5px] leading-relaxed text-zinc-500">Your stars help others choose. Nobody is told it was you.</p>
      <div className="mt-2 divide-y divide-zinc-100">
        {wanted.map((a) => (
          <StarPicker key={a.id} label={a.label} value={scores[a.id] ?? 0} onChange={(n) => setScores({ ...scores, [a.id]: n })} testId={`stars-${a.id}`} />
        ))}
      </div>
      <label className="mt-3 block text-[13px] font-medium text-zinc-800" htmlFor="review-words">
        Anything to add? <span className="font-normal text-zinc-500">(optional)</span>
      </label>
      <textarea id="review-words" value={comment} onChange={(event) => setComment(event.target.value)} maxLength={COMMENT_MAX} rows={3} placeholder="No names, numbers or addresses, please." className="mt-1 w-full rounded-xl bg-white p-3 text-[14px] ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500" data-testid="review-words" />
      <Button variant="primary" className="mt-3 w-full" disabled={!ready} loading={busy} onClick={() => void send()} data-testid="review-send">
        Send review
      </Button>
    </div>
  );
}
