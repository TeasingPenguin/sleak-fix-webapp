"use client";

import { ArrowRight, ChevronRight, X } from "lucide-react";
import { motion } from "motion/react";
import { CategoryChip, MediaCount, RoleLine, TimeframeChip, WhereWhen } from "@/components/job/job-meta";
import { JobPhoto } from "@/components/job/job-photo";
import { cn } from "@/lib/cn";
import { excerpt, formatBudget, plural } from "@/lib/format";
import type { JobDTO } from "@/lib/types";
import type { ReactNode } from "react";

/** Where a card sits relative to its pin. Chosen so the card stays on screen. */
export type Placement = { side: "top" | "bottom"; align: "start" | "center" | "end" };

const ALIGN_CLASS = { start: "left-0 -translate-x-7", center: "left-1/2 -translate-x-1/2", end: "right-0 translate-x-7" } as const;
const ORIGIN = { start: "12% ", center: "50% ", end: "88% " } as const;

function Tail({ placement, className }: { placement: Placement; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute size-3.5 rotate-45 rounded-[3px] bg-white",
        placement.side === "top" ? "-bottom-[6px]" : "-top-[6px]",
        placement.align === "center" ? "left-1/2 -translate-x-1/2" : placement.align === "start" ? "left-[21px]" : "right-[21px]",
        className,
      )}
    />
  );
}

/**
 * The quick preview shown while the mouse is over a pin. It never takes the
 * pointer itself, so moving off the pin always dismisses it.
 */
export function HoverCard({ job, now, placement }: { job: JobDTO; now: number; placement: Placement }) {
  const fromY = placement.side === "top" ? 6 : -6;
  return (
    <div className="pointer-events-none relative h-0 w-0" role="tooltip">
      <motion.div
        data-testid="hover-card"
        className={cn("absolute w-[264px]", placement.side === "top" ? "bottom-0" : "top-0", ALIGN_CLASS[placement.align])}
        style={{ transformOrigin: `${ORIGIN[placement.align]}${placement.side === "top" ? "100%" : "0%"}` }}
        initial={{ opacity: 0, y: fromY, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } }}
        exit={{ opacity: 0, y: fromY * 0.6, scale: 0.97, transition: { duration: 0.14, ease: "easeIn" } }}
      >
        <div className="relative rounded-2xl bg-white p-3.5 shadow-pop ring-1 ring-zinc-900/5">
          <Tail placement={placement} />
          <div className="flex items-center gap-1.5">
            <CategoryChip job={job} short />
            <TimeframeChip job={job} />
          </div>
          <p className="mt-2 line-clamp-2 text-[14.5px] font-semibold leading-snug tracking-tight text-zinc-900">{job.title}</p>
          <WhereWhen job={job} now={now} className="mt-1" />
          <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-zinc-100 pt-2.5">
            <span className="text-[13.5px] font-semibold text-zinc-900">{formatBudget(job.budgetMin, job.budgetMax)}</span>
            <RoleLine job={job} className="truncate" />
          </div>
        </div>
      </motion.div>
    </div>
  );
}

