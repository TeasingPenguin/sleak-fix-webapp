"use client";

import { Camera, ImagePlus, Play, RotateCw, Star, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { errorMessage } from "@/lib/client/api";
import { useLatest } from "@/lib/client/hooks";
import { kindOf, prepare, upload } from "@/lib/client/upload";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { LIMITS } from "@/lib/schemas";
import type { MediaDTO } from "@/lib/types";

type Item = {
  key: string;
  kind: "image" | "video";
  name: string;
  status: "working" | "done" | "error";
  /** 0 to 1 while uploading. */
  progress: number;
  /** A local preview while the upload is in flight. */
  preview: string | null;
  media: MediaDTO | null;
  error: string | null;
  file: File | null;
};

export type UploaderState = {
  /** Finished uploads, in display order. The first is the cover. */
  media: MediaDTO[];
  mediaIds: string[];
  /** True while anything is still uploading. */
  busy: boolean;
};

export const NO_UPLOADS: UploaderState = { media: [], mediaIds: [], busy: false };

const fromMedia = (media: MediaDTO): Item => ({ key: media.id, kind: media.kind, name: "", status: "done", progress: 1, preview: null, media, error: null, file: null });

let counter = 0;

/**
 * Adds photos and videos to a job: pick them, drop them, or take one with the
 * camera. Each file uploads on its own with its own progress, failures can be
 * retried one at a time, and the star chooses which photo is the cover (the
 * one shown on the map).
 */
export function MediaUploader({
  uploadsUrl,
  removeUrl,
  initial,
  onChange,
  className,
}: {
  /** Where files are POSTed, e.g. `/api/c/<token>/uploads`. */
  uploadsUrl: string;
  /** Where a not-yet-submitted upload is DELETEd from, or null to only drop it from the list. */
  removeUrl: ((mediaId: string) => string) | null;
  /** Media already on the job, or uploaded earlier through the same link. */
  initial: MediaDTO[];
  onChange: (state: UploaderState) => void;
  className?: string;
}) {
  const inputId = useId();
  const [items, setItems] = useState<Item[]>(() => initial.map(fromMedia));
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useRef<string[]>([]);
  // Files waiting to upload, kept outside React state so the upload loop can read them the moment they're added.
  const fileStore = useRef(new Map<string, File>());
  const active = useRef(0);
  const aborts = useRef(new Map<string, AbortController>());
  const itemsRef = useLatest(items);
  const onChangeRef = useLatest(onChange);
  const config = useLatest({ uploadsUrl });

  useEffect(() => {
    const media = items.filter((i) => i.status === "done" && i.media).map((i) => i.media as MediaDTO);
    onChangeRef.current({ media, mediaIds: media.map((m) => m.id), busy: items.some((i) => i.status === "working") });
  }, [items, onChangeRef]);

  // Stop uploads and free preview memory when the form goes away.
  useEffect(() => {
    const controllers = aborts.current;
    const list = itemsRef;
    return () => {
      controllers.forEach((c) => c.abort());
      list.current.forEach((i) => i.preview && URL.revokeObjectURL(i.preview));
    };
  }, [itemsRef]);

  const patch = (key: string, change: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  const pump = () => {
    // Two at a time: quick on wifi, and it doesn't swamp a weak phone signal.
    while (active.current < 2 && queue.current.length > 0) {
      const key = queue.current.shift() as string;
      const file = fileStore.current.get(key);
      if (!file) continue;
      active.current++;
      const controller = new AbortController();
      aborts.current.set(key, controller);
      void (async () => {
        try {
          const prepared = await prepare(file);
          const media = await upload(config.current.uploadsUrl, file.name, prepared, (progress) => patch(key, { progress }), controller.signal);
          fileStore.current.delete(key);
          patch(key, { status: "done", progress: 1, media, file: null });
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "AbortError")) patch(key, { status: "error", error: errorMessage(error) });
        } finally {
          aborts.current.delete(key);
          active.current--;
          pump();
        }
      })();
    }
  };

  const add = (files: File[]) => {
    const current = itemsRef.current;
    let images = current.filter((i) => i.kind === "image").length;
    let videos = current.filter((i) => i.kind === "video").length;
    const accepted: Item[] = [];
    let skipped = 0;
    let unsupported = 0;

    for (const file of files) {
      const kind = kindOf(file);
      if (!kind) {
        unsupported++;
        continue;
      }
      if (kind === "image" ? images >= LIMITS.maxImages : videos >= LIMITS.maxVideos) {
        skipped++;
        continue;
      }
      if (kind === "image") images++;
      else videos++;
      const key = `new-${++counter}`;
      fileStore.current.set(key, file);
      accepted.push({
        key,
        kind,
        name: file.name,
        status: "working",
        progress: 0,
        preview: kind === "image" ? URL.createObjectURL(file) : null,
        media: null,
        error: null,
        file,
      });
    }

    setNotice(
      skipped > 0
        ? `You can add up to ${LIMITS.maxImages} photos and ${LIMITS.maxVideos} videos. ${plural(skipped, "file")} ${skipped === 1 ? "was" : "were"} left out.`
        : unsupported > 0
          ? "Only photos and videos can be added."
          : null,
    );
    if (accepted.length === 0) return;
    setItems((list) => [...list, ...accepted]);
    queue.current.push(...accepted.map((i) => i.key));
    pump();
  };

  const remove = (item: Item) => {
    aborts.current.get(item.key)?.abort();
    fileStore.current.delete(item.key);
    queue.current = queue.current.filter((k) => k !== item.key);
    if (item.preview) URL.revokeObjectURL(item.preview);
    setItems((list) => list.filter((i) => i.key !== item.key));
    if (item.media && removeUrl) void fetch(removeUrl(item.media.id), { method: "DELETE" }).catch(() => undefined);
  };

  const retry = (item: Item) => {
    patch(item.key, { status: "working", progress: 0, error: null });
    queue.current.push(item.key);
    pump();
  };

  const makeCover = (item: Item) => setItems((list) => [item, ...list.filter((i) => i.key !== item.key)]);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    add(Array.from(event.dataTransfer.files));
  };

  const full = items.filter((i) => i.kind === "image").length >= LIMITS.maxImages && items.filter((i) => i.kind === "video").length >= LIMITS.maxVideos;

  return (
    <div className={className} data-testid="uploader" data-busy={items.some((i) => i.status === "working")}>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn("grid grid-cols-3 gap-2.5 rounded-3xl transition-colors sm:grid-cols-4", dragging && "bg-brand-50 outline-2 outline-dashed outline-brand-400 outline-offset-4")}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((item, index) => {
            const src = item.media ? (item.media.thumbUrl ?? (item.media.kind === "image" ? item.media.url : null)) : item.preview;
            return (
              <motion.div
                key={item.key}
                layout
                data-testid="upload-tile"
                data-status={item.status}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="group relative aspect-square overflow-hidden rounded-2xl bg-zinc-100 ring-1 ring-inset ring-zinc-900/5"
              >
                {src ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local preview or our access-checked media route
                  <img src={src} alt="" draggable={false} className={cn("size-full object-cover transition-opacity", item.status === "working" && "opacity-60")} />
                ) : (
                  <span className="grid size-full place-items-center bg-zinc-800 text-white/80">
                    <Play className="size-6 fill-current" />
                  </span>
                )}
                {item.kind === "video" && src && (
                  <span className="pointer-events-none absolute inset-0 grid place-items-center">
                    <span className="grid size-8 place-items-center rounded-full bg-black/55 text-white">
                      <Play className="size-3.5 translate-x-px fill-current" />
                    </span>
                  </span>
                )}

                {item.status === "working" && (
                  <span className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/25" role="progressbar" aria-valuenow={Math.round(item.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${item.name}`}>
                    <span className="block h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${Math.max(6, item.progress * 100)}%` }} />
                  </span>
                )}

                {item.status === "error" && (
                  <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-600/90 p-2 text-center text-white">
                    <TriangleAlert className="size-4" />
                    <span className="line-clamp-3 text-[10.5px] leading-tight">{item.error}</span>
                    {item.file && (
                      <button type="button" onClick={() => retry(item)} className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-medium hover:bg-white/30">
                        <RotateCw className="size-3" />
                        Retry
                      </button>
                    )}
                  </span>
                )}

                {index === 0 && item.status === "done" && (
                  <span className="absolute bottom-1.5 left-1.5 rounded-full bg-brand-500 px-2 py-0.5 text-[10.5px] font-semibold text-brand-950 shadow-sm">Cover</span>
                )}
                {index > 0 && item.status === "done" && item.kind === "image" && (
                  <button
                    type="button"
                    onClick={() => makeCover(item)}
                    aria-label="Use as the cover photo"
                    title="Use as the cover photo"
                    className="absolute bottom-1.5 left-1.5 grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                  >
                    <Star className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => remove(item)}
                  aria-label={`Remove ${item.kind === "video" ? "video" : "photo"} ${index + 1}`}
                  className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
                >
                  <X className="size-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {!full && (
          <label
            htmlFor={inputId}
            className={cn(
              "relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-zinc-300 bg-white text-center text-zinc-500 transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800 has-[:focus-visible]:border-brand-500 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500",
              items.length === 0 ? "col-span-full py-8" : "aspect-square",
            )}
          >
            {items.length === 0 ? (
              <>
                <span className="flex items-center gap-2 text-zinc-700">
                  <Camera className="size-5" />
                  <span className="text-[15px] font-semibold">Add photos or a video</span>
                </span>
                <span className="max-w-[34ch] px-4 text-[12.5px] leading-relaxed">A few clear photos get you better prices, faster. Tap to choose, or take one now.</span>
              </>
            ) : (
              <>
                <ImagePlus className="size-5" />
                <span className="text-[11.5px] font-medium">Add more</span>
              </>
            )}
            <input
              id={inputId}
              type="file"
              accept="image/*,video/*"
              multiple
              className="sr-only"
              data-testid="upload-input"
              onChange={(event) => {
                add(Array.from(event.target.files ?? []));
                // Clear it so choosing the same file again still fires a change.
                event.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {notice && (
        <p role="status" className="mt-2 text-xs text-amber-700">
          {notice}
        </p>
      )}
    </div>
  );
}
