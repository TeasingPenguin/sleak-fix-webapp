"use client";

import { Check, Trophy } from "lucide-react";
import { motion } from "motion/react";
import { useRef, type PointerEvent } from "react";
import { JobPhoto } from "@/components/job/job-photo";
import { StageDot } from "@/components/job/stage-dot";
import { pinBadge } from "@/components/job/describe";
import { useNow } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { stageOf } from "@/lib/stages";
import type { JobDTO } from "@/lib/types";

/** The photo tile is this many pixels square; the pointer adds a little underneath. */
export const PIN_SIZE = 58;
export const PIN_HEIGHT = 67;

export type PinState = "idle" | "hover" | "selected";

/**
 * Tells a click from the end of a map drag. Dragging the map can start on a
 * pin, and the browser still fires `click` when the pointer comes back up on
 * the same element, so only count it if the pointer barely moved.
 */
export function usePress(onPress: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (event: PointerEvent) => {
      start.current = { x: event.clientX, y: event.clientY };
    },
    onClick: (event: { clientX: number; clientY: number; detail: number; stopPropagation: () => void }) => {
      // Keyboard activation reports no movement and no pointerdown.
      const moved = start.current && event.detail > 0 ? Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) : 0;
      start.current = null;
      if (moved > 6) return;
      onPress();
    },
    // A double click on a pin shouldn't also zoom the map underneath it.
    onDoubleClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  };
}

const ENTER = { type: "spring", stiffness: 520, damping: 30, mass: 0.8 } as const;
const HOVER = { type: "spring", stiffness: 480, damping: 26 } as const;

function Badge({ job }: { job: JobDTO }) {
  const badge = pinBadge(job);
  if (!badge) return null;
  const base = "absolute -right-1.5 -top-1.5 z-10 grid h-[22px] min-w-[22px] place-items-center rounded-full px-1 text-[11.5px] font-semibold leading-none shadow-sm ring-2 ring-white";
  if (badge.kind === "count") {
    return (
      <span className={cn(base, "bg-brand-500 tabular-nums text-brand-950")} aria-hidden="true">
        {badge.count}
      </span>
    );
  }
  if (badge.kind === "won") {
    return (
      <span className={cn(base, "bg-emerald-500 text-white")} aria-hidden="true">
        <Trophy className="size-3" strokeWidth={2.6} />
      </span>
    );
  }
  return (
    <span className={cn(base, badge.kind === "awarded" ? "bg-emerald-500 text-white" : "bg-zinc-900 text-white")} aria-hidden="true">
      <Check className="size-3" strokeWidth={3.2} />
    </span>
  );
}

const DAY_MS = 86_400_000;

/**
 * How many days ago the job was posted, as a little red calendar on the bottom left of the pin
 * (Jordan, 11 December 2026), so an old job stands out without having to open it. The stage dot is
 * top left, the count top right and an urgent job's red dot bottom right.
 */
function AgeBadge({ createdAt }: { createdAt: number }) {
  const now = useNow(10 * 60_000);
  const days = Math.max(0, Math.floor((now - createdAt) / DAY_MS));
  return (
    <span className="absolute -left-1.5 bottom-px z-10 flex w-[22px] flex-col overflow-hidden rounded-[5px] shadow-sm ring-2 ring-white" data-testid="pin-age" data-days={days} aria-hidden="true">
      <span className="flex h-[5px] items-center justify-center gap-[6px] bg-red-700">
        <span className="size-[2px] rounded-full bg-white/80" />
        <span className="size-[2px] rounded-full bg-white/80" />
      </span>
      <span className="grid h-[15px] place-items-center bg-red-500 text-[10.5px] font-bold tabular-nums leading-none text-white">{days > 99 ? "99+" : days}</span>
    </span>
  );
}

/**
 * One job on the map: its first photo in a rounded tile with a pointer
 * underneath, the way Apple Maps shows photos. It drops in on a spring, lifts
 * when hovered and grows an orange ring when selected.
 */
