"use client";

import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ArrowUp, Clock, MapPin, MapPinOff, ScanFace, Search, SearchX, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import { IdProgress } from "@/components/job/id-progress";
import { Face, IdTick } from "@/components/job/trust";
import { CATEGORIES } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatDay, plural, timeAgo } from "@/lib/format";
import { ID_STAGE_IDS, ID_STAGES } from "@/lib/idcheck";
import { plain } from "@/lib/people";
import type { IdCheckDTO, IdStage } from "@/lib/types";
import { Button } from "../ui/button";

/** How a check is opened: to look at it, or straight on the reasons for sending it back. */
export type ReviewStart = "look" | "send_back";

export const whoOf = (check: IdCheckDTO) => check.businessName || check.name;
export const sentOf = (check: IdCheckDTO) => Number(Boolean(check.documentUrl)) + Number(Boolean(check.faceUrl));
const tradesOf = (check: IdCheckDTO) => check.trades.map((id) => CATEGORIES[id].short).join(", ");

/** The checks a search leaves: every word has to be somewhere in their name, town, trade or stage. */
export function searchChecks(checks: IdCheckDTO[] | undefined, query: string): IdCheckDTO[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const all = checks ?? [];
  if (words.length === 0) return all;
  return all.filter((check) => {
    const text = plain(`${check.name} ${check.businessName} ${check.town} ${check.phone} ${check.trades.map((id) => `${CATEGORIES[id].label} ${CATEGORIES[id].short}`).join(" ")} ${ID_STAGES[check.stage].label}`);
    return words.every((word) => text.includes(word));
  });
}

function useSearch(checks: IdCheckDTO[] | undefined, query: string): IdCheckDTO[] {
  return useMemo(() => searchChecks(checks, query), [checks, query]);
}

function SearchBox({ value, onChange, label, testId, className }: { value: string; onChange: (value: string) => void; label: string; testId: string; className?: string }) {
  return (
    <label className={cn("relative block", className)}>
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search"
        data-testid={testId}
        className="h-9 w-full rounded-xl bg-white pl-9 pr-3 text-sm text-zinc-900 shadow-sm outline-none ring-1 ring-inset ring-zinc-900/[0.07] placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  );
}

export function StagePill({ stage, className }: { stage: IdStage; className?: string }) {
  const info = ID_STAGES[stage];
  return (
    <span className={cn("inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium", className)} style={{ backgroundColor: info.tint, color: stage === "part" ? "#52525b" : info.color }} data-testid="id-stage" data-stage={stage}>
      <span className="size-1.5 rounded-full" style={{ backgroundColor: info.color }} aria-hidden="true" />
      {info.label}
    </span>
  );
}

function Empty({ searching }: { searching: boolean }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center" data-testid="id-empty">
      <span className="grid size-12 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">{searching ? <SearchX className="size-5" /> : <ShieldCheck className="size-5" />}</span>
      <p className="mt-3 text-sm font-semibold text-zinc-900">{searching ? "Nobody matches" : "No IDs to check"}</p>
      <p className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-zinc-500">
        {searching ? "Try a different search." : "When a tradesman sends a photo of their ID and a selfie from their Profile, they show up here for you to look at."}
      </p>
    </div>
  );
}

/* ------------------------------------ the map ------------------------------------ */

/**
 * The list beside the map: everybody with an ID on its way, the ones waiting
 * on the admin first. Pressing somebody finds them on the map; pressing
 * "Check" opens their two pictures.
 */
