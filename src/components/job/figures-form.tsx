"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { LINK_KINDS } from "@/lib/categories";
import { api, errorMessage } from "@/lib/client/api";
import type { LinkKind, TradeLinkDTO, TradeProfileView } from "@/lib/types";
import { Button } from "../ui/button";

/**
 * Typing in a page's stars and reviews (or a company's date). The admin's are
 * approved as they are saved; a tradesman's wait for the admin. With `askPage`
 * it takes the page too, so one that isn't on file yet can be added in one go.
 */
export function FiguresForm({ kind, link, base, adminFor, askPage = false, onSaved, onClose }: {
  kind: LinkKind;
  link: TradeLinkDTO | undefined;
  /** The tradesman's API prefix, `/api/t/<key>`. */
  base: string;
  /** The tradesman's id when it is the admin typing, or null when it is the tradesman. */
  adminFor: string | null;
  askPage?: boolean;
  onSaved: (view: TradeProfileView) => unknown;
  onClose: () => void;
}) {
  const had = link ? link.url || link.name : "";
  const [page, setPage] = useState(had);
  const [rating, setRating] = useState(link?.rating == null ? "" : String(link.rating));
  const [reviews, setReviews] = useState(link?.reviewCount == null ? "" : String(link.reviewCount));
  const [founded, setFounded] = useState(link?.foundedOn ?? "");
  // What the form was opened on. If the link is changed while it is open, saving is refused.
  const [opened, setOpened] = useState({ seen: link?.updatedAt ?? 0, page: had });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const numbers = { rating: rating.trim() === "" ? null : Number(rating), reviewCount: reviews.trim() === "" ? null : Number(reviews) };
    if (kind !== "company") {
      // Checked before the page is saved, so a slip in the figures doesn't leave the page changed without them.
      if (numbers.rating === null && numbers.reviewCount === null) return setError("Enter the stars, the number of reviews, or both.");
      if (numbers.rating !== null && !(numbers.rating >= 0 && numbers.rating <= 5)) return setError("Stars go from 0 to 5.");
      if (numbers.reviewCount !== null && !(Number.isInteger(numbers.reviewCount) && numbers.reviewCount >= 0)) return setError("Enter how many reviews as a whole number.");
    }
    if (askPage && page.trim().length < 2) return setError("Paste the page's link, or type its name.");
    setBusy(true);
    setError(null);
    try {
      let { seen } = opened;
      if (askPage && page.trim() !== opened.page) {
        const placed = await api<TradeProfileView>(`${base}/profile/links/${kind}`, { method: "PUT", body: { pick: page.trim() } });
        seen = placed.links.find((l) => l.kind === kind)?.updatedAt ?? 0;
        setOpened({ seen, page: page.trim() });
      }
      const view = adminFor
        ? await api<TradeProfileView>(`/api/admin/tradesmen/${adminFor}/profile`, { body: { action: "figures", kind, seen, ...(kind === "company" ? { foundedOn: founded || null } : numbers) } })
        : await api<TradeProfileView>(`${base}/profile/links/${kind}`, { method: "PATCH", body: { ...numbers, seen } });
      await onSaved(view);
      toast.success(adminFor ? "Saved and approved" : "Saved. Customers will see it once it's been approved");
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const box = "h-10 w-full rounded-xl bg-white px-3 text-sm tabular-nums text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500";
  const label = "flex flex-col gap-1 text-[12.5px] font-medium text-zinc-700";
  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-2.5 rounded-xl bg-zinc-50 p-3 ring-1 ring-inset ring-zinc-200" data-testid="figures-form">
      {askPage && (
        <label className={label}>
          {LINK_KINDS[kind].label} link, or the name on the page
          <input value={page} onChange={(e) => setPage(e.target.value)} autoComplete="off" className={box} data-testid="figures-page" />
        </label>
      )}
      {kind === "company" ? (
        <label className={label}>
          Incorporated on
          <input type="date" value={founded} onChange={(e) => setFounded(e.target.value)} className={box} data-testid="figures-founded" />
        </label>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <label className={label}>
            Stars, out of 5
            <input inputMode="decimal" value={rating} onChange={(e) => setRating(e.target.value)} placeholder="4.8" className={box} data-testid="figures-rating" />
          </label>
          <label className={label}>
            Reviews
            <input inputMode="numeric" value={reviews} onChange={(e) => setReviews(e.target.value)} placeholder="127" className={box} data-testid="figures-reviews" />
          </label>
        </div>
      )}
      {kind !== "company" && <p className="text-[12px] leading-snug text-zinc-500">No star rating on the page? Leave it blank and enter the number of reviews.</p>}
      {error && <p className="text-[12.5px] text-red-600">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] leading-snug text-zinc-500">{adminFor ? "Look at the page yourself first. Saving approves it." : "Copy these from the page. We check them before customers see them."}</p>
        <span className="flex shrink-0 gap-1.5">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={busy} data-testid="figures-save">
            Save
          </Button>
        </span>
      </div>
    </form>
  );
}
