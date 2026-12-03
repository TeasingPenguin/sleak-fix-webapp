"use client";

import { Play } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import type { JobDTO, MediaDTO } from "@/lib/types";
import { CategoryTile } from "./category-icon";

/** The small image that stands for a piece of media: the thumbnail, or a video's poster frame. */
export function thumbOf(media: MediaDTO | undefined): string | null {
  if (!media) return null;
  return media.thumbUrl ?? (media.kind === "image" ? media.url : null);
}

/**
 * A job's cover: its first photo, cropped to fill. Falls back to the trade's
 * icon when there is no photo, while one loads, or if it fails to load.
 */
export function JobPhoto({ job, className, large = false }: { job: Pick<JobDTO, "media" | "category">; className?: string; large?: boolean }) {
  const cover = job.media[0];
  const src = large && cover?.kind === "image" ? cover.url : thumbOf(cover);
  // The last address that finished loading. While a new one loads (the same photo is served from a
  // different address to each kind of viewer) the old one stays up, so nothing flashes.
  const [shown, setShown] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const wanted = src && failed !== src ? src : null;

  return (
    <span className={cn("relative block overflow-hidden bg-zinc-100", className)}>
      <CategoryTile category={job.category} className="absolute inset-0" iconClassName="size-[42%]" />
      {shown && shown !== wanted && (
        // eslint-disable-next-line @next/next/no-img-element -- served by our access-checked media route
        <img src={shown} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
      )}
      {wanted && (
        // Uploaded photos are served by our own access-checked route, so next/image's optimiser can't fetch them.
        // eslint-disable-next-line @next/next/no-img-element -- as above
        <img
          key={wanted}
          src={wanted}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setShown(wanted)}
          onError={() => setFailed(wanted)}
          // An image served from cache can be complete before React attaches onLoad.
          ref={(node) => {
            if (node?.complete && node.naturalWidth > 0) setShown(wanted);
          }}
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300", shown === wanted ? "opacity-100" : "opacity-0")}
        />
      )}
      {cover?.kind === "video" && (
        <span className="absolute inset-0 grid place-items-center bg-black/10">
          <span className="grid size-[38%] min-h-5 min-w-5 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
            <Play className="size-1/2 translate-x-[6%] fill-current" />
          </span>
        </span>
      )}
    </span>
  );
}