export function IdPanel({
  checks,
  query,
  onQuery,
  now,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
  onReview,
}: {
  checks: IdCheckDTO[] | undefined;
  /** What has been typed into the search. It is kept by the caller, because the map follows it too. */
  query: string;
  onQuery: (query: string) => void;
  now: number;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onReview: (id: string, start?: ReviewStart) => void;
}) {
  const shown = useSearch(checks, query);
  const ready = (checks ?? []).filter((check) => check.stage === "ready").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="id-panel" data-ready={checks !== undefined}>
      <div className="shrink-0 space-y-3 p-3 pb-2">
        <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-900">ID checks</h2>
          <span className={cn("text-[12.5px] font-medium", ready > 0 ? "text-amber-700" : "text-zinc-400")} data-testid="id-waiting">
            {ready > 0 ? `${ready} to check` : "Nothing to check"}
          </span>
        </div>
        <SearchBox value={query} onChange={onQuery} label="Search the ID checks" testId="id-search" />
      </div>
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">
        {checks === undefined ? (
          <div className="space-y-2 p-3" aria-hidden="true">
            <div className="skeleton h-16 rounded-2xl" />
            <div className="skeleton h-16 rounded-2xl" />
          </div>
        ) : shown.length === 0 ? (
          <Empty searching={query.trim() !== ""} />
        ) : (
          ID_STAGE_IDS.map((stage) => {
            const rows = shown.filter((check) => check.stage === stage);
            if (rows.length === 0) return null;
            return (
              <section key={stage} aria-label={ID_STAGES[stage].label}>
                <h3 className="flex items-center gap-2 px-4 pb-1 pt-3 text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span className="size-2 rounded-full" style={{ backgroundColor: ID_STAGES[stage].color }} aria-hidden="true" />
                  {ID_STAGES[stage].label}
                  <span className="font-medium tabular-nums">{rows.length}</span>
                </h3>
                <ul className="space-y-0.5 px-2">
                  {rows.map((check) => {
                    const selected = check.tradesmanId === selectedId;
                    return (
                      <li key={check.tradesmanId} className="relative">
                        <button
                          type="button"
                          data-testid="id-row"
                          data-tradesman={check.tradesmanId}
                          data-stage={check.stage}
                          aria-pressed={selected}
                          onClick={() => (check.lat === null ? onReview(check.tradesmanId) : onSelect(selected ? null : check.tradesmanId))}
                          onPointerEnter={(event) => event.pointerType === "mouse" && onHover(check.tradesmanId)}
                          onPointerLeave={(event) => event.pointerType === "mouse" && onHover(null)}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-2xl p-2 pr-[88px] text-left transition-colors duration-150",
                            selected ? "bg-brand-50 ring-1 ring-inset ring-brand-200" : check.tradesmanId === hoveredId ? "bg-zinc-900/[0.05]" : "hover:bg-zinc-900/[0.05]",
                          )}
                        >
                          <Face url={check.photoUrl} className="size-11" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold tracking-tight text-zinc-900">{whoOf(check)}</span>
                            <span className="flex items-center gap-1 truncate text-[12px] text-zinc-500">
                              {check.lat === null ? <MapPinOff className="size-3 shrink-0" /> : <MapPin className="size-3 shrink-0" />}
                              <span className="truncate">{[check.town || "No postcode yet", tradesOf(check)].filter(Boolean).join(" · ")}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-[11.5px] text-zinc-400">
                              {check.stage === "verified" ? `Ticked ${timeAgo(check.since, now)}` : check.stage === "sent_back" ? `Sent back ${timeAgo(check.since, now)}` : `Waiting since ${timeAgo(check.since, now)}`}
                            </span>
                          </span>
                        </button>
                        <span className="absolute right-2 top-1/2 -translate-y-1/2">
                          {check.stage === "ready" ? (
                            <Button variant="primary" size="sm" className="h-8" onClick={() => onReview(check.tradesmanId)} data-testid="id-check">
                              <ScanFace className="size-3.5" />
                              Check
                            </Button>
                          ) : check.stage === "part" ? (
                            <IdProgress count={sentOf(check)} />
                          ) : check.stage === "verified" ? (
                            <IdTick verified className="size-5" />
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

/** What hangs above somebody's pin on the ID map. */
export function IdMapCard({ check, now, onReview, onProfile }: { onProfile: () => void; check: IdCheckDTO; now: number; onReview: (id: string, start?: ReviewStart) => void }) {
  return (
    <div className="p-3.5" data-testid="id-map-card">
      <div className="flex items-center gap-3">
        <Face url={check.photoUrl} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold tracking-tight text-zinc-900">{whoOf(check)}</p>
          <p className="truncate text-[12.5px] text-zinc-500">{[check.businessName ? check.name : "", check.town].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <StagePill stage={check.stage} />
        <span className="text-[12px] text-zinc-400">{timeAgo(check.since, now)}</span>
      </div>
      {(check.stage === "ready" || check.stage === "part") && (
        <Button variant="primary" size="sm" className="mt-3 h-9 w-full" onClick={() => onReview(check.tradesmanId)} data-testid="id-map-check">
          <ScanFace className="size-3.5" />
          {check.stage === "ready" ? "Check their ID" : "See what they've sent"}
        </Button>
      )}
      {check.stage === "sent_back" && <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-zinc-600">{check.reason}</p>}
      <Button variant="secondary" size="sm" className="mt-2 h-9 w-full" onClick={onProfile} data-testid="id-map-profile">
        Profile and checks
      </Button>
    </div>
  );
}

/* ----------------------------------- the board ----------------------------------- */

/** Where a card may be dropped, and what dropping it there starts. Nothing is decided by the drop itself. */
function dropOf(check: IdCheckDTO, to: IdStage): { ok: true; start: ReviewStart; words: string } | { ok: false; words: string } {
  if (to === check.stage) return { ok: false, words: "It's already here" };
  if (to === "verified") return check.stage === "ready" ? { ok: true, start: "look", words: "Drop to look at it and give the tick" } : { ok: false, words: check.stage === "part" ? "Both pictures have to be in first" : "They need to send it again first" };
  if (to === "sent_back") return check.stage === "ready" || check.stage === "part" ? { ok: true, start: "send_back", words: "Drop to say why it's going back" } : { ok: false, words: "There's nothing to send back" };
  return { ok: false, words: to === "ready" ? "Only they can send the pictures" : "Only they can do that" };
}

function CardBody({ check, now }: { check: IdCheckDTO; now: number }) {
  return (
    <>
      <span className="flex items-center gap-2.5">
        <Face url={check.photoUrl} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold tracking-tight text-zinc-900">{whoOf(check)}</span>
          <span className="block truncate text-[12px] text-zinc-500">{[check.businessName ? check.name : "", check.town].filter(Boolean).join(" · ") || "No town yet"}</span>
        </span>
        {check.stage === "verified" && <IdTick verified className="size-5" />}
      </span>
      {check.trades.length > 0 && <span className="mt-2 block truncate text-[11.5px] text-zinc-500">{tradesOf(check)}</span>}
      {check.stage === "sent_back" && <span className="mt-2 line-clamp-2 text-[12px] leading-snug text-zinc-600">{check.reason}</span>}
      <span className="mt-2 flex items-center justify-between gap-2 text-[11.5px] text-zinc-400">
        {check.stage === "ready" || check.stage === "part" ? <IdProgress count={sentOf(check)} /> : <span />}
        <span className="flex shrink-0 items-center gap-1" title={check.stage === "verified" ? "When the tick was given" : "How long it has been at this stage"}>
          <Clock className="size-3" />
          {timeAgo(check.since, now)}
        </span>
      </span>
    </>
  );
}

function BoardCard({ check, now, onOpen }: { check: IdCheckDTO; now: number; onOpen: () => void }) {
  const movable = check.stage === "ready" || check.stage === "part";
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: check.tradesmanId, disabled: !movable });
  return (
    <motion.button
      ref={setNodeRef}
      type="button"
      layout="position"
      data-testid="id-card"
      data-tradesman={check.tradesmanId}
      data-stage={check.stage}
      {...attributes}
      {...listeners}
      onClick={onOpen}
      aria-label={`${whoOf(check)}, ${ID_STAGES[check.stage].label}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: isDragging ? 0.35 : 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.7 }}
      className={cn("block w-full touch-manipulation select-none rounded-2xl bg-white p-2.5 text-left shadow-[0_1px_2px_rgb(24_24_27/0.05)] outline-none ring-1 ring-inset ring-zinc-900/[0.07] focus-visible:ring-2 focus-visible:ring-brand-500", movable ? "cursor-grab" : "cursor-pointer")}
    >
      <CardBody check={check} now={now} />
    </motion.button>
  );
}

function Column({ stage, checks, now, held, index, onOpen }: { stage: IdStage; checks: IdCheckDTO[]; now: number; held: IdCheckDTO | null; index: number; onOpen: (id: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  const info = ID_STAGES[stage];
  const drop = held ? dropOf(held, stage) : null;
  const target = Boolean(drop?.ok);
  const refused = drop !== null && !drop.ok && held?.stage !== stage;
  return (
    <motion.section
      ref={setNodeRef}
      data-testid="id-column"
      data-stage={stage}
      data-over={isOver}
      aria-label={`${info.label}, ${plural(checks.length, "person", "people")}`}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: index * 0.04 }}
      className={cn(
        "flex w-[84vw] max-w-[300px] shrink-0 snap-center flex-col rounded-3xl bg-[#f8f7f3] p-1.5 ring-1 ring-inset ring-zinc-900/[0.06] transition-[background-color,box-shadow] duration-200 sm:w-[292px]",
        target && !isOver && "bg-[#fcfbf9] ring-zinc-900/10",
        target && isOver && "bg-white shadow-float ring-2 ring-brand-400",
        refused && isOver && "ring-2 ring-red-300",
      )}
    >
      <header className="sticky top-0 z-10 rounded-[18px] bg-inherit px-2.5 pb-2 pt-2">
        <div className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: info.color }} aria-hidden="true" />
          <h3 className="text-[14px] font-semibold tracking-tight text-zinc-900">{info.label}</h3>
          <span className="grid h-[22px] min-w-[22px] place-items-center rounded-full px-1.5 text-[11.5px] font-semibold tabular-nums" style={{ backgroundColor: info.tint, color: stage === "part" ? "#52525b" : info.color }} data-testid="id-column-count">
            {checks.length}
          </span>
        </div>
        <p className="mt-0.5 min-h-[18px] text-[12px] leading-snug text-zinc-500">{drop && isOver && held?.stage !== stage ? <span className={cn("font-medium", drop.ok ? "text-brand-700" : "text-red-600")}>{drop.words}</span> : info.hint}</p>
      </header>
      <div className="flex flex-1 flex-col gap-2 px-1 pb-1">
        {checks.map((check) => (
          <BoardCard key={check.tradesmanId} check={check} now={now} onOpen={() => onOpen(check.tradesmanId)} />
        ))}
        {checks.length === 0 && <p className={cn("rounded-2xl border border-dashed px-3 py-6 text-center text-[12.5px] leading-relaxed transition-colors", target && isOver ? "border-brand-400 bg-brand-50 text-brand-800" : "border-zinc-300/80 text-zinc-400")}>{info.empty}</p>}
        <div className="min-h-10 flex-1" aria-hidden="true" />
      </div>
    </motion.section>
  );
}

/**
 * The same people as a board, a column for each stage. Pressing a card opens
 * its two pictures. A card can also be dragged to Verified or Sent back, which
 * opens the same window: the tick is only ever given from there, with the
 * pictures in front of whoever is giving it.
 */
export function IdBoard({ checks, now, onReview }: { checks: IdCheckDTO[] | undefined; now: number; onReview: (id: string, start?: ReviewStart) => void }) {
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const shown = useSearch(checks, query);
  const held = dragId ? ((checks ?? []).find((check) => check.tradesmanId === dragId) ?? null) : null;
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }));

  const onDragEnd = (event: DragEndEvent) => {
    setDragId(null);
    const check = (checks ?? []).find((c) => c.tradesmanId === event.active.id);
    const to = event.over?.id as IdStage | undefined;
    if (!check || !to) return;
    const drop = dropOf(check, to);
    if (drop.ok) onReview(check.tradesmanId, drop.start);
  };

  return (
    <div className="flex h-full flex-col" data-testid="id-board" data-ready={checks !== undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2.5 pt-1 lg:px-4">
        <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">
          ID checks
          {checks && <span className="ml-1.5 font-normal text-zinc-400">{checks.filter((c) => c.stage !== "verified").length}</span>}
        </h2>
        <p className="hidden text-[12.5px] text-zinc-500 xl:block">Press a card to look at what they sent. The pictures are deleted as soon as you decide.</p>
        <SearchBox value={query} onChange={setQuery} label="Search the board" testId="id-board-search" className="ml-auto w-[160px] sm:w-[200px]" />
      </div>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(event) => setDragId(String(event.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
        <div className={cn("scroll-slim min-h-0 flex-1 snap-x snap-mandatory scroll-px-3 overflow-auto overscroll-contain px-3 pb-24 lg:snap-none lg:px-4", dragId && "!snap-none")}>
          <div className="flex min-h-full w-max items-stretch gap-2.5">
            {ID_STAGE_IDS.map((stage, index) => (
              <Column key={stage} stage={stage} index={index} checks={shown.filter((check) => check.stage === stage)} now={now} held={held} onOpen={onReview} />
            ))}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {held && (
            <div className="w-[280px] rotate-2 cursor-grabbing rounded-2xl bg-white p-2.5 shadow-pop ring-1 ring-inset ring-zinc-900/10">
              <CardBody check={held} now={now} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

/* ----------------------------------- the sheet ----------------------------------- */

type SortKey = "who" | "town" | "stage" | "sent" | "since";
const text = (a: string, b: string) => a.localeCompare(b, "en-GB", { sensitivity: "base" });

const COLUMNS: { key: SortKey; label: string; width: string; right?: boolean }[] = [
  { key: "who", label: "Tradesman", width: "minmax(240px, 2fr)" },
  { key: "town", label: "Town", width: "minmax(130px, 1fr)" },
  { key: "stage", label: "Stage", width: "150px" },
  { key: "sent", label: "Pictures", width: "120px" },
  { key: "since", label: "Since", width: "130px" },
];
const GRID = `${COLUMNS.map((c) => c.width).join(" ")} 132px`;

function Cell({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="cell" className={cn("flex min-w-0 items-center px-3 py-2", className)}>
      {children}
    </div>
  );
}

/** The same people as rows that can be sorted and filtered by stage. */
export function IdSheet({ checks, now, onReview }: { checks: IdCheckDTO[] | undefined; now: number; onReview: (id: string, start?: ReviewStart) => void }) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<IdStage | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; direction: 1 | -1 }>({ key: "stage", direction: 1 });
  const found = useSearch(checks, query);

  const shown = useMemo(() => {
    const order = (stage: IdStage) => (stage === "ready" ? 0 : ID_STAGE_IDS.indexOf(stage) + 1);
    const compare = (a: IdCheckDTO, b: IdCheckDTO): number => {
      switch (sort.key) {
        case "who":
          return text(whoOf(a), whoOf(b)) * sort.direction;
        case "town":
          return text(a.town, b.town) * sort.direction;
        case "stage":
          return (order(a.stage) - order(b.stage)) * sort.direction;
        case "sent":
          return (sentOf(a) - sentOf(b)) * sort.direction;
        case "since":
          return (a.since - b.since) * sort.direction;
      }
    };
    return found.filter((check) => only === "all" || check.stage === only).sort((a, b) => compare(a, b) || a.since - b.since);
  }, [found, only, sort]);

  const counts = useMemo(() => {
    const map = new Map<IdStage, number>();
    for (const check of checks ?? []) map.set(check.stage, (map.get(check.stage) ?? 0) + 1);
    return map;
  }, [checks]);

  const sortBy = (key: SortKey) => setSort((current) => (current.key === key ? { key, direction: current.direction === 1 ? -1 : 1 } : { key, direction: 1 }));

  return (
    <div className="flex h-full flex-col" data-testid="id-sheet" data-ready={checks !== undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2.5 pt-1 lg:px-4">
        <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">
          ID checks
          {checks && <span className="ml-1.5 font-normal text-zinc-400">{shown.length}</span>}
        </h2>
        <SearchBox value={query} onChange={setQuery} label="Search the list" testId="id-sheet-search" className="ml-auto w-[160px] sm:w-[200px]" />
      </div>

      <div className="scroll-none flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2.5 lg:px-4" role="toolbar" aria-label="Filter by stage">
        {(["all", ...ID_STAGE_IDS] as const).map((id) => {
          const selected = only === id;
          const count = id === "all" ? (checks?.length ?? 0) : (counts.get(id) ?? 0);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              data-testid={`id-filter-${id}`}
              onClick={() => setOnly(selected && id !== "all" ? "all" : id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium shadow-sm ring-1 ring-inset transition-colors",
                selected ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-900/[0.07] hover:bg-zinc-50",
              )}
            >
              {id !== "all" && <span className="size-2 rounded-full" style={{ backgroundColor: selected ? "#fff" : ID_STAGES[id].color }} aria-hidden="true" />}
              {id === "all" ? "All" : ID_STAGES[id].label}
              <span className={cn("tabular-nums text-[11px]", selected ? "text-white/60" : "text-zinc-400")}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 px-3 pb-3 lg:px-4 lg:pb-4">
        <div className="scroll-slim h-full overflow-auto overscroll-contain rounded-3xl bg-white shadow-float ring-1 ring-zinc-900/[0.06]">
          <div role="table" aria-label="ID checks" aria-rowcount={shown.length} className="min-w-[900px] text-[13px]">
            <div role="row" className="sticky top-0 z-20 grid border-b border-zinc-100 bg-white/95 backdrop-blur" style={{ gridTemplateColumns: GRID }}>
              {COLUMNS.map((column) => {
                const active = sort.key === column.key;
                return (
                  <div key={column.key} role="columnheader" aria-sort={active ? (sort.direction === 1 ? "ascending" : "descending") : "none"} className="flex min-w-0 items-center">
                    <button type="button" data-testid={`id-sort-${column.key}`} onClick={() => sortBy(column.key)} className={cn("flex h-10 min-w-0 items-center gap-1 px-3 text-[11.5px] font-semibold uppercase tracking-wider transition-colors hover:text-zinc-900", active ? "text-zinc-900" : "text-zinc-500")}>
                      <span className="truncate">{column.label}</span>
                      <motion.span animate={{ rotate: active && sort.direction === -1 ? 180 : 0, opacity: active ? 1 : 0 }} transition={{ duration: 0.2 }} className="shrink-0">
                        <ArrowUp className="size-3" />
                      </motion.span>
                    </button>
                  </div>
                );
              })}
              <div role="columnheader" className="sr-only">
                What to do
              </div>
            </div>

            {checks === undefined ? (
              <div className="space-y-px p-3" aria-hidden="true">
                {Array.from({ length: 4 }, (_, i) => (
                  <div key={i} className="skeleton h-12 rounded-xl" />
                ))}
              </div>
            ) : shown.length === 0 ? (
              <Empty searching={query.trim() !== "" || only !== "all"} />
            ) : (
              <AnimatePresence initial={false} mode="popLayout">
                {shown.map((check) => (
                  <motion.div
                    key={check.tradesmanId}
                    role="row"
                    layout="position"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ layout: { type: "spring", stiffness: 420, damping: 38 }, opacity: { duration: 0.18 } }}
                    tabIndex={0}
                    data-testid="id-sheet-row"
                    data-tradesman={check.tradesmanId}
                    data-stage={check.stage}
                    onClick={() => onReview(check.tradesmanId)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.target === event.currentTarget) onReview(check.tradesmanId);
                    }}
                    className="grid cursor-pointer border-b border-zinc-100 outline-none transition-colors last:border-b-0 hover:bg-zinc-50 focus-visible:bg-brand-50"
                    style={{ gridTemplateColumns: GRID }}
                  >
                    <Cell className="gap-2.5">
                      <Face url={check.photoUrl} className="size-9" />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-zinc-900">{whoOf(check)}</span>
                        <span className="block truncate text-[11.5px] text-zinc-500">{[check.businessName ? check.name : "", tradesOf(check)].filter(Boolean).join(" · ")}</span>
                      </span>
                    </Cell>
                    <Cell>
                      <span className={cn("truncate", check.town ? "text-zinc-800" : "text-zinc-400")}>{check.town || "Not known"}</span>
                    </Cell>
                    <Cell>
                      <StagePill stage={check.stage} />
                    </Cell>
                    <Cell>{check.stage === "ready" || check.stage === "part" ? <IdProgress count={sentOf(check)} /> : <span className="text-zinc-300">–</span>}</Cell>
                    <Cell>
                      <span className="text-zinc-500" title={formatDay(check.since)}>
                        {timeAgo(check.since, now)}
                      </span>
                    </Cell>
                    <Cell className="justify-end">
                      {check.stage === "ready" ? (
                        <Button
                          variant="primary"
                          size="sm"
                          className="h-8"
                          data-testid="id-sheet-check"
                          onClick={(event) => {
                            event.stopPropagation();
                            onReview(check.tradesmanId);
                          }}
                        >
                          <ScanFace className="size-3.5" />
                          Check
                        </Button>
                      ) : (
                        <span className="text-[12.5px] font-medium text-zinc-500">Open</span>
                      )}
                    </Cell>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
