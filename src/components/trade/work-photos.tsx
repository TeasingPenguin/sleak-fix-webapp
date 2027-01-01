"use client";
import { queuePhoto } from "@/lib/client/offline-work";

import { Camera, CircleAlert, CircleCheckBig, ImagePlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { kindOf, prepare, preparePicture, sendFile } from "@/lib/client/upload";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { LIMITS } from "@/lib/schemas";
import { PHOTOS_RULE } from "@/lib/terms";
import type { TradeJob, WorkPhase, WorkPhotoDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { DropZone } from "../ui/drop-zone";
import { Spinner } from "../ui/spinner";

const WORDS: Record<WorkPhase, { title: string; hint: string }> = {
  before: { title: "Before", hint: "How it was when you arrived" },
  after: { title: "After", hint: "How you left it" },
};

function Half({ phase, photos, url, locked, refresh, onBusy }: { phase: WorkPhase; photos: WorkPhotoDTO[]; url: string; locked: boolean; refresh: () => unknown; onBusy: (busy: boolean) => void }) {
  // How many are left to send, and how far the one going now has got. A video can take minutes on a phone.
  const [sending, setSending] = useState<{ left: number; done: number } | null>(null);

  const add = async (files: File[]) => {
    onBusy(true);
    try {
      for (const [i, file] of files.entries()) {
        const left = files.length - i;
        setSending({ left, done: 0 });
        try {
          const kind = kindOf(file);
          if (!kind) throw new Error(`${file.name} isn't a photo or a video.`);
          const body = kind === "image" ? await preparePicture(file) : (await prepare(file)).body;
          if (kind === "image") {
            if (!(await queuePhoto(url, phase, body, (done) => setSending({ left, done })))) toast.info("Saved on this device. Reopen Sleak Fix online to send.");
          } else await sendFile(`${url}?phase=${phase}&kind=${kind}`, body, (done) => setSending({ left, done }));
        } catch (error) {
          toast.error(error instanceof ApiFailure ? errorMessage(error) : error instanceof Error ? error.message : "That file couldn't be sent.");
        }
      }
      await refresh();
    } finally {
      setSending(null);
      onBusy(false);
    }
  };

  const remove = async (photo: WorkPhotoDTO) => {
    try {
      await api(photo.url, { method: "DELETE" });
    } catch (error) {
      toast.error(errorMessage(error));
    }
    await refresh();
  };

  return (
    <div data-testid={`work-${phase}`} data-count={photos.length}>
      <p className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-zinc-900">
          {WORDS[phase].title} <span className="font-normal tabular-nums text-zinc-500">· {photos.length}</span>
        </span>
        <span className="text-[12px] text-zinc-500">{WORDS[phase].hint}</span>
      </p>
      <ul className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {photos.map((photo) => (
          <li key={photo.id} className="group relative aspect-square overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-inset ring-zinc-900/10" data-testid="work-photo">
            {photo.kind === "video" ? (
              <video src={photo.url} controls playsInline preload="metadata" className="size-full bg-zinc-900 object-contain" aria-label={`${phase} video`} data-testid="work-video" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- their own photo, behind their own sign-in
              <img src={photo.url} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
            )}
            {!locked && (
              <button type="button" aria-label={`Remove this ${phase} ${photo.kind === "video" ? "video" : "photo"}`} onClick={() => void remove(photo)} className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-zinc-950/65 text-white hover:bg-zinc-950">
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <DropZone accept="image/*,video/*,.heic,.heif,.mov,.mp4,.m4v,.webm" multiple disabled={sending !== null} onFiles={(files) => void add(files)} label={`Add ${phase} photos or videos`} testId={`add-${phase}`} className={photos.length > 0 ? "mt-2" : undefined}>
        {sending ? (
          <>
            <Spinner className="size-4" />
            <span className="tabular-nums">
              Sending {Math.round(sending.done * 100)}%{sending.left > 1 ? ` · ${sending.left} left` : ""}
            </span>
          </>
        ) : (
          <>
            <ImagePlus className="size-5 shrink-0 text-zinc-500" />
            <span>Choose photos or videos, or drag them here</span>
          </>
        )}
      </DropZone>
    </div>
  );
}

/**
 * Where the tradesman who has a job adds their photos and videos of it:
 * before they start, and after they finish. They are told plainly that they
 * aren't paid without both. Each goes up as it is chosen, and Submit says they
 * are all in. Only they and the admin are ever sent these.
 */
export function WorkPhotos({ job, api: base, refresh, className }: { job: TradeJob; api: string; refresh: () => unknown; className?: string }) {
  const { pending, run } = useAction(refresh);
  // Counted, because both halves can be sending at once.
  const [uploading, setUploading] = useState(0);
  if (!job.work) return null;
  const url = `${base}/jobs/${job.id}/photos`;
  const both = job.work.before.length > 0 && job.work.after.length > 0;
  const submitted = job.work.submittedAt !== null;
  const onBusy = (busy: boolean) => setUploading((n) => n + (busy ? 1 : -1));
  return (
    <div className={cn("rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200", className)} data-testid="work-photos" data-in={both} data-submitted={submitted}>
      <p className="flex items-center gap-2 text-[14px] font-semibold text-zinc-900">
        <Camera className="size-4 text-zinc-500" />
        Before and after photos and videos
      </p>
      <p className={cn("mt-2 flex gap-2 rounded-xl px-3 py-2 text-[12.5px] leading-relaxed ring-1 ring-inset", submitted ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-amber-50 text-amber-950 ring-amber-200/70")} data-testid="photos-rule">
        {submitted ? <CircleCheckBig className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />}
        <span>{submitted ? "Submitted. You can still add more, but not remove any." : both ? "Both are in. Press Submit when you've added everything. After that you can add more, but not remove any." : PHOTOS_RULE}</span>
      </p>
      <div className="mt-3.5 space-y-4">
        <Half phase="before" photos={job.work.before} url={url} locked={submitted} refresh={refresh} onBusy={onBusy} />
        <Half phase="after" photos={job.work.after} url={url} locked={submitted} refresh={refresh} onBusy={onBusy} />
      </div>
      {!submitted && (
        <Button variant="primary" size="md" className="mt-4 w-full" disabled={!both || uploading > 0} loading={pending === "submit"} onClick={() => void run("submit", () => api(`${base}/jobs/${job.id}/progress`, { body: { action: "submit_work" } }), "Submitted")} data-testid="submit-work">
          <CircleCheckBig className="size-4" />
          Submit
        </Button>
      )}
      <p className="mt-2.5 text-[12px] leading-relaxed text-zinc-500">Up to 12 files for each half, {LIMITS.workVideosEach} of them videos. Each video can be up to {LIMITS.videoBytes / 1024 / 1024} MB.</p>
    </div>
  );
}
