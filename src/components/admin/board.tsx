"use client";

import {
  DndContext,
  KeyboardCode,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { Archive, ArchiveRestore, Clock, Hand, HardHat, MapPin, Search, UserRound, X } from "lucide-react";
import { animate, AnimatePresence, LayoutGroup, motion, useMotionValue } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { liveQuotes } from "@/components/job/describe";
import { CategoryChip } from "@/components/job/job-meta";
import { JobPhoto } from "@/components/job/job-photo";
import { useEscape, useIsDesktop } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { formatDay, formatPence, plural, timeAgo } from "@/lib/format";
import { ukDay } from "@/lib/late";
import { boardMoney, pipelineOf, pipelines, stepOf, type Pipeline } from "@/lib/job-pipelines";
import { marginPence } from "@/lib/money";
import { StageDot } from "@/components/job/stage-dot";
import { BOARD_STAGE_IDS, checkMove, STAGES, type MoveCheck, type StageId } from "@/lib/stages";
import { originWords } from "@/lib/origin";
import type { AdminJob } from "@/lib/types";
import { Tooltip } from "../ui/tooltip";
import { costOf, movableOf, tradeLabel, winnerOf } from "./moves";

const SETTLE = { type: "spring", stiffness: 520, damping: 38, mass: 0.7 } as const;
const FLY = { type: "spring", stiffness: 380, damping: 34, mass: 0.85 } as const;
const ARCHIVE_DROP = "archive-drop";

/**
 * What putting a card here would do, in a few words. Shown on the column while a card is held
 * over it. `how` is "Drop" for a dragged card and "Press" for one picked up with its hand.
 */
function dropLabel(check: MoveCheck, to: StageId, how: "Drop" | "Press" = "Drop"): string {
  if (check.kind === "blocked") return check.reason;
  if (check.kind === "needs_winner") return `${how} to pick who gets it`;
  if (check.kind === "needs_payment") return `${how} to record the payment`;
  if (check.kind === "same") return "It's already here";
  if (to === "open") return `${how} to put it out for prices`;
  if (to === "paused") return `${how} to hide it from tradesmen`;
  if (to === "completed") return `${how} to mark it complete`;
  if (to === "archived") return `${how} to archive it`;
  return `${how} to move it to ${STAGES[to].label}`;
}

/** The line of money on a card, which means something different at each stage. */
/** The columns whose header always adds up what their jobs come to. */
const TALLIED: StageId[] = ["awarded", "in_progress", "completed", "paid", "internal"];

function moneyLine(job: AdminJob, stage: StageId): { text: string; tone: string } {
  const winner = winnerOf(job);
  const cost = costOf(job);
  // Done by the business: there is no tradesman to pay, whoever is down on it.
  if (job.teamJob || stage === "internal") return { text: "Internal · nobody to pay", tone: "text-violet-700" };
  if (winner && cost !== null) {
    if (stage === "paid") return { text: `Paid ${formatPence(cost)}${job.invoice?.paidAt ? ` · ${formatDay(job.invoice.paidAt)}` : ""}`, tone: "text-teal-700" };
    if (stage === "completed") return { text: `${formatPence(cost)} to pay`, tone: "text-sky-700" };
    return { text: formatPence(cost), tone: "text-zinc-900" };
  }
  const live = liveQuotes(job.quotes).filter((q) => q.status === "submitted");
  if (live.length === 0) return { text: "No prices yet", tone: "text-zinc-400" };
  return { text: `${plural(live.length, "price")} · from ${formatPence(Math.min(...live.map((q) => q.amountPence)))}`, tone: "text-brand-700" };
}

/* ----------------------------------- a card ----------------------------------- */

/** Whether the customer posted the job themselves or it was put in for them, as one small line. */
function OriginTag({ job }: { job: AdminJob }) {
  const words = originWords(job.origin);
  return (
    <span className={cn("mt-0.5 block truncate text-[11px] font-medium", words.customer ? "text-sky-700" : "text-zinc-400")} title={words.long} data-testid="card-origin" data-origin={job.origin.how}>
      {words.short}
    </span>
  );
}

function CardBody({ job, stage, now }: { job: AdminJob; stage: StageId; now: number }) {
  const winner = winnerOf(job);
  const money = moneyLine(job, stage);
  const margin = marginPence(job.customerPricePence, costOf(job));
  const urgent = job.timeframe === "emergency" && (stage === "open" || stage === "paused");
  return (
    <>
      <span className="flex gap-2.5">
        <span className="relative shrink-0">
          <JobPhoto job={job} className={cn("size-12 rounded-xl", stage === "paused" && "grayscale")} />
          {urgent && <span className="absolute -left-1 -top-1 size-3 rounded-full bg-red-500 ring-2 ring-white" aria-label="Urgent" />}
        </span>
        <span className="min-w-0 flex-1 pr-7">
          <span className="line-clamp-2 text-[13.5px] font-semibold leading-snug tracking-tight text-zinc-900">{job.title}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-zinc-500">
            <span className="shrink-0 whitespace-nowrap font-mono tracking-wide text-zinc-400">{job.ref}</span>
            <span aria-hidden="true">·</span>
            <MapPin className="size-3 shrink-0" />
            <span className="truncate">{job.areaLabel || job.town || job.outcode}</span>
          </span>
          <OriginTag job={job} />
          {job.budgetMax != null && job.quotes.some((q) => q.status === "submitted" && (q.customerPricePence ?? 0) > (job.budgetMax ?? 0) * 100) && (
            <span className="block text-xs font-semibold text-amber-800">Offer above customer budget</span>
          )}
        </span>
      </span>

      <span className="mt-2.5 flex items-center gap-1.5">
        <CategoryChip job={job} short className="h-5 px-1.5 text-[11px]" />
        {job.cancel && (
          <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-red-100 px-1.5 text-[11px] font-semibold text-red-700" data-testid="card-cancel">
            Cancel asked
          </span>
        )}
        {stage === "completed" && !job.bill.asked && job.bill.paidPence === 0 && (
          // A finished job whose customer can't pay yet: nothing is on their page until there's a charge and they've been asked.
          <span
            className="inline-flex h-5 shrink-0 items-center rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800"
            data-testid="card-not-asked"
            title={
              job.bill.pricePence === null
                ? "Set what you're charging under Money, then press Ask for payment: until then their page has no way to pay"
                : "Press Ask for payment in the job: until then their page has no way to pay"
            }
          >
            {job.bill.pricePence === null ? "No charge set" : "Not asked to pay"}
          </span>
        )}
        {stage === "completed" && job.payout && ["scheduled", "stopped", "failed", "sending"].includes(job.payout.state) && (
          // The tradesman's Stripe payout (payouts.ts): when it goes, or that it needs the admin, so it can be stopped in time.
          <span
            className={cn(
              "inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-[11px] font-semibold",
              job.payout.state === "failed" ? "bg-red-100 text-red-700" : job.payout.state === "stopped" ? "bg-amber-100 text-amber-800" : "bg-violet-100 text-violet-800",
            )}
            data-testid="card-payout"
            data-state={job.payout.state}
            title={
              job.payout.state === "scheduled" && job.payout.dueAt
                ? `The tradesman is paid by Stripe on ${formatDay(job.payout.dueAt)} unless you stop it`
                : (job.payout.error ?? job.payout.reason ?? "")
            }
          >
            {job.payout.state === "scheduled" && job.payout.dueAt
              ? `Payout ${formatDay(job.payout.dueAt)}`
              : job.payout.state === "stopped"
                ? "Payout stopped"
                : job.payout.state === "failed"
                  ? "Payout failed"
                  : "Paying now"}
          </span>
        )}
        {job.bill.paidPence > 0 && (
          // What the customer has paid the business, wherever the card is: "Paid" as a column still means the tradesman has been paid.
          <span
            className="inline-flex h-5 shrink-0 items-center rounded-full bg-emerald-100 px-1.5 text-[11px] font-semibold text-emerald-800"
            data-testid="card-customer-paid"
            title={
              job.bill.duePence > 0 ? `${formatPence(job.bill.paidPence)} paid, ${formatPence(job.bill.duePence)} still to pay` : `Paid ${formatPence(job.bill.paidPence)} in full`
            }
          >
            {job.bill.duePence > 0 ? `Customer paid ${formatPence(job.bill.paidPence)}` : "Customer paid"}
          </span>
        )}
        {winner && (
          <span className="inline-flex h-5 min-w-0 items-center gap-1 rounded-full bg-zinc-100 px-1.5 text-[11px] font-medium text-zinc-700">
            <HardHat className="size-3 shrink-0 text-zinc-500" />
            <span className="truncate">{tradeLabel(winner)}</span>
          </span>
        )}
      </span>

      <span className="mt-2 flex items-baseline justify-between gap-2">
        <span className={cn("truncate text-[13px] font-semibold tabular-nums", money.tone)} data-testid="card-money">
          {money.text}
        </span>
        {margin !== null && (
          <span className={cn("shrink-0 text-[11.5px] font-medium tabular-nums", margin >= 0 ? "text-emerald-700" : "text-red-600")} title="What you charge, less what you pay">
            {margin >= 0 ? "+" : "−"}
            {formatPence(Math.abs(margin))}
          </span>
        )}
      </span>

      <span className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-zinc-400">
        <span className="flex min-w-0 items-center gap-1">
          <UserRound className="size-3 shrink-0" />
          <span className="truncate">{job.customer.name || "No name yet"}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1" title="How long it has been at this stage">
          <Clock className="size-3" />
          {timeAgo(job.statusChangedAt, now)}
        </span>
      </span>
    </>
  );
}

function BoardCard({
  job,
  stage,
  now,
  intro,
  carried,
  busy,
  onOpen,
  onCarry,
}: {
  job: AdminJob;
  stage: StageId;
  now: number;
  /** Position in the opening animation, or null once the board has settled. */
  intro: number | null;
  /** Picked up with the handle and waiting to be put down. */
  carried: boolean;
  busy: boolean;
  onOpen: () => void;
  onCarry: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: job.id, data: { job }, disabled: busy });
  const x = useMotionValue(0);
  const y = useMotionValue(0);

  // Follow the pointer while held. Let go without moving stage, and the card springs back to its slot.
  useEffect(() => {
    if (transform) {
      x.set(transform.x);
      y.set(transform.y);
      return;
    }
    const backX = animate(x, 0, SETTLE);
    const backY = animate(y, 0, SETTLE);
    return () => {
      backX.stop();
      backY.stop();
    };
  }, [transform, x, y]);

  const lifted = isDragging || carried;
  const stopDrag = { onMouseDown: (e: React.SyntheticEvent) => e.stopPropagation(), onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() };
  const delay = intro === null ? 0 : 0.05 + intro * 0.035;

  const carry = (
    <button
      type="button"
      aria-label={carried ? `Put ${job.ref} back` : `Pick up ${job.ref} to move it`}
      aria-pressed={carried}
      data-testid="card-carry"
      {...stopDrag}
      onClick={(event) => {
        event.stopPropagation();
        onCarry();
      }}
      className={cn(
        "absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-lg transition-[opacity,background-color,color] duration-150 focus-visible:opacity-100",
        carried ? "bg-brand-500 text-brand-950 opacity-100" : "text-zinc-400 opacity-0 hover:bg-zinc-100 hover:text-zinc-900 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
      )}
    >
      {carried ? <X className="size-3.5" /> : <Hand className="size-3.5" />}
    </button>
  );

  return (
    // Two layers. This outer one is where the card is: its slot in the column, plus how far it has
    // been dragged. The inner one is how it looks: lifted, tilted, hovered.
    <motion.article
      ref={setNodeRef}
      layoutId={`board:${job.id}`}
      transition={{ layout: FLY }}
      style={{ x, y, zIndex: isDragging ? 60 : carried ? 20 : undefined }}
      data-testid="board-card"
      data-job={job.id}
      data-stage={stage}
      data-lifted={lifted}
      className={cn("group relative cursor-grab touch-manipulation select-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2", isDragging && "cursor-grabbing")}
      {...attributes}
      {...listeners}
      aria-label={`${job.ref} ${job.title}, ${STAGES[stage].label}`}
      aria-roledescription="job card"
      onClick={onOpen}
      onKeyDown={(event) => {
        // Enter opens the job; Space picks the card up (that one is the drag-and-drop's own handler).
        if (event.key === "Enter" && !isDragging) {
          event.preventDefault();
          onOpen();
          return;
        }
        listeners?.onKeyDown?.(event);
      }}
    >
      <motion.div
        initial={intro === null ? false : { opacity: 0, y: 14, scale: 0.97 }}
        animate={{
          opacity: busy && !lifted ? 0.75 : 1,
          y: 0,
          scale: isDragging ? 1.045 : carried ? 1.03 : 1,
          rotate: isDragging ? 2.2 : carried ? -1.4 : 0,
          boxShadow: lifted ? "0 2px 6px rgb(24 24 27 / 0.1), 0 22px 44px -10px rgb(24 24 27 / 0.34)" : "0 1px 2px rgb(24 24 27 / 0.05), 0 1px 0 rgb(24 24 27 / 0.02)",
        }}
        whileHover={lifted ? undefined : { y: -2, boxShadow: "0 1px 2px rgb(24 24 27 / 0.06), 0 10px 22px -8px rgb(24 24 27 / 0.2)" }}
        // Pressing a card lifts it straight away, before it has moved anywhere.
        whileTap={lifted ? undefined : { scale: 1.025 }}
        transition={{ default: SETTLE, opacity: { duration: 0.22, delay }, y: { ...SETTLE, delay } }}
        className={cn("relative block rounded-2xl bg-white p-2.5 text-left ring-1 ring-inset ring-zinc-900/[0.07]", carried && "ring-2 ring-brand-500")}
      >
        <CardBody job={job} stage={stage} now={now} />
        {/* No tooltip while it's held: an open tooltip would swallow the Escape that is meant to put the card down. */}
        {carried ? carry : <Tooltip label="Pick up, then choose where it goes" side="left">{carry}</Tooltip>}
      </motion.div>
    </motion.article>
  );
}