/** What a stack of pins shows on hover: how many jobs, and the first few titles. */
export function ClusterHoverCard({ jobs, placement, final = false }: { jobs: JobDTO[]; placement: Placement; final?: boolean }) {
  const fromY = placement.side === "top" ? 6 : -6;
  const town = jobs.every((j) => j.town === jobs[0].town) ? jobs[0].town : "";
  return (
    <div className="pointer-events-none relative h-0 w-0" role="tooltip">
      <motion.div
        data-testid="cluster-hover-card"
        className={cn("absolute w-[244px]", placement.side === "top" ? "bottom-0" : "top-0", ALIGN_CLASS[placement.align])}
        style={{ transformOrigin: `${ORIGIN[placement.align]}${placement.side === "top" ? "100%" : "0%"}` }}
        initial={{ opacity: 0, y: fromY, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } }}
        exit={{ opacity: 0, y: fromY * 0.6, scale: 0.97, transition: { duration: 0.14, ease: "easeIn" } }}
      >
        <div className="relative rounded-2xl bg-white p-3.5 shadow-pop ring-1 ring-zinc-900/5">
          <Tail placement={placement} />
          <p className="text-[13px] font-semibold text-zinc-900">
            {plural(jobs.length, "job")}
            {final ? " at the same spot" : town ? ` in ${town}` : " close together"}
          </p>
          <ul className="mt-1.5 space-y-1">
            {jobs.slice(0, 3).map((job) => (
              <li key={job.id} className="flex items-center gap-2 text-[12.5px] text-zinc-600">
                <JobPhoto job={job} className="size-6 shrink-0 rounded-md" />
                <span className="truncate">{job.title}</span>
              </li>
            ))}
          </ul>
          {jobs.length > 3 && <p className="mt-1 text-[12px] text-zinc-400">and {jobs.length - 3} more</p>}
          <p className="mt-2 border-t border-zinc-100 pt-2 text-[12px] text-zinc-500">{final ? "Click to choose one" : "Click to zoom in"}</p>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * For jobs that share one spot on the map and can never be shown as separate
 * pins (two customers in the same postcode, say): a short list to pick from.
 */
export function StackChooser({ jobs, onChoose, onClose }: { jobs: JobDTO[]; onChoose: (jobId: string) => void; onClose: () => void }) {
  return (
    <div className="relative h-0 w-0">
      <motion.div
        data-testid="stack-chooser"
        role="dialog"
        aria-label={`${jobs.length} jobs at the same spot`}
        className="absolute bottom-0 left-1/2 w-[292px] -translate-x-1/2"
        style={{ transformOrigin: "50% 100%" }}
        initial={{ opacity: 0, y: 12, scale: 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 460, damping: 30, mass: 0.8 } }}
        exit={{ opacity: 0, y: 8, scale: 0.95, transition: { duration: 0.14, ease: "easeIn" } }}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div className="relative rounded-[20px] bg-white p-1.5 shadow-pop ring-1 ring-zinc-900/5">
          <Tail placement={{ side: "top", align: "center" }} />
          <div className="flex items-center justify-between py-1 pl-2.5 pr-1">
            <p className="text-[13px] font-semibold text-zinc-900">{plural(jobs.length, "job")} at the same spot</p>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-7 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
              <X className="size-4" />
            </button>
          </div>
          <ul className="scroll-slim max-h-[264px] space-y-0.5 overflow-y-auto overscroll-contain">
            {jobs.map((job) => (
              <li key={job.id}>
                <button type="button" data-testid="stack-choice" data-job={job.id} onClick={() => onChoose(job.id)} className="flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-zinc-900/[0.05]">
                  <JobPhoto job={job} className="size-11 shrink-0 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold leading-tight text-zinc-900">{job.title}</span>
                    <span className="mt-0.5 flex items-baseline gap-1.5 text-[12px] text-zinc-500">
                      <span className="shrink-0 font-medium text-zinc-700">{formatBudget(job.budgetMin, job.budgetMax)}</span>
                      <RoleLine job={job} className="truncate text-[12px]" />
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-zinc-400" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * The bubble that opens when a pin is clicked: cover photo, the essentials,
 * and the way in to the full job. Anchored to the pin and moves with the map.
 */
export function PopupCard({ job, now, onOpen, onClose, action }: { /** Sits beside the button that opens the job. */ action?: ReactNode; job: JobDTO; now: number; onOpen: () => void; onClose: () => void }) {
  return (
    <div className="relative h-0 w-0">
      <motion.div
        data-testid="job-popup"
        role="dialog"
        aria-label={job.title}
        className={cn("absolute bottom-0 left-1/2 -translate-x-1/2", action ? "w-[380px]" : "w-[320px]")}
        style={{ transformOrigin: "50% 100%" }}
        initial={{ opacity: 0, y: 14, scale: 0.86 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 460, damping: 30, mass: 0.8 } }}
        exit={{ opacity: 0, y: 8, scale: 0.94, transition: { duration: 0.15, ease: "easeIn" } }}
        // A drag or scroll that starts on the bubble shouldn't move the map underneath it.
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div className="relative rounded-[22px] bg-white shadow-pop ring-1 ring-zinc-900/5">
          <Tail placement={{ side: "top", align: "center" }} />
          <div className="relative overflow-hidden rounded-[22px]">
            <button type="button" onClick={onOpen} className="group relative block h-[148px] w-full cursor-pointer overflow-hidden text-left" aria-label={`Open ${job.title}`}>
              <JobPhoto job={job} large className="size-full transition-transform duration-500 ease-out group-hover:scale-[1.04]" />
              <span className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 to-transparent" />
              <MediaCount job={job} className="absolute bottom-2.5 left-2.5" />
              <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/55 px-2 py-1 font-mono text-[10.5px] font-medium tracking-wide text-white backdrop-blur-sm">{job.ref}</span>
            </button>
            <div className="p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <CategoryChip job={job} short />
                <TimeframeChip job={job} />
              </div>
              <h3 className="mt-2.5 line-clamp-2 text-[16px] font-semibold leading-snug tracking-tight text-zinc-900">{job.title}</h3>
              <WhereWhen job={job} now={now} className="mt-1" />
              {job.description && <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-zinc-600">{excerpt(job.description, 130)}</p>}
              <div className="mt-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Budget</p>
                  <p className="text-[15px] font-semibold leading-tight text-zinc-900">{formatBudget(job.budgetMin, job.budgetMax)}</p>
                </div>
                <RoleLine job={job} className="truncate text-right" />
              </div>
              <div className={cn("mt-3.5 grid gap-2", action && "grid-cols-2")}>
              <button
                type="button"
                data-testid="open-info"
                onClick={onOpen}
                className="group flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 text-sm font-medium text-white shadow-sm transition-colors hover:bg-zinc-800 active:scale-[0.99]"
              >
                Open info
                <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>
                {action}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-2.5 top-2.5 grid size-7 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/65"
          >
            <X className="size-4" />
          </button>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * The phone version of the bubble: a card docked to the bottom of the screen,
 * where a thumb can reach it and it can't run off the edge of the map.
 */
export function PeekCard({ job, now, onOpen, onClose, className, action }: { action?: ReactNode; job: JobDTO; now: number; onOpen: () => void; onClose: () => void; className?: string }) {
  return (
    <motion.div
      data-testid="job-popup"
      role="dialog"
      aria-label={job.title}
      className={cn("glass overflow-hidden rounded-3xl !bg-white", className)}
      initial={{ opacity: 0, y: 40 }}
      animate={{ opacity: 1, y: 0, transition: { type: "spring", stiffness: 420, damping: 34 } }}
      exit={{ opacity: 0, y: 40, transition: { duration: 0.18, ease: "easeIn" } }}
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.05, bottom: 0.6 }}
      onDragEnd={(_event, info) => {
        if (info.offset.y > 70 || info.velocity.y > 500) onClose();
        else if (info.offset.y < -40) onOpen();
      }}
    >
      <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-zinc-200" aria-hidden="true" />
      <div className="flex gap-3 p-3 pt-2.5">
        <button type="button" onClick={onOpen} className="relative size-[92px] shrink-0 overflow-hidden rounded-2xl" aria-label={`Open ${job.title}`}>
          <JobPhoto job={job} className="size-full" />
          <MediaCount job={job} className="absolute bottom-1.5 left-1.5 !px-1.5 !py-0.5" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1.5 pr-7">
            <CategoryChip job={job} short />
            <TimeframeChip job={job} />
          </div>
          <h3 className="mt-1.5 line-clamp-2 text-[15px] font-semibold leading-snug tracking-tight text-zinc-900">{job.title}</h3>
          <WhereWhen job={job} now={now} className="mt-0.5" />
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-2.5 top-3 grid size-8 place-items-center rounded-full bg-zinc-100 text-zinc-600 active:bg-zinc-200">
          <X className="size-4" />
        </button>
      </div>
      <div className={cn("border-t border-zinc-100 px-3 py-2.5", action ? "grid grid-cols-2 gap-2" : "flex items-center gap-3")}>
        <div className={cn("min-w-0 flex-1", action && "col-span-2 flex items-baseline justify-between gap-3")}>
          <p className="text-[15px] font-semibold leading-tight text-zinc-900">{formatBudget(job.budgetMin, job.budgetMax)}</p>
          <RoleLine job={job} className="block truncate" />
        </div>
        <button
          type="button"
          data-testid="open-info"
          onClick={onOpen}
          className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-zinc-900 pl-4 pr-3 text-sm font-medium text-white shadow-sm active:scale-[0.98]"
        >
          Open info
          <ChevronRight className="size-4" />
        </button>
        {action}
      </div>
    </motion.div>
  );
}
