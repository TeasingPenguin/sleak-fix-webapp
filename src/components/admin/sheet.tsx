"use client";

import { ArrowUp, ChevronDown, Download, HardHat, Search, SearchX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import { JobPhoto } from "@/components/job/job-photo";
import { StageChip } from "@/components/job/stage-chip";
import { cn } from "@/lib/cn";
import { formatDate, formatDay, formatIsoDay, formatPence, plural, todayIso } from "@/lib/format";
import { marginPence } from "@/lib/money";
import { checkMove, STAGE_IDS, STAGES, type MoveCheck, type StageId } from "@/lib/stages";
import type { AdminJob } from "@/lib/types";
import { Menu, MenuItem } from "../ui/menu";
import { billState, type BillState } from "./bill-section";
import { MoneyEditor, saveCharge } from "./charge-editor";
import { costOf, movableOf, tradeLabel, winnerOf } from "./moves";

type Row = {
  job: AdminJob;
  stage: StageId;
  /** Who has the job, if anybody. */
  trade: string;
  /** How many prices could still be accepted, and the lowest of them. */
  live: number;
  lowest: number | null;
  cost: number | null;
  margin: number | null;
};

type SortKey = "job" | "stage" | "customer" | "area" | "trade" | "cost" | "charge" | "margin" | "paidIn" | "invoice" | "posted";

const text = (a: string, b: string) => a.localeCompare(b, "en-GB", { sensitivity: "base" });
/** Blanks sort below every real figure, whichever way the column is sorted. */
const figure = (a: number | null, b: number | null, direction: 1 | -1) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : (a - b) * direction);
const refNumber = (ref: string) => Number(ref.replace(/\D/g, "")) || 0;

const COLUMNS: { key: SortKey; label: string; width: string; right?: boolean; hint?: string }[] = [
  { key: "job", label: "Job", width: "minmax(230px, 2.2fr)" },
  { key: "stage", label: "Stage", width: "132px" },
  { key: "customer", label: "Customer", width: "minmax(140px, 1.1fr)" },
  { key: "area", label: "Area", width: "minmax(130px, 1fr)" },
  { key: "trade", label: "Tradesman", width: "minmax(150px, 1.2fr)" },
  { key: "cost", label: "You pay", width: "96px", right: true, hint: "What the tradesman gets, VAT and all" },
  { key: "charge", label: "You charge", width: "132px", right: true, hint: "What the customer pays you. Click a figure to change it" },
  { key: "margin", label: "Margin", width: "92px", right: true, hint: "You charge, less you pay" },
  { key: "paidIn", label: "Paid in", width: "118px", hint: "Whether the customer has paid you. Late ones first when sorted" },
  { key: "invoice", label: "Invoice", width: "128px" },
  { key: "posted", label: "Posted", width: "92px", right: true },
];

const GRID = COLUMNS.map((c) => c.width).join(" ");

function compare(key: SortKey, a: Row, b: Row, direction: 1 | -1): number {
  switch (key) {
    case "job":
      return (refNumber(a.job.ref) - refNumber(b.job.ref)) * direction;
    case "stage":
      return (STAGE_IDS.indexOf(a.stage) - STAGE_IDS.indexOf(b.stage)) * direction;
    case "customer":
      return text(a.job.customer.name, b.job.customer.name) * direction;
    case "area":
      return text(a.job.areaLabel || a.job.town, b.job.areaLabel || b.job.town) * direction;
    case "trade":
      return text(a.trade, b.trade) * direction;
    case "cost":
      return figure(a.cost, b.cost, direction);
    case "charge":
      return figure(a.job.customerPricePence, b.job.customerPricePence, direction);
    case "margin":
      return figure(a.margin, b.margin, direction);
    case "paidIn":
      return figure(PAID_IN_ORDER[billState(a.job)], PAID_IN_ORDER[billState(b.job)], direction);
    case "invoice":
      return figure(a.job.invoice ? (a.job.invoice.status === "due" ? 0 : 1) : null, b.job.invoice ? (b.job.invoice.status === "due" ? 0 : 1) : null, direction) || figure(a.cost, b.cost, -1);
    case "posted":
      return (a.job.createdAt - b.job.createdAt) * direction;
  }
}