/* ---------------------------------- a column ---------------------------------- */

function Column({
  stage,
  jobs,
  now,
  index,
  intro,
  held,
  carryId,
  moving,
  onOpen,
  onCarry,
  onPutDown,
  action,
}: {
  stage: StageId;
  jobs: AdminJob[];
  now: number;
  index: number;
  intro: boolean;
  /** The card in the air, dragged or carried, if there is one. */
  held: AdminJob | null;
  carryId: string | null;
  moving: (id: string) => boolean;
  onOpen: (id: string) => void;
  onCarry: (id: string) => void;
  /** A carried card being put down in this column. */
  onPutDown: () => void;
  action?: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  const info = STAGES[stage];
  const check = held ? checkMove(movableOf(held), stage) : null;
  const target = check !== null && check.kind !== "same" && check.kind !== "blocked";
  const refused = check?.kind === "blocked";
  const carrying = carryId !== null && held !== null;
  // What the column's jobs come to (Jordan, 11 December 2026): what the tradesman is paid where somebody is on the job,
  // otherwise what the customer is charged, so a job done by the business or with nobody down on it still counts.
  // Always shown, £0 included, on every column from Awarded on; before that there's nothing agreed to add up.
  const total = jobs.reduce((sum, job) => sum + (winnerOf(job) && !job.teamJob && !job.internal ? (costOf(job) ?? 0) : (job.customerPricePence ?? 0)), 0);
  const tallied = TALLIED.includes(stage);

  return (
    <motion.section
      ref={setNodeRef}
      data-testid="board-column"
      data-stage={stage}
      data-over={isOver}
      data-target={target}
      aria-label={`${info.label}, ${plural(jobs.length, "job")}`}
      initial={intro ? { opacity: 0, y: 18 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: intro ? index * 0.04 : 0 }}
      onClick={carrying && target ? onPutDown : undefined}
      className={cn(
        "relative flex w-[84vw] max-w-[300px] shrink-0 snap-center first:snap-start last:snap-end flex-col rounded-3xl p-1.5 ring-1 ring-inset transition-[background-color,box-shadow] duration-200 ease-out sm:w-[292px]",
        // Solid colours, not see-through ones: the header sticks, and cards must not show through it.
        "bg-[#f8f7f3] ring-zinc-900/[0.06]",
        target && !isOver && "bg-[#fcfbf9] ring-zinc-900/10",
        target && (isOver || carrying) && "cursor-pointer",
        target && isOver && "bg-white ring-2 ring-brand-400 shadow-float",
        refused && "bg-[#eceae5]",
        refused && isOver && "ring-2 ring-red-300",
      )}
    >
      <header className="sticky top-0 z-10 rounded-[18px] bg-inherit px-2.5 pb-2 pt-2">
        <div className="flex items-center gap-2">
          <StageDot stage={stage} className="size-3" />
          <h3 className="text-[14px] font-semibold tracking-tight text-zinc-900">{info.label}</h3>
          <span className="relative grid h-[22px] min-w-[22px] place-items-center overflow-hidden rounded-full px-1.5 text-[11.5px] font-semibold tabular-nums" style={{ backgroundColor: info.tint, color: info.color }} data-testid="column-count">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={jobs.length} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                {jobs.length}
              </motion.span>
            </AnimatePresence>
          </span>
          {(tallied || total > 0) && (
            <span className="ml-auto text-[12px] font-medium tabular-nums text-zinc-500" data-testid="column-total" title="What these jobs come to: what the tradesman is paid where somebody is on the job, otherwise what you charge">
              {formatPence(total)}
            </span>
          )}
          {action && <span className={cn(tallied || total > 0 ? "" : "ml-auto")}>{action}</span>}
        </div>
        <p className="mt-0.5 min-h-[18px] text-[12px] leading-snug text-zinc-500">
          {check && (isOver || (carrying && check.kind !== "same")) ? <span className={cn("font-medium", refused ? "text-red-600" : "text-brand-700")}>{dropLabel(check, stage, carrying ? "Press" : "Drop")}</span> : info.hint}
        </p>
      </header>

      <div className="flex flex-1 flex-col gap-2 px-1 pb-1">
        {jobs.map((job, i) => (
          <BoardCard key={job.id} job={job} stage={stage} now={now} intro={intro ? index * 2 + i : null} carried={carryId === job.id} busy={moving(job.id)} onOpen={() => onOpen(job.id)} onCarry={() => onCarry(job.id)} />
        ))}
        {jobs.length === 0 && (
          <p className={cn("rounded-2xl border border-dashed px-3 py-6 text-center text-[12.5px] leading-relaxed transition-colors duration-200", target && isOver ? "border-brand-400 bg-brand-50 text-brand-800" : "border-zinc-300/80 text-zinc-400")}>
            {info.empty}
          </p>
        )}
        {/* Room to drop below the last card, and somewhere to click when putting a carried card down. */}
        <div className="min-h-10 flex-1" aria-hidden="true" />
      </div>
    </motion.section>
  );
}

/** Appears at the foot of the board while a card is being dragged, when the archive column isn't showing. */
function ArchiveDrop({ held }: { held: AdminJob }) {
  const { setNodeRef, isOver } = useDroppable({ id: ARCHIVE_DROP });
  const allowed = checkMove(movableOf(held), "archived").kind === "ok";
  if (!allowed) return null;
  return (
    <motion.div
      ref={setNodeRef}
      data-testid="archive-drop"
      initial={{ opacity: 0, y: 24, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: isOver ? 1.08 : 1 }}
      exit={{ opacity: 0, y: 24, scale: 0.9 }}
      transition={SETTLE}
      className={cn(
        "pointer-events-auto flex h-12 items-center gap-2 rounded-full px-5 text-[13.5px] font-medium shadow-pop ring-1 ring-inset transition-colors duration-150",
        isOver ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-900/10",
      )}
    >
      <Archive className="size-4" />
      {isOver ? "Let go to archive" : "Drop here to archive"}
    </motion.div>
  );
}

/* ---------------------------------- the board ---------------------------------- */

/** Arrow keys carry a held card a whole column at a time, rather than a few pixels. */
const byColumn: KeyboardCoordinateGetter = (event, { currentCoordinates, context: { droppableRects, droppableContainers, collisionRect, activeNode } }) => {
  const step = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  if (step === 0) return undefined;
  // In the instant after a card is picked up, where it and the columns are hasn't been measured yet.
  // Read both straight off the page then, so an arrow pressed quickly isn't quietly ignored.
  const held = collisionRect ?? activeNode?.getBoundingClientRect();
  if (!held) return undefined;
  event.preventDefault();
  const measured: [string | number, { left: number; right: number }][] =
    droppableRects.size > 0 ? [...droppableRects.entries()] : droppableContainers.getEnabled().flatMap((column) => (column.node.current ? [[column.id, column.node.current.getBoundingClientRect()]] : []));
  const columns = measured.filter(([id]) => id !== ARCHIVE_DROP).sort((a, b) => a[1].left - b[1].left);
  const centre = held.left + held.width / 2;
  const here = columns.findIndex(([, rect]) => centre >= rect.left && centre <= rect.right);
  const next = columns[Math.max(0, Math.min(columns.length - 1, (here === -1 ? 0 : here) + step))];
  const from = columns[here === -1 ? 0 : here];
  if (!next || !from) return undefined;
  return { x: currentCoordinates.x + (next[1].left - from[1].left), y: currentCoordinates.y };
};

/** The pointer decides which column a card is over; with the keyboard there is no pointer, so the card's own box does. */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : rectIntersection(args);
};

