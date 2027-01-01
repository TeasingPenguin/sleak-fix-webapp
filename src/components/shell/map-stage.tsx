"use client";

import { ChevronUp, ListChecks, PanelLeftClose, PanelLeftOpen, Search, SearchX, X } from "lucide-react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { showsOnMap } from "@/components/job/describe";
import { JobDetail } from "@/components/job/job-detail";
import { PeekCard } from "@/components/map/cards";
import { JobMap, type JobMapHandle, type MapInsets } from "@/components/map/job-map";
import { MapControls } from "@/components/map/map-controls";
import type { CategoryId } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { useCanHover, useEscape, useHydrated, useIsDesktop } from "@/lib/client/hooks";
import { plural } from "@/lib/format";
import type { JobDTO } from "@/lib/types";
import { Segmented } from "../ui/segmented";
import { Tooltip } from "../ui/tooltip";
import { useMediaFilter, useTradeFilter } from "@/lib/client/use-trade-filter";
import { matchesMedia, MEDIA_FILTERS } from "@/lib/media-filter";
import { MediaPicker } from "./media-picker";
import { ALL_TRADES, isAll } from "@/lib/trade-filter";
import { EmptyList, JobRow, ListSkeleton } from "./job-list";
import { TradePicker } from "./trade-picker";

export type StageTab = {
  id: string;
  label: string;
  filter: (job: JobDTO) => boolean;
  /** The trades ticked over the map don't apply: these are the viewer's own jobs, and none may be hidden. */
  everyTrade?: boolean;
  empty: { title: string; body: string; action?: ReactNode };
};

export type StageHandle = {
  /** Highlights a job on the map and opens its bubble. */
  select: (id: string | null) => void;
  /** Opens a job's full details. */
  open: (id: string) => void;
  close: () => void;
  /** Pulls the list up, or lets it down, on a phone. */
  sheet: (open: boolean) => void;
  map: JobMapHandle | null;
};

export type MapStageProps = {
  jobs: JobDTO[] | undefined;
  /** A job to open as soon as the page loads: the one a link was sent about. */
  initialOpenId?: string | null;
  now: number;
  /** Something went wrong loading jobs and there is nothing to show. */
  failed?: boolean;
  /** Changes when the viewer changes, so the camera re-frames. */
  frameKey: string;
  topBar: ReactNode;
  /** A strip under the top bar, e.g. "You're previewing Dan's view". */
  banner?: ReactNode;
  tabs: StageTab[];
  listTitle: string;
  /** Shown at the foot of the list panel. */
  listFooter?: ReactNode;
  /** Lets several jobs be chosen from the list, and shows this for the ones that are. */
  bulk?: (chosen: JobDTO[], onDone: (left: string[]) => void) => ReactNode;
  /** Replaces the job list altogether (the customer's tracking panel, or the admin looking for somebody). */
  panel?: (context: { job: JobDTO | undefined; open: (id: string) => void }) => ReactNode;
  /** Something else to draw on the map itself: people, when they are what is being looked at. It is told how much of the map is covered. */
  mapLayer?: (context: { insets: MapInsets }) => ReactNode;
  /** Whatever that layer shows, so "show everything" frames it too. */
  framePoints?: { lng: number; lat: number }[];
  /** The trade filters over the map. Off when it isn't jobs being shown. */
  chips?: boolean;
  /** A button beside the one that opens a job, on its card on the map. */
  jobAction?: (job: JobDTO) => ReactNode;
  /** Role-specific content for the job window. */
  detail: (job: JobDTO, close: () => void) => { /** The first thing in the window, above the title. */ top?: ReactNode; body: ReactNode; footer?: ReactNode };
  /** Who to remember the ticked trades for, on this device. Never anything secret, such as a customer's link. */
  rememberAs?: string;
  /** A tradesman's own trades, which are what is ticked to begin with. */
  myTrades?: CategoryId[];
  showLocate?: boolean;
  /** Extra text a job can be found by in search (the admin searches customers too). */
  searchText?: (job: JobDTO) => string;
  onPick?: ((point: { lng: number; lat: number }) => void) | null;
  draftPin?: { lng: number; lat: number } | null;
  /** Floats over the map, bottom centre: used for "click the map to place the job". */
  mapNotice?: ReactNode;
  /** Takes the place of the trades box: says whose jobs these are, when it is one person's. */
  listNote?: ReactNode;
  /**
   * Something to show instead of the map (the admin's board or sheet). It
   * covers everything under the top bar. The map stays loaded underneath, so
   * switching back is instant and it is exactly as it was left.
   */
  cover?: { key: string; node: ReactNode } | null;
  ref?: Ref<StageHandle>;
};