/** Sorted by who most needs chasing: late, then due, then part paid, then settled. Jobs nobody has been asked to pay for go last. */
const PAID_IN_ORDER: Record<BillState, number | null> = { overdue: 0, due: 1, part: 2, paid: 3, quiet: null };

/* ------------------------------------ export ------------------------------------ */

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let cell = String(value);
  // A cell that starts like a formula would be run as one by a spreadsheet. A leading apostrophe makes it plain text.
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

const pounds = (pence: number | null) => (pence === null ? null : (pence / 100).toFixed(2));

export function toCsv(rows: Row[]): string {
  const head = ["Ref", "Job", "Stage", "Customer", "Phone", "Area", "Postcode", "Tradesman", "You pay", "You charge", "Margin", "Customer paid", "Customer owes", "Due by", "Invoice", "Invoice status", "Paid on", "Posted"];
  const lines = rows.map(({ job, stage, trade, cost, margin }) =>
    [
      job.ref,
      job.title,
      STAGES[stage].label,
      job.customer.name,
      job.customer.phone,
      job.areaLabel || job.town,
      job.postcode,
      trade,
      pounds(cost),
      pounds(job.customerPricePence),
      pounds(margin),
      job.bill.paidPence > 0 ? pounds(job.bill.paidPence) : null,
      job.bill.asked ? pounds(job.bill.duePence) : null,
      job.bill.asked ? job.bill.dueOn : null,
      job.invoice?.number ?? null,
      job.invoice ? (job.invoice.status === "paid" ? "Paid" : "Due") : null,
      job.invoice?.paidAt ? todayIso(job.invoice.paidAt) : null,
      todayIso(job.createdAt),
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...lines].join("\r\n");
}

function download(name: string, content: string) {
  // The byte-order mark is what makes Excel read the £-free file as UTF-8, so names with accents survive.
  const url = URL.createObjectURL(new Blob(["﻿", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------- cells ------------------------------------- */

/** Whether the customer has paid for a job, at a glance: late in red, due in blue, settled in teal. */
function PaidIn({ job }: { job: AdminJob }) {
  const state = billState(job);
  if (state === "quiet") return <span className="text-zinc-300">–</span>;
  const pill = "inline-flex h-[22px] items-center whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium";
  const tone = { paid: "bg-teal-100 text-teal-800", overdue: "bg-red-100 text-red-700", due: "bg-sky-100 text-sky-800", part: "bg-amber-100 text-amber-800" }[state];
  const words = state === "paid" ? "Paid" : state === "overdue" ? `${plural(job.bill.daysLate, "day")} late` : state === "due" ? `Due ${job.bill.dueOn ? formatIsoDay(job.bill.dueOn).replace(/^\w+ /, "") : ""}` : "Part paid";
  return (
    <span className={cn(pill, tone)} data-testid="sheet-paid-in" data-state={state} title={`${formatPence(job.bill.paidPence)} paid, ${formatPence(job.bill.duePence)} to pay`}>
      {words}
    </span>
  );
}

function Cell({ children, right, className }: { children: ReactNode; right?: boolean; className?: string }) {
  return (
    <div role="cell" className={cn("flex min-w-0 items-center px-3 py-2", right && "justify-end text-right", className)}>
      {children}
    </div>
  );
}

function StagePicker({ row, busy, onMove }: { row: Row; busy: boolean; onMove: (job: AdminJob, to: StageId) => MoveCheck }) {
  const state = movableOf(row.job);
  return (
    // A menu's items are drawn elsewhere on the page but still count as inside the row,
    // so without this a click on one would also open the job.
    <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
    <Menu
      align="start"
      label="Move to"
      trigger={
        <button
          type="button"
          disabled={busy}
          aria-label={`Stage: ${STAGES[row.stage].label}. Change it`}
          data-testid="sheet-stage"
          className="group/stage -mx-1 inline-flex h-8 items-center gap-0.5 rounded-full px-1 transition-colors hover:bg-zinc-900/5 disabled:opacity-60"
        >
          <StageChip stage={row.stage} />
          <ChevronDown className="size-3.5 text-zinc-400 transition-transform group-data-[state=open]/stage:rotate-180" />
        </button>
      }
    >
      {STAGE_IDS.map((stage) => {
        const check = checkMove(state, stage);
        return (
          <MenuItem
            key={stage}
            selected={stage === row.stage}
            disabled={check.kind === "same" || check.kind === "blocked"}
            hint={check.kind === "blocked" ? check.reason : check.kind === "needs_winner" ? "Asks who gets it" : check.kind === "needs_payment" ? "Asks for the payment details" : undefined}
            icon={<span className="block size-2.5 rounded-full" style={{ backgroundColor: STAGES[stage].color }} />}
            onSelect={() => onMove(row.job, stage)}
            testId={`sheet-to-${stage}`}
          >
            {STAGES[stage].label}
          </MenuItem>
        );
      })}
    </Menu>
    </span>
  );
}

/* ------------------------------------ the sheet ------------------------------------ */

export type SheetProps = {
  jobs: AdminJob[] | undefined;
  stageFor: (job: AdminJob) => StageId;
  moving: (id: string) => boolean;
  onMove: (job: AdminJob, to: StageId) => MoveCheck;
  onOpen: (id: string) => void;
  refresh: () => unknown;
};

/**
 * Every job as a row: who it's for, who's doing it, what it costs and what it
 * makes. Sort by any column, filter by stage, change a stage or a price where
 * it stands, and take the lot away as a spreadsheet.
 */
export function Sheet({ jobs, stageFor, moving, onMove, onOpen, refresh }: SheetProps) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<StageId | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; direction: 1 | -1 }>({ key: "posted", direction: -1 });

  const rows = useMemo<Row[]>(
    () =>
      (jobs ?? []).map((job) => {
        const live = job.quotes.filter((q) => q.status === "submitted");
        const cost = costOf(job);
        const winner = winnerOf(job);
        return {
          job,
          stage: stageFor(job),
          trade: winner ? tradeLabel(winner) : "",
          live: live.length,
          lowest: live.length > 0 ? Math.min(...live.map((q) => q.amountPence)) : null,
          cost,
          margin: marginPence(job.customerPricePence, cost),
        };
      }),
    [jobs, stageFor],
  );

  const counts = useMemo(() => {
    const map = new Map<StageId, number>();
    for (const row of rows) map.set(row.stage, (map.get(row.stage) ?? 0) + 1);
    return map;
  }, [rows]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows
      .filter((row) => {
        // The archive is out of the way unless it is asked for.
        if (only === "all" ? row.stage === "archived" : row.stage !== only) return false;
        if (words.length === 0) return true;
        const haystack = `${row.job.title} ${row.job.ref} ${row.job.customer.name} ${row.job.customer.phone} ${row.job.areaLabel} ${row.job.town} ${row.job.postcode} ${row.trade} ${row.job.invoice?.number ?? ""}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      })
      .sort((a, b) => compare(sort.key, a, b, sort.direction) || b.job.createdAt - a.job.createdAt);
  }, [rows, query, only, sort]);

  const totals = useMemo(() => {
    let cost = 0;
    let charge = 0;
    let margin = 0;
    for (const row of shown) {
      cost += row.cost ?? 0;
      charge += row.job.customerPricePence ?? 0;
      margin += row.margin ?? 0;
    }
    return { cost, charge, margin };
  }, [shown]);

  const sortBy = (key: SortKey) => setSort((current) => (current.key === key ? { key, direction: current.direction === 1 ? -1 : 1 } : { key, direction: key === "posted" || key === "cost" || key === "charge" || key === "margin" ? -1 : 1 }));

  const chips: (StageId | "all")[] = ["all", ...STAGE_IDS.filter((id) => id !== "archived" || (counts.get("archived") ?? 0) > 0)];
  const liveTotal = rows.length - (counts.get("archived") ?? 0);

  return (
    <div className="flex h-full flex-col" data-testid="sheet" data-ready={jobs !== undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2.5 pt-1 lg:px-4">
        <h2 className="text-[17px] font-semibold tracking-tight text-zinc-900">
          Sheet
          {jobs && <span className="ml-1.5 font-normal text-zinc-400">{shown.length}</span>}
        </h2>
        <span className="ml-auto flex items-center gap-2">
          <label className="relative block">
            <span className="sr-only">Search the sheet</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              data-testid="sheet-search"
              className="h-9 w-[150px] rounded-xl bg-white pl-9 pr-3 text-sm text-zinc-900 shadow-sm outline-none ring-1 ring-inset ring-zinc-900/[0.07] transition-[box-shadow,width] placeholder:text-zinc-500 focus:w-[200px] focus:ring-2 focus:ring-brand-500 sm:w-[190px] sm:focus:w-[240px] [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          <button
            type="button"
            disabled={shown.length === 0}
            data-testid="sheet-export"
            onClick={() => download(`sleak-fix-jobs-${todayIso(Date.now())}.csv`, toCsv(shown))}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 text-[13px] font-medium text-zinc-700 shadow-sm ring-1 ring-inset ring-zinc-900/[0.07] transition-colors hover:bg-zinc-50 disabled:opacity-50"
          >
            <Download className="size-4" />
            <span className="hidden sm:inline">Export</span>
          </button>
        </span>
      </div>

      <div className="scroll-none flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2.5 lg:px-4" role="toolbar" aria-label="Filter by stage">
        {chips.map((id) => {
          const selected = only === id;
          const count = id === "all" ? liveTotal : (counts.get(id) ?? 0);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              data-testid={`sheet-filter-${id}`}
              onClick={() => setOnly(selected && id !== "all" ? "all" : id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium shadow-sm ring-1 ring-inset transition-colors",
                selected ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-900/[0.07] hover:bg-zinc-50",
              )}
            >
              {id !== "all" && <span className="size-2 rounded-full" style={{ backgroundColor: selected ? "#fff" : STAGES[id].color }} aria-hidden="true" />}
              {id === "all" ? "All" : STAGES[id].label}
              <span className={cn("tabular-nums text-[11px]", selected ? "text-white/60" : "text-zinc-400")}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 px-3 pb-3 lg:px-4 lg:pb-4">
        <div className="scroll-slim h-full overflow-auto overscroll-contain rounded-3xl bg-white shadow-float ring-1 ring-zinc-900/[0.06]" data-testid="sheet-scroll">
          <div role="table" aria-label="Jobs" aria-rowcount={shown.length} className="min-w-[1240px] text-[13px]">
            <div role="row" className="sticky top-0 z-20 grid border-b border-zinc-100 bg-white/95 backdrop-blur" style={{ gridTemplateColumns: GRID }}>
              {COLUMNS.map((column, index) => {
                const active = sort.key === column.key;
                return (
                  <div
                    key={column.key}
                    role="columnheader"
                    aria-sort={active ? (sort.direction === 1 ? "ascending" : "descending") : "none"}
                    className={cn("flex min-w-0 items-center", column.right && "justify-end", index === 0 && "sticky left-0 z-10 bg-white/95")}
                  >
                    <button
                      type="button"
                      title={column.hint}
                      data-testid={`sort-${column.key}`}
                      onClick={() => sortBy(column.key)}
                      className={cn("flex h-10 min-w-0 items-center gap-1 px-3 text-[11.5px] font-semibold uppercase tracking-wider transition-colors hover:text-zinc-900", active ? "text-zinc-900" : "text-zinc-500", column.right && "flex-row-reverse")}
                    >
                      <span className="truncate">{column.label}</span>
                      <motion.span animate={{ rotate: active && sort.direction === -1 ? 180 : 0, opacity: active ? 1 : 0 }} transition={{ duration: 0.2 }} className="shrink-0">
                        <ArrowUp className="size-3" />
                      </motion.span>
                    </button>
                  </div>
                );
              })}
            </div>

            {jobs === undefined ? (
              <div className="space-y-px p-3" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="skeleton h-12 rounded-xl" />
                ))}
              </div>
            ) : shown.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <span className="grid size-12 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">
                  <SearchX className="size-5" />
                </span>
                <p className="mt-3 text-sm font-semibold text-zinc-900">{rows.length === 0 ? "No jobs yet" : "Nothing matches"}</p>
                <p className="mt-1 text-[13px] text-zinc-500">{rows.length === 0 ? "Add one, or send a customer a link." : "Try a different search or stage."}</p>
              </div>
            ) : (
              <AnimatePresence initial={false} mode="popLayout">
                {shown.map((row) => (
                  <motion.div
                    key={row.job.id}
                    role="row"
                    layout="position"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: moving(row.job.id) ? 0.6 : 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ layout: { type: "spring", stiffness: 420, damping: 38 }, opacity: { duration: 0.18 } }}
                    tabIndex={0}
                    data-testid="sheet-row"
                    data-job={row.job.id}
                    data-stage={row.stage}
                    onClick={() => onOpen(row.job.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.target === event.currentTarget) onOpen(row.job.id);
                    }}
                    className="group/row grid cursor-pointer border-b border-zinc-100 outline-none transition-colors last:border-b-0 hover:bg-zinc-50 focus-visible:bg-brand-50"
                    style={{ gridTemplateColumns: GRID }}
                  >
                    <Cell className="sticky left-0 z-10 gap-2.5 bg-white transition-colors group-hover/row:bg-zinc-50 group-focus-visible/row:bg-brand-50">
                      <JobPhoto job={row.job} className="size-9 shrink-0 rounded-lg" />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-zinc-900">{row.job.title}</span>
                        <span className="block font-mono text-[11px] tracking-wide text-zinc-400">{row.job.ref}</span>
                      </span>
                    </Cell>
                    <Cell>
                      <StagePicker row={row} busy={moving(row.job.id)} onMove={onMove} />
                    </Cell>
                    <Cell>
                      <span className="min-w-0">
                        <span className={cn("block truncate", row.job.customer.name ? "text-zinc-800" : "text-zinc-400")}>{row.job.customer.name || "No name"}</span>
                        {row.job.customer.phone && <span className="block truncate text-[11.5px] tabular-nums text-zinc-500">{row.job.customer.phone}</span>}
                      </span>
                    </Cell>
                    <Cell>
                      <span className="min-w-0">
                        <span className="block truncate text-zinc-800">{row.job.areaLabel || row.job.town || "Pinned on the map"}</span>
                        {row.job.postcode && <span className="block text-[11.5px] text-zinc-500">{row.job.postcode}</span>}
                      </span>
                    </Cell>
                    <Cell>
                      {row.trade ? (
                        <span className="flex min-w-0 items-center gap-1.5 text-zinc-800">
                          <HardHat className="size-3.5 shrink-0 text-zinc-400" />
                          <span className="truncate">{row.trade}</span>
                        </span>
                      ) : row.live > 0 ? (
                        <span className="truncate text-brand-700">
                          {plural(row.live, "price")} · from {formatPence(row.lowest ?? 0)}
                        </span>
                      ) : (
                        <span className="text-zinc-400">No prices yet</span>
                      )}
                    </Cell>
                    <Cell right>
                      <span className={cn("tabular-nums", row.cost === null ? "text-zinc-300" : "font-medium text-zinc-900")} data-testid="sheet-cost">
                        {row.cost === null ? "–" : formatPence(row.cost)}
                      </span>
                    </Cell>
                    <Cell right>
                      <MoneyEditor
                        valuePence={row.job.customerPricePence}
                        label={`What you charge for ${row.job.ref}`}
                        testId="sheet-charge"
                        onSave={async (pence) => {
                          await saveCharge(row.job.id, pence);
                          await refresh();
                        }}
                      />
                    </Cell>
                    <Cell right>
                      <span className={cn("tabular-nums", row.margin === null ? "text-zinc-300" : row.margin >= 0 ? "font-medium text-emerald-700" : "font-medium text-red-600")} data-testid="sheet-margin">
                        {row.margin === null ? "–" : `${row.margin < 0 ? "−" : ""}${formatPence(Math.abs(row.margin))}`}
                      </span>
                    </Cell>
                    <Cell>
                      <PaidIn job={row.job} />
                    </Cell>
                    <Cell>
                      {row.job.invoice ? (
                        row.job.invoice.status === "paid" ? (
                          <span className="inline-flex h-[22px] items-center rounded-full bg-teal-100 px-2 text-[11.5px] font-medium text-teal-800" data-testid="sheet-invoice" data-status="paid">
                            Paid{row.job.invoice.paidAt ? ` ${formatDay(row.job.invoice.paidAt).replace(/^\w+ /, "")}` : ""}
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid="sheet-invoice"
                            data-status="due"
                            title={`${row.job.invoice.number}. Record the payment`}
                            onClick={(event) => {
                              event.stopPropagation();
                              onMove(row.job, "paid");
                            }}
                            className="inline-flex h-[22px] items-center rounded-full bg-sky-100 px-2 text-[11.5px] font-medium text-sky-800 transition-colors hover:bg-sky-200"
                          >
                            Due · pay
                          </button>
                        )
                      ) : row.job.internal ? (
                        // Internal: done by the business, so there's no tradesman's invoice to pay.
                        <span className="inline-flex h-[22px] items-center rounded-full bg-violet-100 px-2 text-[11.5px] font-medium text-violet-800" data-testid="sheet-invoice" data-status="internal">
                          Internal
                        </span>
                      ) : (
                        <span className="text-zinc-300">–</span>
                      )}
                    </Cell>
                    <Cell right>
                      <span className="text-zinc-500" title={formatDate(row.job.createdAt)}>
                        {formatDay(row.job.createdAt).replace(/^\w+ /, "")}
                      </span>
                    </Cell>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}

            {shown.length > 0 && (
              <div role="row" className="sticky bottom-0 z-20 grid border-t border-zinc-200 bg-zinc-50/95 font-semibold text-zinc-900 backdrop-blur" style={{ gridTemplateColumns: GRID }} data-testid="sheet-totals">
                <Cell className="sticky left-0 z-10 bg-zinc-50/95 text-[12.5px] font-medium text-zinc-500">{plural(shown.length, "job")}</Cell>
                <Cell>{null}</Cell>
                <Cell>{null}</Cell>
                <Cell>{null}</Cell>
                <Cell className="justify-end text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Totals</Cell>
                <Cell right>
                  <span className="tabular-nums" data-testid="total-cost">
                    {formatPence(totals.cost)}
                  </span>
                </Cell>
                <Cell right>
                  <span className="tabular-nums" data-testid="total-charge">
                    {formatPence(totals.charge)}
                  </span>
                </Cell>
                <Cell right>
                  <span className={cn("tabular-nums", totals.margin < 0 ? "text-red-600" : "text-emerald-700")} data-testid="total-margin">
                    {totals.margin < 0 ? "−" : ""}
                    {formatPence(Math.abs(totals.margin))}
                  </span>
                </Cell>
                <Cell>{null}</Cell>
                <Cell>{null}</Cell>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