export function JobPin({
  job,
  state,
  label,
  delay = 0,
  burst,
  onHoverChange,
  onPress,
}: {
  job: JobDTO;
  state: PinState;
  /** Read out by screen readers and shown nowhere. */
  label: string;
  /** Seconds to wait before dropping in, for a staggered entrance. */
  delay?: number;
  /** Pixel offset to fly in from, used when a stack of pins splits apart. */
  burst?: { x: number; y: number };
  onHoverChange: (hovering: boolean) => void;
  onPress: () => void;
}) {
  const press = usePress(onPress);
  const selected = state === "selected";
  const lifted = state !== "idle";
  const urgent = job.timeframe === "emergency" && job.status === "open";

  return (
    <motion.div
      className="relative"
      style={{ width: PIN_SIZE, height: PIN_HEIGHT, transformOrigin: "50% 100%" }}
      initial={{ opacity: 0, scale: 0.15, x: burst?.x ?? 0, y: burst?.y ?? 0 }}
      animate={{ opacity: 1, scale: 1, x: 0, y: 0, transition: { ...ENTER, delay } }}
      exit={{ opacity: 0, scale: 0.15, transition: { duration: 0.16, ease: "easeIn" } }}
    >
      <motion.button
        type="button"
        data-testid="job-pin"
        data-job={job.id}
        data-state={state}
        aria-label={label}
        aria-pressed={selected}
        {...press}
        onPointerEnter={(event) => event.pointerType === "mouse" && onHoverChange(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && onHoverChange(false)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHoverChange(true)}
        onBlur={() => onHoverChange(false)}
        animate={{ scale: selected ? 1.14 : lifted ? 1.08 : 1, y: lifted ? -3 : 0 }}
        whileTap={{ scale: selected ? 1.08 : 0.96 }}
        transition={HOVER}
        style={{ transformOrigin: "50% 100%" }}
        className="group absolute inset-0 block cursor-pointer rounded-[20px] outline-none focus-visible:[&>span:nth-child(2)]:ring-2 focus-visible:[&>span:nth-child(2)]:ring-brand-500 focus-visible:[&>span:nth-child(2)]:ring-offset-2"
      >
        {/* The pointer: a rotated square whose lower corner pokes out under the tile. */}
        <span
          className={cn(
            "absolute bottom-[3px] left-1/2 size-[15px] -translate-x-1/2 rotate-45 rounded-[4px] shadow-pin transition-colors duration-200",
            selected ? "bg-brand-500" : "bg-white",
          )}
        />
        <span
          className={cn(
            "absolute left-0 top-0 block overflow-hidden rounded-[19px] border-[3px] shadow-pin transition-[border-color] duration-200",
            selected ? "border-brand-500" : "border-white",
            job.status === "paused" || job.status === "archived" ? "grayscale" : "",
          )}
          style={{ width: PIN_SIZE, height: PIN_SIZE }}
        >
          <JobPhoto job={job} className="size-full rounded-[15px]" />
        </span>
        <Badge job={job} />
        <AgeBadge createdAt={job.createdAt} />
        {/* Whether a tradesman has been paid is only worked out for the admin, who is the only one told. */}
        <StageDot stage={job.role === "admin" ? stageOf(job) : job.status} className="absolute -left-1 -top-1 z-10 size-4 shadow-sm ring-2 ring-white" />
        {urgent && (
          <span className="absolute -right-1 bottom-2 z-10 grid size-3.5 place-items-center" aria-hidden="true">
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-red-500" />
            <span className="relative size-3.5 rounded-full bg-red-500 ring-2 ring-white" />
          </span>
        )}
      </motion.button>
    </motion.div>
  );
}

/**
 * Several jobs too close together to show separately at this zoom: a fanned
 * stack of their photos with a count. Pressing it zooms in until they part.
 */
export function ClusterPin({
  jobs,
  label,
  active,
  selected = false,
  delay = 0,
  onHoverChange,
  onPress,
}: {
  jobs: JobDTO[];
  label: string;
  active: boolean;
  /** One of its jobs is the selected one, and this stack is as far apart as it will ever get. */
  selected?: boolean;
  delay?: number;
  onHoverChange: (hovering: boolean) => void;
  onPress: () => void;
}) {
  const press = usePress(onPress);
  // Front photo last so it paints on top.
  const stack = jobs.slice(0, 3).reverse();
  const tilt = stack.length === 3 ? [-11, 9, 0] : stack.length === 2 ? [-9, 0] : [0];
  const shift = stack.length === 3 ? [-9, 9, 0] : stack.length === 2 ? [-8, 0] : [0];

  return (
    <motion.div
      className="relative"
      style={{ width: PIN_SIZE + 10, height: PIN_HEIGHT, transformOrigin: "50% 100%" }}
      initial={{ opacity: 0, scale: 0.15 }}
      animate={{ opacity: 1, scale: 1, transition: { ...ENTER, delay } }}
      exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.16, ease: "easeIn" } }}
    >
      <motion.button
        type="button"
        data-testid="cluster-pin"
        data-count={jobs.length}
        data-jobs={jobs.map((j) => j.id).join(" ")}
        data-selected={selected}
        aria-label={label}
        {...press}
        onPointerEnter={(event) => event.pointerType === "mouse" && onHoverChange(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && onHoverChange(false)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHoverChange(true)}
        onBlur={() => onHoverChange(false)}
        animate={{ scale: selected ? 1.12 : active ? 1.08 : 1, y: active || selected ? -3 : 0 }}
        whileTap={{ scale: 0.96 }}
        transition={HOVER}
        style={{ transformOrigin: "50% 100%" }}
        className="absolute inset-0 block cursor-pointer rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
      >
        <span className={cn("absolute bottom-[3px] left-1/2 size-[15px] -translate-x-1/2 rotate-45 rounded-[4px] shadow-pin transition-colors duration-200", selected ? "bg-brand-500" : "bg-white")} />
        {stack.map((job, index) => (
          <motion.span
            key={job.id}
            className={cn(
              "absolute left-[5px] top-0 block overflow-hidden rounded-[19px] border-[3px] shadow-pin transition-[border-color] duration-200",
              // Only the front photo takes the ring, so the stack still reads as a stack.
              selected && index === stack.length - 1 ? "border-brand-500" : "border-white",
            )}
            style={{ width: PIN_SIZE, height: PIN_SIZE, transformOrigin: "50% 90%" }}
            animate={{ rotate: tilt[index] * (active ? 1.5 : 1), x: shift[index] * (active ? 1.5 : 1) }}
            transition={HOVER}
          >
            <JobPhoto job={job} className="size-full rounded-[15px]" />
          </motion.span>
        ))}
        <span className="absolute -right-1 -top-2 z-10 grid h-6 min-w-6 place-items-center rounded-full bg-zinc-900 px-1.5 text-xs font-semibold tabular-nums leading-none text-white shadow-sm ring-2 ring-white" aria-hidden="true">
          {jobs.length}
        </span>
      </motion.button>
    </motion.div>
  );
}
