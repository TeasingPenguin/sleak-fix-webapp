"use client";

import { Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { MEDIA_FILTER_IDS, MEDIA_FILTERS, type MediaFilter } from "@/lib/media-filter";

/**
 * Three boxes in one, beside the trades box: jobs with photos, without, or all. One at a time, and
 * always all three on screen (Jordan, 11 December 2026), so it's plain why a job might not show.
 */
export function MediaPicker({ value, onChange, className }: { value: MediaFilter; onChange: (next: MediaFilter) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Photos" data-testid="media-picker" data-value={value} className={cn("glass inline-flex h-11 shrink-0 items-center gap-1 rounded-2xl p-1", className)}>
      <ImageIcon className="mx-1.5 size-4 shrink-0 text-zinc-500" aria-hidden="true" />
      {MEDIA_FILTER_IDS.map((id) => {
        const on = id === value;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(id)}
            data-testid={`media-${id}`}
            className={cn(
              "h-9 whitespace-nowrap rounded-xl px-2.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-500",
              on ? "bg-zinc-900 text-white shadow-sm" : "text-zinc-700 hover:bg-white",
            )}
          >
            {MEDIA_FILTERS[id].label}
          </button>
        );
      })}
    </div>
  );
}