export type BoardProps = {
  jobs: AdminJob[] | undefined;
  now: number;
  /** The stage each job is shown in, which runs a moment ahead of the server while a move is being saved. */
  stageFor: (job: AdminJob) => StageId;
  moving: (id: string) => boolean;
  /** Asks for a move. The rules, and any questions that have to be asked first, are the caller's. */
  onMove: (job: AdminJob, to: StageId) => MoveCheck;
  onOpen: (id: string) => void;
};

/**
 * The admin's board: every job as a card, in a column for the stage it has
 * reached. Moving a card to another column is what moves the job on.
 *
 * There are three ways to move one, so it works with a mouse, a finger or a
 * keyboard: drag it; press the hand on a card to pick it up and then press
 * where it goes; or focus a card, press Space, and steer with the arrow keys.
 */
export function Board({ jobs, now, stageFor, moving, onMove, onOpen }: BoardProps) {
  const isDesktop = useIsDesktop();
  const [query, setQuery] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [carryId, setCarryId] = useState<string | null>(null);
  const [intro, setIntro] = useState(true);

  // The opening animation plays once, for the cards that are there when the board appears.
  useEffect(() => {
    const timer = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(timer);
  }, []);

  const all = useMemo(() => jobs ?? [], [jobs]);
  const [tab, setTab] = useState<"All Jobs" | Pipeline>("All Jobs");
  const [source, chooseSource] = useState("");
  const [attention, showAttention] = useState(false);
  const urgent = all
    .filter((j) => !j.isDemo && j.status !== "archived")
    .flatMap((j) => {
      const why = [
        j.followup?.due && j.followup.due <= ukDay(now) && "Follow up",
        j.status === "in_progress" && (!j.start?.agreed || !j.start.time) && "Confirm visit",
        j.status === "open" && j.quotes.some((q) => q.status === "submitted" && q.validUntil && q.validUntil < ukDay(now)) && "Price expired",
        j.status === "open" && j.quotes.some((q) => q.status === "submitted" && now - q.updatedAt > 2 * 86400000) && "Awaiting reply",
        j.issueOpen && "Problem reported",
        j.cancel && "Cancellation",
        j.payout?.state === "failed" && "Transfer failed",
        j.bill.daysLate > 0 && "Payment late",
        j.bill.pricePence != null && j.bill.paidPence - (j.refunded ?? 0) > j.bill.pricePence + j.bill.lateFeePence && "Overpayment",
        j.status === "open" && now - j.createdAt > 86400000 && !j.quotes.some((q) => q.status === "submitted") && "Chase prices",
        j.invoice?.status === "due" && now - j.statusChangedAt >= 12 * 86400000 && "Supplier payment due",
        j.status === "completed" && j.invoice && !j.workSubmittedAt && "Check evidence",
        j.internal && !j.teamJob && j.awardedQuoteId && "Check internal assignment",
      ].filter(Boolean);
      return why.length ? [{ j, reason: why.join(" · ") }] : [];
    });
  const archivedCount = all.filter((job) => stageFor(job) === "archived").length;

  const columns = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out = new Map<StageId, AdminJob[]>();
    for (const job of all) {
      if (source && (job.followup?.source || job.origin.keyName || job.origin.how) !== source) continue;
      if (words.length > 0) {
        const haystack = `${job.title} ${job.ref} ${job.areaLabel} ${job.town} ${job.postcode} ${job.customer.name} ${tradeLabel(winnerOf(job))}`.toLowerCase();
        if (!words.every((word) => haystack.includes(word))) continue;
      }
      const stage = stageFor(job);
      const list = out.get(stage);
      if (list) list.push(job);
      else out.set(stage, [job]);
    }
    // Whatever moved most recently sits at the top, so a card lands where it was dropped: first in its new column.
    for (const list of out.values()) list.sort((a, b) => Number(moving(b.id)) - Number(moving(a.id)) || b.statusChangedAt - a.statusChangedAt || b.createdAt - a.createdAt);
    return out;
  }, [source, all, query, stageFor, moving]);

  const visible = [...columns.values()].flat().filter(job => job.status !== "archived" && (tab === "All Jobs" || pipelineOf(job) === tab));
  const money = boardMoney(visible);
  const stages: StageId[] = showArchive ? [...BOARD_STAGE_IDS, "archived"] : [...BOARD_STAGE_IDS];
  const held = all.find((job) => job.id === (dragId ?? carryId)) ?? null;

  // A carried card whose job has gone (deleted, or moved by somebody else) is put down.
  if (carryId && !all.some((job) => job.id === carryId) && jobs) setCarryId(null);
  useEscape(carryId !== null, () => setCarryId(null));

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A press-and-hold picks a card up on a touchscreen, so a swipe still scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: byColumn, keyboardCodes: { start: [KeyboardCode.Space], cancel: [KeyboardCode.Esc], end: [KeyboardCode.Space, KeyboardCode.Enter] } }),
  );

  const onDragEnd = (event: DragEndEvent) => {
    setDragId(null);
    const job = all.find((j) => j.id === event.active.id);
    const over = event.over?.id;
    if (!job || !over) return;
    onMove(job, over === ARCHIVE_DROP ? "archived" : (over as StageId));
  };

  const putDown = (to: StageId) => {
    if (!held) return;
    const check = onMove(held, to);
    if (check.kind !== "blocked") setCarryId(null);
  };

  const stageName = (id: unknown) => (id === ARCHIVE_DROP ? "the archive" : STAGES[id as StageId]?.label ?? "nowhere");
  const titleOf = (id: unknown) => {
    const job = all.find((j) => j.id === id);
    return job ? `${job.ref} ${job.title}` : "the job";
  };

  return (
    <div className="flex h-full flex-col" data-testid="board" data-ready={jobs !== undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2.5 pt-1 lg:px-4">
        <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">
          Board
          {jobs && <span className="ml-1.5 font-normal text-zinc-400">{visible.length}</span>}
        </h2>
        {tab === "All Jobs" && <p className="hidden text-[12.5px] text-zinc-500 xl:block">Drag a card to move a job on, or press its hand to pick it up.</p>}
        <span className="ml-auto flex items-center gap-2">
          <label className="relative block">
            <span className="sr-only">Search the board</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              data-testid="board-search"
              className="h-9 w-[150px] rounded-xl bg-white pl-9 pr-3 text-sm text-zinc-900 shadow-sm outline-none ring-1 ring-inset ring-zinc-900/[0.07] transition-[box-shadow,width] placeholder:text-zinc-500 focus:w-[200px] focus:ring-2 focus:ring-brand-500 sm:w-[190px] sm:focus:w-[240px] [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          <button
            type="button"
            aria-pressed={showArchive}
            data-testid="toggle-archive"
            onClick={() => { setTab("All Jobs"); setShowArchive(v => !v); }}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium shadow-sm ring-1 ring-inset transition-colors",
              showArchive ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-900/[0.07] hover:bg-zinc-50",
            )}
          >
            {showArchive ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
            <span className="hidden sm:inline">Archive</span>
            {archivedCount > 0 && <span className={cn("tabular-nums text-[11.5px]", showArchive ? "text-white/60" : "text-zinc-400")}>{archivedCount}</span>}
          </button>
        </span>
      </div>

      <div className="shrink-0 px-3 pb-2 lg:px-4">
        <nav aria-label="Job pipelines" className="flex flex-wrap gap-1">
          {(["All Jobs", "Incoming", "Internal", "Subcontractors"] as const).map(name =>
            <button key={name} type="button" aria-pressed={tab === name}
              className={cn("rounded-lg px-2 py-1.5 text-xs font-semibold sm:px-3", tab === name ? "bg-zinc-900 text-white" : "bg-white text-zinc-600 hover:bg-zinc-100")}
              onClick={() => { setTab(name); setShowArchive(false); setCarryId(null); }}>
              {name}
            </button>)}
        <button type="button" className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900" onClick={()=>showAttention(!attention)}>Needs attention · {urgent.length}</button>
        <button type="button" className="rounded-lg bg-white px-2 py-1 text-xs font-semibold" onClick={()=>exportBoard(visible)}>Export CSV</button>
        <select className="max-w-36 rounded-lg bg-white px-2 text-xs" aria-label="Lead source" value={source} onChange={e=>chooseSource(e.target.value)}><option value="">All sources</option>{[...new Set(all.map(j=>j.followup?.source||j.origin.keyName||j.origin.how))].map(s=><option key={s}>{s}</option>)}</select>
        </nav>
        {attention&&<div className="scroll-slim max-h-40 overflow-y-auto rounded-lg bg-white p-2 text-xs">{urgent.length===0?"Nothing outstanding":urgent.map(({j,reason})=><button className="block w-full border-b border-zinc-100 p-2 text-left" key={j.id} onClick={()=>onOpen(j.id)}>{j.ref} · {j.title} <strong>{reason} {j.followup?.owner} {j.followup?.action}</strong></button>)}</div>}
        {query.trim()&&visible.length===1&&<button className="w-full truncate rounded-lg bg-orange-100 px-3 py-2 text-left text-xs font-bold" onClick={()=>onOpen(visible[0].id)}>Open result · {visible[0].ref} · {visible[0].title} →</button>}
        <div className="scroll-slim mt-2 flex gap-5 overflow-x-auto rounded-xl bg-white px-3 py-2 text-xs text-zinc-500" aria-label="Financial summary">
          {([["Customer balance", money.outstanding], ["Received", money.received], ["Subcontractors owed", money.owed], ["Stripe scheduled", money.scheduled], ["Estimated gross profit", money.gross]] as const).map(([label, value]) =>
            <span key={label} className="shrink-0 whitespace-nowrap">{label} <strong className="tabular-nums text-zinc-900">{formatPence(value)}</strong></span>)}
          <span className="shrink-0">Real jobs only · Profit includes recorded costs only</span>
        </div>
      </div>
      {tab !== "All Jobs" ? (
        <div key={tab} className="scroll-slim flex min-h-0 flex-1 gap-3 overflow-x-auto px-3 pb-3 lg:px-4">
          {pipelines[tab].map(step => {
            const list = visible.filter(job => stepOf(job, now) === step);
            const total = list.reduce((sum, job) => sum + (step === "Awaiting subcontractor payment" ? job.invoice?.totalPence ?? 0 : step.startsWith("Awaiting") ? job.bill.duePence : job.customerPricePence ?? 0), 0);
            return (
              <section key={step} data-step={step} className="flex w-[min(82vw,19rem)] shrink-0 flex-col rounded-2xl bg-zinc-100 p-2">
                <h3 className="flex items-baseline gap-2 px-1 py-2 text-sm font-semibold">{step} <span className="text-xs text-zinc-500">{list.length}</span>
                  <span className="ml-auto text-xs font-medium tabular-nums text-zinc-500">{formatPence(total)}</span>
                </h3>
                <div className="scroll-slim min-h-0 space-y-2 overflow-y-auto p-1">
                  {list.map(job => (
                    <button type="button" key={job.id} onClick={() => onOpen(job.id)} className="block w-full rounded-xl bg-white p-3 text-left shadow-sm hover:ring-2 hover:ring-brand-400">
                      <CardBody job={job} stage={stageFor(job)} now={now} />
                      <span className="mt-2 block border-t border-zinc-100 pt-2 text-xs font-semibold text-brand-700">
                        {job.status === "completed" && job.bill.pricePence == null ? "Set customer charge" :
                          job.status === "completed" && job.bill.duePence > 0 ? (job.bill.asked ? "Review customer balance" : "Request payment") :
                          job.invoice?.status === "due" && (!job.invoice.photos.before || !job.invoice.photos.after) ? "Review work photos" :
                          job.invoice?.status === "due" ? "Review payout" : "Open job"} →
                      </span>
                    </button>
                  ))}
                  {!list.length && <p className="p-3 text-center text-xs text-zinc-500">No jobs here</p>}
                </div>
              </section>
            );
          })}
        </div>
      ) : <DndContext
        sensors={sensors}
        collisionDetection={collision}
        // The board only scrolls along with a drag when the card is right at its edge. The default
        // starts a fifth of the way in, which slides columns out from under the pointer.
        autoScroll={{ threshold: { x: 0.07, y: 0.1 }, acceleration: 8 }}
        onDragStart={(event) => {
          setCarryId(null);
          setDragId(String(event.active.id));
        }}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragId(null)}
        accessibility={{
          screenReaderInstructions: { draggable: "Press Space to pick this job up. Use the left and right arrow keys to choose a stage, then Space to drop it there, or Escape to leave it where it was. Press Enter to open the job." },
          announcements: {
            onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
            onDragOver: ({ active, over }) => (over ? `${titleOf(active.id)} is over ${stageName(over.id)}.` : undefined),
            onDragEnd: ({ active, over }) => (over ? `${titleOf(active.id)} was dropped on ${stageName(over.id)}.` : `${titleOf(active.id)} was put back.`),
            onDragCancel: ({ active }) => `${titleOf(active.id)} was put back.`,
          },
        }}
      >
        <LayoutGroup id="board">
          <motion.div
            layoutScroll
            // The side margins are on the row of columns, not on the scroller (Jordan, 11 December 2026): some browsers leave a
            // scroller's own end padding out of how far it scrolls, which left the first and last columns hanging off the screen.
            // Snapping is `proximity`, so it never pulls the view back off either end.
            className={cn("scroll-slim min-h-0 flex-1 overflow-auto overscroll-contain pb-24", !isDesktop && "snap-x snap-proximity scroll-px-3", dragId && "!snap-none")}
            data-testid="board-scroll"
          >
            <div className="flex min-h-full w-max items-stretch gap-2.5 px-3 lg:px-4">
              {stages.map((stage, index) => (
                <Column
                  key={stage}
                  stage={stage}
                  index={index}
                  intro={intro}
                  jobs={columns.get(stage) ?? []}
                  now={now}
                  held={held}
                  carryId={carryId}
                  moving={moving}
                  onOpen={(id) => {
                    if (carryId) return;
                    onOpen(id);
                  }}
                  onCarry={(id) => setCarryId((current) => (current === id ? null : id))}
                  onPutDown={() => putDown(stage)}
                />
              ))}
            </div>
          </motion.div>
        </LayoutGroup>

        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-3 pb-[env(safe-area-inset-bottom)]">
          <AnimatePresence mode="wait">
            {dragId && held && !showArchive && <ArchiveDrop key="archive" held={held} />}
            {carryId && held && !dragId && <CarryDock key="dock" job={held} current={stageFor(held)} onPick={putDown} onCancel={() => setCarryId(null)} />}
          </AnimatePresence>
        </div>
      </DndContext>}
    </div>
  );
}

