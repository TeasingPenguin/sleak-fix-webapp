"use client";

import { ChevronLeft, ChevronRight, Images } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogHeader } from "../ui/dialog";

/**
 * A button under a price that opens the tradesman's portfolio: photos of their
 * work the admin has passed. The addresses are the price's own, so nothing in
 * them says whose work it is; the name stays one letter until the price is accepted.
 */
export function PortfolioButton({ photos, initial }: { photos: string[]; initial: string }) {
  const [at, setAt] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const open = at !== null;
  const index = at ?? 0;
  const step = (by: number) => setAt((index + by + photos.length) % photos.length);

  return (
    <>
      <button type="button" onClick={() => setAt(0)} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white px-2.5 text-[12.5px] font-medium text-zinc-800 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50" data-testid="portfolio-open">
        <Images className="size-3.5 text-zinc-500" />
        See their work ({photos.length})
      </button>
      <Dialog open={open} onOpenChange={(next) => !next && setAt(null)} title="Their work" className="h-auto sm:max-w-2xl">
        {open && (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="portfolio-gallery">
            <DialogHeader title={initial ? `${initial}'s work` : "Their work"} subtitle={`Photo ${index + 1} of ${photos.length}`} />
            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-zinc-950 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- served by our access-checked route */}
              <img src={photos[index]} alt={`Photo ${index + 1} of their work`} className="max-h-[65dvh] w-auto max-w-full rounded-lg object-contain" />
              {photos.length > 1 && (
                <>
                  <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-900 shadow">
                    <ChevronLeft className="size-5" />
                  </button>
                  <button type="button" onClick={() => step(1)} aria-label="Next photo" className="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-900 shadow" data-testid="portfolio-next">
                    <ChevronRight className="size-5" />
                  </button>
                </>
              )}
            </div>
            {photos.length > 1 && (
              <div className="scroll-slim relative flex shrink-0 gap-2 overflow-x-auto p-3">
                {photos.map((url, i) => (
                  <button key={url} type="button" onClick={() => setAt(i)} aria-label={`Photo ${i + 1}`} className={`size-14 shrink-0 overflow-hidden rounded-lg ring-2 ${i === index ? "ring-brand-500" : "ring-transparent"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by our access-checked route */}
                    <img src={url} alt="" className="size-full object-cover" loading="lazy" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}
