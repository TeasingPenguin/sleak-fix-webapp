"use client";

import { Check } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { CategoryChip, RoleLine, WhereWhen } from "@/components/job/job-meta";
import { StageDot } from "@/components/job/stage-dot";
import { JobPhoto } from "@/components/job/job-photo";
import { cn } from "@/lib/cn";
import { formatBudget } from "@/lib/format";
import { stageOf } from "@/lib/stages";
import type { JobDTO } from "@/lib/types";

/** One job in the side list. Hovering it lights up its pin; clicking flies the map there. */
export function JobRow({
  job,
  now,
  selected,
  hovered,
  ticked,
  onSelect,
  onHover,
}: {
  job: JobDTO;
  now: number;
  selected: boolean;
  hovered: boolean;
  /** Whether it is ticked, while several are being chosen. Left out the rest of the time. */
  ticked?: boolean;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
}) {
  const urgent = job.timeframe === "emergency" && job.status === "open";
  return (
    <motion.li layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.2 }}>
      <button
        type="button"
        data-testid="job-row"
        data-job={job.id}
        aria-pressed={ticked ?? selected}
        data-ticked={ticked}
        onClick={onSelect}
        onPointerEnter={(event) => event.pointerType === "mouse" && onHover(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && onHover(false)}
        className={cn(
          "group flex w-full gap-3 rounded-2xl p-2 text-left transition-colors duration-150",
          (ticked ?? selected) ? "bg-brand-50 ring-1 ring-inset ring-brand-200" : hovered ? "bg-zinc-900/[0.05]" : "hover:bg-zinc-900/[0.05]",
        )}
      >
        <span className="relative shrink-0">
          <JobPhoto job={job} className={cn("size-[68px] rounded-xl", (job.status === "paused" || job.status === "archived") && "grayscale")} />
          {ticked !== undefined && (
            <span
              className={cn(
                "absolute right-1 top-1 grid size-6 place-items-center rounded-lg shadow-sm ring-2 ring-white",
                ticked ? "bg-zinc-900 text-white" : "bg-white/90 text-transparent",
              )}
              aria-hidden="true"
            >
              <Check className="size-4" strokeWidth={3} />
            </span>
          )}
          {urgent && <span className="absolute -left-1 -top-1 size-3 rounded-full bg-red-500 ring-2 ring-white" aria-hidden="true" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col py-0.5">
          <span className="flex items-center justify-between gap-2">
            <CategoryChip job={job} short className="h-5 px-1.5 text-[11px]" />
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tracking-wide text-zinc-400">
              {/* Open and paused jobs share the admin's first tab. */}
              {job.role === "admin" && <StageDot stage={stageOf(job)} className="size-2.5" />}
              {job.ref}
            </span>
          </span>
          <span className="mt-1 truncate text-[14px] font-semibold leading-tight tracking-tight text-zinc-900">{job.title}</span>
          {job.role === "tradesman" && job.start?.on && (
            <span className="block text-xs font-semibold text-teal-800">
              {job.start.agreed ? "Visit" : "Proposed"} · {job.start.on} {job.start.time}
            </span>
          )}
          <WhereWhen job={job} now={now} className="mt-0.5 text-[12px]" />
          <span className="mt-1 flex items-baseline justify-between gap-2">
            <span className="shrink-0 text-[12.5px] font-semibold text-zinc-800">{formatBudget(job.budgetMin, job.budgetMax)}</span>
            <RoleLine job={job} className="truncate text-[12px]" />
          </span>
        </span>
      </button>
    </motion.li>
  );
}

export function EmptyList({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">{icon}</span>
      <p className="mt-3 text-sm font-semibold text-zinc-900">{title}</p>
      <p className="mt-1 max-w-[30ch] text-[13px] leading-relaxed text-zinc-500">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="space-y-1 p-2" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex gap-3 p-2">
          <span className="skeleton size-[68px] shrink-0 rounded-xl" />
          <span className="flex flex-1 flex-col gap-2 py-1">
            <span className="skeleton h-4 w-20 rounded-full" />
            <span className="skeleton h-4 w-4/5 rounded-md" />
            <span className="skeleton h-3 w-3/5 rounded-md" />
          </span>
        </li>
      ))}
    </ul>
  );
}
