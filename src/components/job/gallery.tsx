"use client";

import { ChevronLeft, ChevronRight, Expand, Minimize2, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CategoryId } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatDuration } from "@/lib/format";
import type { MediaDTO } from "@/lib/types";
import { CategoryTile } from "./category-icon";
import { thumbOf } from "./job-photo";

/**
 * A job's photos and videos. Swipe, use the arrows, or pick from the strip of
 * thumbnails. The slides are a native scroll-snap row, which gives touch
 * devices their own momentum and rubber-banding for free.
 */
export function Gallery({
  media,
  category,
  title,
  expanded,
  onToggleExpand,
  className,
}: {
  media: MediaDTO[];
  category: CategoryId;
  title: string;
  /** When expanded the gallery fills its container and photos are shown whole rather than cropped. */
  expanded: boolean;
  onToggleExpand: () => void;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const count = media.length;

  const go = useCallback(
    (to: number, smooth = true) => {
      const el = track.current;
      if (!el || count === 0) return;
      const clamped = Math.max(0, Math.min(count - 1, to));
      el.scrollTo({ left: clamped * el.clientWidth, behavior: smooth ? "smooth" : "instant" });
    },
    [count],
  );

  // Keep the visible slide in place when the gallery changes size (expand, rotate, resize).
  const indexRef = useRef(0);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const observer = new ResizeObserver(() => el.scrollTo({ left: indexRef.current * el.clientWidth, behavior: "instant" }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pause any video that has been swiped away from.
  useEffect(() => {
    track.current?.querySelectorAll("video").forEach((video, i) => {
      if (Number(video.dataset.slide ?? i) !== index) video.pause();
    });
  }, [index]);

  if (count === 0) {
    return (
      <div className={cn("relative grid place-items-center overflow-hidden bg-zinc-100", className)}>
        <CategoryTile category={category} className="absolute inset-0" iconClassName="size-16" />
        <p className="absolute bottom-4 rounded-full bg-white/80 px-3 py-1 text-xs font-medium text-zinc-600 backdrop-blur">No photos were added</p>
      </div>
    );
  }

  return (
    <div
      className={cn("group/gallery relative flex flex-col overflow-hidden bg-zinc-950", className)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          go(index + 1);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          go(index - 1);
        }
      }}
    >
      <div
        ref={track}
        tabIndex={0}
        aria-label={`Photos of ${title}. ${index + 1} of ${count}.`}
        aria-roledescription="carousel"
        onScroll={(event) => {
          const el = event.currentTarget;
          const next = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          if (next !== index) setIndex(next);
        }}
        className="scroll-none flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain outline-none"
      >
        {media.map((item, i) => (
          <div key={item.id} className="relative flex size-full shrink-0 snap-center snap-always items-center justify-center">
            {item.kind === "video" ? (
              <video
                data-slide={i}
                src={item.url}
                poster={item.thumbUrl ?? undefined}
                controls
                playsInline
                preload="metadata"
                className="max-h-full max-w-full bg-black"
                style={{ aspectRatio: item.width && item.height ? `${item.width} / ${item.height}` : undefined }}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- served by our access-checked media route
              <img
                src={item.url}
                alt={`${title}, photo ${i + 1}`}
                draggable={false}
                loading={i === 0 ? "eager" : "lazy"}
                decoding="async"
                onClick={onToggleExpand}
                className={cn("size-full cursor-zoom-in select-none", expanded ? "cursor-zoom-out object-contain" : "object-cover")}
              />
            )}
          </div>
        ))}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous photo"
            onClick={() => go(index - 1)}
            disabled={index === 0}
            className="absolute left-3 top-1/2 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-800 shadow-lg backdrop-blur transition hover:bg-white disabled:pointer-events-none disabled:opacity-0 sm:grid sm:opacity-0 sm:group-hover/gallery:opacity-100 sm:focus-visible:opacity-100"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Next photo"
            onClick={() => go(index + 1)}
            disabled={index === count - 1}
            className="absolute right-3 top-1/2 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-800 shadow-lg backdrop-blur transition hover:bg-white disabled:pointer-events-none disabled:opacity-0 sm:grid sm:opacity-0 sm:group-hover/gallery:opacity-100 sm:focus-visible:opacity-100"
          >
            <ChevronRight className="size-5" />
          </button>
        </>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3">
        <span className="rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium tabular-nums text-white backdrop-blur-sm">
          {index + 1} / {count}
        </span>
        <button
          type="button"
          aria-label={expanded ? "Back to details" : "View photos full size"}
          onClick={onToggleExpand}
          className={cn(
            "pointer-events-auto inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full text-[13px] font-medium bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/75",
            // The window's own close button is in the corner and takes any press there. Only beside the
            // details, on a desktop, is that corner somebody else's.
            expanded ? "mr-11 px-3" : "mr-11 lg:mr-0",
          )}
        >
          {expanded ? (
            <>
              <Minimize2 className="size-4" />
              Back to details
            </>
          ) : <Expand className="size-4" />}
        </button>
      </div>

      {count > 1 && (
        <div className="scroll-none flex shrink-0 gap-2 overflow-x-auto bg-zinc-950 p-2.5" role="tablist" aria-label="Choose a photo">
          {media.map((item, i) => {
            const thumb = thumbOf(item);
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={item.kind === "video" ? `Video ${i + 1}` : `Photo ${i + 1}`}
                onClick={() => go(i)}
                className={cn(
                  "relative size-14 shrink-0 overflow-hidden rounded-xl transition-all duration-200",
                  i === index ? "opacity-100 ring-2 ring-brand-500 ring-offset-2 ring-offset-zinc-950" : "opacity-55 hover:opacity-90",
                )}
              >
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element -- served by our access-checked media route
                  <img src={thumb} alt="" draggable={false} loading="lazy" className="size-full object-cover" />
                ) : (
                  <span className="block size-full bg-zinc-800" />
                )}
                {item.kind === "video" && (
                  <span className="absolute inset-0 grid place-items-center bg-black/30 text-white">
                    <Play className="size-4 fill-current" />
                    {item.duration != null && <span className="absolute bottom-0.5 right-1 text-[9px] font-medium tabular-nums">{formatDuration(item.duration)}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
