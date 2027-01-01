"use client";
import { JobHistory } from "@/components/admin/job-history";
import { JobChat } from "@/components/inbox";

import { CalendarClock, Home, PoundSterling, Timer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PROPERTY_TYPES, TIMEFRAMES } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatBudget, formatDate, timeAgo } from "@/lib/format";
import { stageOf } from "@/lib/stages";
import { ScopeLists } from "./scope";
import type { JobDTO } from "@/lib/types";
import { Dialog } from "../ui/dialog";
import { Gallery } from "./gallery";
import { CategoryChip, StatusChip, TimeframeChip, WhereWhen } from "./job-meta";
import { StageChip } from "./stage-chip";

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-600">{icon}</span>
      <div className="min-w-0">
        <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">{label}</dt>
        <dd className="text-[14px] font-semibold leading-snug text-zinc-900">{value}</dd>
      </div>
    </div>
  );
}

/** A titled block in the detail window's right-hand column. */
export function Section({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-zinc-100 px-5 py-5 sm:px-6", className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * The big window behind "Open info": photos and videos on one side, the full
 * brief on the other. What comes after the brief depends on who is looking,
 * so each role passes its own section in as `children`.
 */
export function JobDetail({
  job,
  now,
  open,
  onClose,
  children,
  footer,
  top,
}: {
  job: JobDTO | null;
  now: number;
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
  /** Pinned to the bottom of the details column, for the main action on phones. */
  footer?: ReactNode;
  top?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  // Every opening starts with the photos at their normal size, the same job's included: left big,
  // they would be all there was to see the next time.
  const showing = open && job ? job.id : null;
  if (expandedFor !== showing) {
    setExpandedFor(showing);
    setExpanded(false);
  }

  return (
    <Dialog
      open={open && job !== null}
      onOpenChange={(next) => !next && onClose()}
      title={job?.title ?? "Job"}
      description="Job details"
      className="sm:h-[min(780px,92dvh)] sm:max-w-[1060px]"
    >
      {job && (
        <div data-testid="job-detail" data-job={job.id} className="relative flex min-h-0 flex-1 flex-col">
          {/* Below a desktop's width it all scrolls as one, photos too, so there is nowhere a swipe does nothing and
              a phone on its side can still get to the details. With room for two columns, only the details scroll. */}
          <div className={cn("scroll-slim min-h-0 flex-1 overscroll-contain lg:flex lg:overflow-hidden", expanded ? "overflow-hidden" : "overflow-y-auto")}>
            <Gallery
              media={job.media}
              category={job.category}
              title={job.title}
              expanded={expanded}
              onToggleExpand={() => setExpanded((v) => !v)}
              className={cn(expanded ? "h-full w-full" : "h-[max(38dvh,240px)] max-h-[340px] shrink-0 lg:h-auto lg:max-h-none lg:w-[52%]")}
            />

            {/* min-w-0: without it, any one line in a section that can't wrap widens this column past the window's edge, where it is cut off. */}
            <div className={cn("lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col", expanded ? "hidden" : "lg:flex")}>
              <div className="scroll-slim lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
                {top && <div className="px-5 pt-5 sm:px-6 lg:pr-14">{top}</div>}
                <header className="px-5 pb-5 pt-5 sm:px-6 lg:pr-14">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11.5px] font-medium tracking-wider text-zinc-400">{job.ref}</span>
                    {/* The admin's chip knows about Paid; everyone else sees the plain status. */}
                    {job.role === "admin" ? <StageChip stage={stageOf(job)} /> : <StatusChip status={job.status} />}
                    <CategoryChip job={job} />
                    <TimeframeChip job={job} />
                  </div>
                  <h2 className="mt-3 text-balance text-[22px] font-semibold leading-tight tracking-tight text-zinc-900 sm:text-2xl">{job.title}</h2>
                  <JobChat id={job.id} />
                  {job.role === "admin" && <JobHistory key={job.id} id={job.id} />}
                  <WhereWhen job={job} now={now} className="mt-2 text-[13.5px]" />
                </header>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-zinc-100 px-5 py-5 sm:px-6">
                  <Fact icon={<PoundSterling className="size-4" />} label="Budget" value={formatBudget(job.budgetMin, job.budgetMax)} />
                  <Fact icon={<Timer className="size-4" />} label="Needed" value={`${TIMEFRAMES[job.timeframe].label} · ${TIMEFRAMES[job.timeframe].hint.toLowerCase()}`} />
                  <Fact icon={<Home className="size-4" />} label="Property" value={job.propertyType ? PROPERTY_TYPES[job.propertyType] : "Not said"} />
                  <Fact icon={<CalendarClock className="size-4" />} label="Posted" value={<span title={formatDate(job.createdAt)}>{timeAgo(job.createdAt, now)}</span>} />
                </dl>

                <Section title="The job">
                  {job.description ? (
                    <p className="whitespace-pre-line text-[14.5px] leading-relaxed text-zinc-700">{job.description}</p>
                  ) : (
                    <p className="text-sm text-zinc-400">No description was added.</p>
                  )}
                  <ScopeLists scope={job.scope} included="The customer wants included" excluded="The customer wants left out" className="mt-4" testId="customer-scope" />
                </Section>

                {children}
              </div>
              {footer && <div className="sticky bottom-0 z-10 shrink-0 border-t border-zinc-100 bg-white/95 px-5 py-3 backdrop-blur pb-safe sm:px-6">{footer}</div>}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