const TOP = 80;
const PANEL_WIDTH = 384;
const SHEET_PEEK = 76;

/**
 * The screen every role shares: a full-bleed map with a floating top bar,
 * trade filters, a list of jobs (a side panel on desktop, a pull-up sheet on
 * phones) and the job window. Each role supplies its own top bar, tabs and
 * job-window content.
 */
export function MapStage({
  jobs,
  now,
  failed = false,
  frameKey,
  topBar,
  banner,
  tabs,
  listTitle,
  listFooter,
  bulk,
  panel,
  mapLayer,
  framePoints,
  chips = true,
  jobAction,
  detail,
  myTrades,
  rememberAs = "other",
  showLocate = false,
  searchText,
  onPick,
  draftPin,
  mapNotice,
  listNote,
  cover,
  ref,
  initialOpenId = null,
}: MapStageProps) {
  const isDesktop = useIsDesktop();
  const canHover = useCanHover();
  // Screen size isn't known until the page is running in the browser. Until then, hold back the
  // parts that differ between phone and desktop, so a laptop never flashes the phone layout.
  const hydrated = useHydrated();
  const mapRef = useRef<JobMapHandle>(null);

  const [tabId, setTabId] = useState(tabs[0].id);
  // The jobs ticked while choosing several. Null when not.
  const [ticks, setTicks] = useState<string[] | null>(null);
  const trades = useTradeFilter(rememberAs, myTrades);
  const media = useMediaFilter(rememberAs);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);

  // A different viewer means a different set of jobs: start their view clean.
  const [seenFrame, setSeenFrame] = useState(frameKey);
  if (seenFrame !== frameKey) {
    setSeenFrame(frameKey);
    setTabId(tabs[0].id);
    setQuery("");
    setSelectedId(null);
    setHoveredId(null);
    setOpenId(null);
  }

  const tab = tabs.find((t) => t.id === tabId) ?? tabs[0];
  const all = useMemo(() => jobs ?? [], [jobs]);
  const inTab = useMemo(() => {
    const list = all.filter(tab.filter);
    if (tab.id === "work") {
      const slot = (j: JobDTO) => (j.role === "tradesman" && j.status === "in_progress" && j.start?.agreed ? j.start.on + " " + j.start.time : "z");
      list.sort((a, b) => slot(a).localeCompare(slot(b)));
    }
    return list;
  }, [all, tab]);

  // With the trades box out of sight, nothing may be hidden by them.
  const tradesOn = chips && !tab.everyTrade ? trades.filter : ALL_TRADES;
  // The photos switch sits beside it, and goes with it.
  const mediaOn = chips && !tab.everyTrade ? media.filter : "all";
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inTab.filter((job) => {
      if (!tradesOn.includes(job.category)) return false;
      if (!matchesMedia(job, mediaOn)) return false;
      if (!q) return true;
      const haystack = `${job.title} ${job.ref} ${job.areaLabel} ${job.town} ${job.outcode} ${job.description} ${searchText?.(job) ?? ""}`.toLowerCase();
      return q.split(/\s+/).every((word) => haystack.includes(word));
    });
  }, [inTab, tradesOn, mediaOn, query, searchText]);

  // Only ever what can be seen in the list: one hidden by a search, a tab or the trades box is never acted on.
  const choosing = bulk && ticks !== null;
  const chosen = choosing ? visible.filter((job) => ticks.includes(job.id)) : [];

  const onMap = useMemo(() => visible.filter(showsOnMap), [visible]);

  // Drop a selection whose job has gone (filtered out, deleted, or no longer theirs to see).
  const selected = selectedId ? (onMap.find((j) => j.id === selectedId) ?? null) : null;
  if (selectedId && !selected && jobs) setSelectedId(null);
  const openJob = openId ? (all.find((j) => j.id === openId) ?? null) : null;
  if (openId && !openJob && jobs) setOpenId(null);

  const picking = Boolean(onPick);
  const covered = Boolean(cover);
  useEscape(Boolean(selectedId) && !openId && !covered, () => setSelectedId(null));

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id) setSheetOpen(false);
  };

  useImperativeHandle(ref, () => ({
    select: (id) => {
      setTabId((current) => {
        if (!id) return current;
        const job = all.find((j) => j.id === id);
        return job && !(tabs.find((t) => t.id === current) ?? tabs[0]).filter(job) ? (tabs.find((t) => t.filter(job))?.id ?? current) : current;
      });
      const target = all.find((j) => j.id === id);
      if (target) trades.peek(target.category);
      // Taken to a job the photos switch hides: show them all, or it would be nowhere to be seen.
      if (target && !matchesMedia(target, media.filter)) media.choose("all");
      setQuery("");
      select(id);
    },
    open: (id) => setOpenId(id),
    close: () => setOpenId(null),
    sheet: (open) => setSheetOpen(open),
    get map() {
      return mapRef.current;
    },
  }));

  const showPanel = isDesktop && panelOpen && !picking;
  const insets: MapInsets = isDesktop
    ? { top: TOP + (banner ? 44 : 0) + 60, left: showPanel ? PANEL_WIDTH + 24 : 16, right: 64, bottom: 36 }
    : { top: 64 + (banner ? 40 : 0) + 56, left: 8, right: 8, bottom: selected ? (jobAction ? 264 : 208) : SHEET_PEEK + 16 };

  const opened = openJob ? detail(openJob, () => setOpenId(null)) : null;
  const loading = jobs === undefined && !failed;

  const list = (
    <>
      {loading ? (
        <ListSkeleton />
      ) : visible.length === 0 ? (
        query || ((!isAll(tradesOn) || mediaOn !== "all") && inTab.length > 0) ? (
          <EmptyList
            icon={<SearchX className="size-5" />}
            title={query ? "Nothing matches" : !isAll(tradesOn) ? "No jobs for the trades ticked" : MEDIA_FILTERS[mediaOn].empty}
            body={query ? "Try a different search or clear the filters." : !isAll(tradesOn) ? "Press Select trades over the map to tick more, or show them all." : "Press All over the map to see every job."}
            action={
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  if (!isAll(tradesOn)) trades.choose(ALL_TRADES);
                  if (mediaOn !== "all") media.choose("all");
                }}
                className="rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white hover:bg-zinc-800"
              >
                {query ? "Clear filters" : !isAll(tradesOn) ? "Show all trades" : "Show all jobs"}
              </button>
            }
          />
        ) : (
          <EmptyList icon={<Search className="size-5" />} title={tab.empty.title} body={tab.empty.body} action={tab.empty.action} />
        )
      ) : (
        <ul className="space-y-0.5 p-2" data-testid="job-list">
          <AnimatePresence initial={false} mode="popLayout">
            {visible.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                now={now}
                selected={job.id === selectedId}
                hovered={job.id === hoveredId}
                ticked={choosing ? ticks.includes(job.id) : undefined}
                onHover={(hovering) => setHoveredId(hovering ? job.id : null)}
                onSelect={() => {
                  if (choosing) {
                    setTicks(ticks.includes(job.id) ? ticks.filter((id) => id !== job.id) : [...ticks, job.id]);
                    return;
                  }
                  // Jobs without a pin (a tradesman's closed ones) go straight to their details.
                  if (showsOnMap(job)) select(job.id);
                  else setOpenId(job.id);
                }}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </>
  );

  const listHeader = (
    <div className="shrink-0 space-y-3 p-3 pb-2">
      {tabs.length > 1 && (
        <Segmented
          label={listTitle}
          value={tab.id}
          onChange={setTabId}
          className="flex w-full"
          options={tabs.map((t) => ({ value: t.id, label: t.label, count: jobs ? all.filter(t.filter).length : undefined }))}
        />
      )}
      <label className="relative block">
        <span className="sr-only">Search jobs</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search jobs, areas, postcodes"
          className="h-10 w-full rounded-xl bg-zinc-900/[0.05] pl-9 pr-9 text-sm text-zinc-900 outline-none transition-shadow placeholder:text-zinc-500 focus:bg-white focus:ring-2 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-zinc-500 hover:bg-zinc-900/10">
            <X className="size-3.5" />
          </button>
        )}
      </label>
      {bulk && (choosing || visible.length > 0) && (
        <div className="flex h-9 items-center gap-1 text-[13px] font-medium">
          {choosing ? (
            <>
              <span className="px-1 tabular-nums text-zinc-900" data-testid="bulk-count">
                {chosen.length} selected
              </span>
              <button
                type="button"
                onClick={() => setTicks(chosen.length === visible.length ? [] : visible.map((job) => job.id))}
                className="ml-auto h-9 rounded-lg px-2.5 text-zinc-700 hover:bg-zinc-900/5"
                data-testid="bulk-all"
              >
                {chosen.length === visible.length ? "Select none" : `Select all ${visible.length}`}
              </button>
              <button type="button" onClick={() => setTicks(null)} className="h-9 rounded-lg bg-zinc-900 px-3 text-white hover:bg-zinc-800" data-testid="bulk-stop">
                Done
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setTicks([])} className="ml-auto flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-zinc-700 hover:bg-zinc-900/5" data-testid="bulk-start">
              <ListChecks className="size-4" />
              Select jobs
            </button>
          )}
        </div>
      )}
    </div>
  );
  const footer = choosing ? chosen.length > 0 && bulk(chosen, setTicks) : listFooter;

  const customPanel = panel?.({ job: all[0], open: setOpenId });

  return (
    <div
      className="relative h-dvh w-full overflow-hidden bg-map"
      data-testid="stage"
      data-role={all[0]?.role}
      data-view={cover?.key ?? "map"}
      style={{ "--map-inset-bottom": isDesktop ? "0px" : `calc(${insets.bottom - 12}px + env(safe-area-inset-bottom))` } as React.CSSProperties}
    >
      {/* The map and everything that floats on it. Its own layer, so a cover can sit cleanly on top of all of it. */}
      <div className="absolute inset-0 z-0" inert={covered} aria-hidden={covered || undefined}>
        <JobMap
          ref={mapRef}
          jobs={onMap}
          now={now}
          selectedId={selected ? selected.id : null}
          hoveredId={hoveredId}
          onSelect={select}
          onHover={setHoveredId}
          onOpen={setOpenId}
          jobAction={jobAction}
          insets={insets}
          anchoredPopup={isDesktop}
          canHover={canHover}
          frameKey={frameKey}
          onPick={onPick}
          draftPin={draftPin}
          alsoFrame={framePoints}
        >
          {mapLayer?.({ insets })}
        </JobMap>

        {/* Trade filters */}
        {hydrated && !picking && (listNote || (chips && !tab.everyTrade)) && (
          <div
            className="pointer-events-none absolute right-2 z-10 transition-[left] duration-300 ease-out lg:right-3"
            style={{ top: (isDesktop ? TOP : 68) + (banner ? (isDesktop ? 44 : 40) : 0), left: isDesktop ? (showPanel ? PANEL_WIDTH + 24 : 68) : 8 }}
          >
            {listNote ?? (
              <div className="flex flex-wrap items-center gap-2">
                <TradePicker jobs={inTab} value={trades.filter} onChange={trades.choose} myTrades={myTrades} className="pointer-events-auto" />
                <MediaPicker value={media.filter} onChange={media.choose} className="pointer-events-auto" />
              </div>
            )}
          </div>
        )}

        {/* Desktop: side panel */}
        {hydrated && isDesktop && (
          <>
            <AnimatePresence>
              {showPanel && (
                <motion.aside
                  key="panel"
                  aria-label={listTitle}
                  className="glass absolute bottom-3 left-3 z-20 flex flex-col overflow-hidden rounded-3xl"
                  style={{ top: TOP + (banner ? 44 : 0), width: PANEL_WIDTH }}
                  initial={{ x: -PANEL_WIDTH - 24, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: -PANEL_WIDTH - 24, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 380, damping: 36 }}
                >
                  {customPanel ?? (
                    <>
                      <div className="flex shrink-0 items-center justify-between px-4 pt-3.5">
                        <h2 className="text-[15px] font-semibold tracking-tight text-zinc-900">
                          {listTitle}
                          {jobs && <span className="ml-1.5 font-normal text-zinc-400">{visible.length}</span>}
                        </h2>
                        <Tooltip label="Hide list" side="right">
                          <button type="button" aria-label="Hide list" onClick={() => setPanelOpen(false)} className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-900/5 hover:text-zinc-900">
                            <PanelLeftClose className="size-[18px]" />
                          </button>
                        </Tooltip>
                      </div>
                      {listHeader}
                      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain">{list}</div>
                      {footer && <div className="shrink-0 border-t border-zinc-900/5 p-3">{footer}</div>}
                    </>
                  )}
                </motion.aside>
              )}
            </AnimatePresence>
            {!showPanel && !picking && (
              <motion.div className="absolute left-3 z-20" style={{ top: TOP + (banner ? 44 : 0) }} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}>
                <Tooltip label="Show list" side="right">
                  <button type="button" aria-label="Show list" onClick={() => setPanelOpen(true)} className="glass grid size-11 place-items-center rounded-2xl text-zinc-700 hover:!bg-white">
                    <PanelLeftOpen className="size-[18px]" />
                  </button>
                </Tooltip>
              </motion.div>
            )}
          </>
        )}

        {/* Map controls */}
        {hydrated && (
          <MapControls
            map={mapRef}
            showLocate={showLocate}
            className="absolute right-2 z-10 transition-[bottom] duration-300 lg:right-3"
            style={{ bottom: isDesktop ? 40 : insets.bottom + 30 }}
          />
        )}

        {mapNotice && <div className="pointer-events-none absolute inset-x-0 bottom-8 z-30 flex justify-center px-3">{mapNotice}</div>}

        {/* Phones: the job's card docks at the bottom, otherwise the list pulls up from there. */}
        {hydrated && !isDesktop && !picking && (
          <>
            <AnimatePresence>
              {selected && (
                <div key={selected.id} className="absolute inset-x-2 bottom-2 z-30 pb-[env(safe-area-inset-bottom)]">
                  <PeekCard job={selected} now={now} onOpen={() => setOpenId(selected.id)} onClose={() => setSelectedId(null)} action={jobAction?.(selected)} />
                </div>
              )}
            </AnimatePresence>
            {!selected && (
              <MobileSheet
                open={sheetOpen}
                onOpenChange={setSheetOpen}
                title={customPanel ? listTitle : `${plural(visible.length, "job")}${!isAll(tradesOn) || query ? " match" : ""}`}
                loading={loading}
              >
                {customPanel ?? (
                  <>
                    {listHeader}
                    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">{list}</div>
                    {footer && <div className="shrink-0 border-t border-zinc-900/5 p-3 pb-safe">{footer}</div>}
                  </>
                )}
              </MobileSheet>
            )}
          </>
        )}
      </div>

      <AnimatePresence>
        {cover && (
          <motion.div
            key={cover.key}
            data-testid="cover"
            className="absolute inset-0 z-[25] bg-map"
            style={{ paddingTop: (isDesktop ? TOP : 68) + (banner ? (isDesktop ? 44 : 40) : 0) }}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          >
            {cover.node}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-30 lg:inset-x-3 lg:top-3">
        <div className="glass pointer-events-auto flex h-13 items-center gap-2 rounded-2xl px-2.5 lg:h-14 lg:gap-3 lg:px-3">{topBar}</div>
        {banner && <div className="pointer-events-auto mt-2">{banner}</div>}
      </div>

      <JobDetail job={openJob} now={now} open={Boolean(openJob)} onClose={() => setOpenId(null)} footer={opened?.footer} top={opened?.top}>
        {opened?.body}
      </JobDetail>
    </div>
  );
}