/**
 * The row of bubbles that appears when a card has been picked up with its
 * hand: one for each place it could go. On a phone, where only one column
 * fits on the screen, this is the easy way to move a job.
 */
function CarryDock({ job, current, onPick, onCancel }: { job: AdminJob; current: StageId; onPick: (to: StageId) => void; onCancel: () => void }) {
  const stages: StageId[] = [...BOARD_STAGE_IDS, "archived"];
  return (
    <motion.div
      role="toolbar"
      aria-label={`Move ${job.ref} to`}
      data-testid="carry-dock"
      initial={{ opacity: 0, y: 28, scale: 0.92 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 20, scale: 0.95 }}
      transition={SETTLE}
      className="glass pointer-events-auto flex max-w-full flex-col gap-2 rounded-[26px] p-2.5"
    >
      <p className="flex items-center gap-2 px-1.5 text-[12.5px] text-zinc-600">
        <Hand className="size-3.5 shrink-0 text-brand-600" />
        <span className="min-w-0 truncate">
          Holding <span className="font-semibold text-zinc-900">{job.ref}</span>. Where does it go?
        </span>
        <button type="button" onClick={onCancel} data-testid="carry-cancel" className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[12.5px] font-medium text-zinc-600 hover:bg-zinc-900/5 hover:text-zinc-900">
          <X className="size-3.5" />
          Put it back
        </button>
      </p>
      <motion.div className="scroll-none flex gap-1.5 overflow-x-auto" initial="hidden" animate="shown" variants={{ shown: { transition: { staggerChildren: 0.035, delayChildren: 0.04 } } }}>
        {stages.map((stage) => {
          const check = checkMove(movableOf(job), stage);
          const here = stage === current;
          const blocked = check.kind === "blocked";
          const info = STAGES[stage];
          return (
            <motion.button
              key={stage}
              type="button"
              disabled={here || blocked}
              title={blocked ? check.reason : here ? "It's here now" : dropLabel(check, stage, "Press")}
              data-testid="carry-to"
              data-stage={stage}
              onClick={() => onPick(stage)}
              variants={{ hidden: { opacity: 0, y: 12, scale: 0.7 }, shown: { opacity: 1, y: 0, scale: 1 } }}
              transition={SETTLE}
              whileHover={here || blocked ? undefined : { y: -2, scale: 1.04 }}
              whileTap={here || blocked ? undefined : { scale: 0.96 }}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium ring-1 ring-inset",
                here ? "bg-zinc-900 text-white ring-zinc-900" : blocked ? "bg-zinc-100 text-zinc-400 ring-transparent" : "bg-white text-zinc-800 shadow-sm ring-zinc-900/10",
              )}
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: here ? "#fff" : blocked ? "#d4d4d8" : info.color }} aria-hidden="true" />
              {info.label}
            </motion.button>
          );
        })}
      </motion.div>
    </motion.div>
  );
}

// Export only the jobs in the current view. Keep free text inert in spreadsheet apps.
function exportBoard(jobs: AdminJob[]) {
 const rows=[["Job","Source","Owner","Next action","Review date","Reason lost","Balance GBP","Net received GBP","Supplier due GBP","Direct costs GBP","Gross profit GBP"]];
 for(const j of jobs){
   if(j.isDemo||j.status==="archived")continue;
   const m=boardMoney([j]),f=j.followup;
   rows.push([j.ref,f?.source||j.origin.keyName||j.origin.how,f?.owner??"",f?.action??"",f?.due??"",f?.lost??"",...[m.outstanding,m.received,m.owed,j.directCosts??0,m.gross].map(n=>(n/100).toFixed(2))]);
 }
 const csv=rows.map(row=>row.map((s,i)=>'"'+(i<6&&/^\s*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"').join(",")).join("\r\n");
 const link=document.createElement("a");
 link.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
 link.download="sleak-fix-jobs.csv";
 link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