/** The pull-up list on phones. Drag the handle, or tap it, to open and close. */
function MobileSheet({ open, onOpenChange, title, loading, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; loading: boolean; children: ReactNode }) {
  const controls = useDragControls();
  return (
    <motion.section
      aria-label={title}
      data-testid="mobile-sheet"
      data-open={open}
      className="glass absolute inset-x-0 bottom-0 z-20 flex h-[78dvh] flex-col rounded-t-3xl !border-b-0"
      initial={{ y: "100%" }}
      animate={{ y: open ? 0 : `calc(100% - ${SHEET_PEEK}px - env(safe-area-inset-bottom))` }}
      transition={{ type: "spring", stiffness: 360, damping: 38 }}
      drag="y"
      dragControls={controls}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={0.12}
      onDragEnd={(_event, info) => {
        if (info.offset.y < -50 || info.velocity.y < -350) onOpenChange(true);
        else if (info.offset.y > 50 || info.velocity.y > 350) onOpenChange(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        onPointerDown={(event) => controls.start(event)}
        className="flex shrink-0 touch-none flex-col items-center px-4 pb-3 pt-2.5"
        style={{ height: SHEET_PEEK }}
      >
        <span className="h-1 w-9 rounded-full bg-zinc-300" aria-hidden="true" />
        <span className="mt-2.5 flex w-full items-center justify-between">
          <span className="text-[15px] font-semibold tracking-tight text-zinc-900">{loading ? "Loading jobs…" : title}</span>
          <span className="flex items-center gap-1 text-[13px] font-medium text-zinc-500">
            {open ? "Map" : "List"}
            <ChevronUp className={cn("size-4 transition-transform duration-300", open && "rotate-180")} />
          </span>
        </span>
      </button>
      {/* Hidden from assistive tech and the tab order while collapsed. */}
      <div className="flex min-h-0 flex-1 flex-col" inert={!open}>
        {children}
      </div>
    </motion.section>
  );
}
