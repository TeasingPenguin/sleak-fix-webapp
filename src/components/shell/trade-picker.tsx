"use client";

import { Check, ChevronDown, ListFilter } from "lucide-react";
import { Popover } from "radix-ui";
import { useMemo, type ReactNode } from "react";
import { CategoryIcon } from "@/components/job/category-icon";
import { CATEGORY_IDS, categoryOf, type CategoryId } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { filterWords, isAll, toggleAll, toggleTrade, type TradeFilter } from "@/lib/trade-filter";
import type { JobDTO } from "@/lib/types";

function Choice({ on, onPress, count, children }: { on: boolean; onPress: () => void; count: number; children: ReactNode }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onPress}
      className="flex h-11 w-full shrink-0 items-center gap-3 rounded-xl px-2.5 text-left text-[14px] font-medium text-zinc-800 outline-none hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
    >
      <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-items-center rounded-md ring-[1.5px] ring-inset", on ? "bg-emerald-500 text-white ring-emerald-500" : "bg-white ring-zinc-400")}>
        {on && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      {children}
      {count > 0 && <span className="ml-auto text-[12px] tabular-nums text-zinc-500">{count}</span>}
    </button>
  );
}

/**
 * The box over the map that opens a list of trades to tick. Closed, it says
 * what is ticked. Every trade is always in the list, even with no jobs, so one
 * that is off can always be put back on. A tradesman's own come first.
 */
export function TradePicker({ jobs, value, onChange, myTrades, className }: { jobs: JobDTO[]; value: TradeFilter; onChange: (value: TradeFilter) => void; myTrades?: CategoryId[]; className?: string }) {
  const counts = useMemo(() => {
    const map = new Map<CategoryId, number>();
    for (const job of jobs) map.set(job.category, (map.get(job.category) ?? 0) + 1);
    return map;
  }, [jobs]);
  // With one kind of job and nothing hidden there is nothing to choose between. A tradesman always has the choice.
  if (!myTrades && isAll(value) && counts.size < 2) return null;

  const own = CATEGORY_IDS.filter((id) => myTrades?.includes(id));
  const order = [...own, ...CATEGORY_IDS.filter((id) => !own.includes(id))];

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" data-testid="trade-picker" className={cn("glass group inline-flex h-11 max-w-full items-center gap-2 rounded-2xl px-3.5 text-[14px] text-zinc-900 hover:!bg-white", className)}>
          <ListFilter className="size-4 shrink-0 text-zinc-500" />
          <span className="shrink-0 font-medium">Select trades</span>
          <span className="truncate text-zinc-500" data-testid="trades-chosen">
            {filterWords(value)}
          </span>
          <ChevronDown className="size-4 shrink-0 text-zinc-500 transition-transform duration-200 group-data-[state=open]:rotate-180" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          collisionPadding={8}
          aria-label="Select trades"
          className="z-40 flex max-h-[min(640px,var(--radix-popover-content-available-height))] w-[min(300px,calc(100vw-16px))] animate-fade-in flex-col overflow-hidden rounded-2xl bg-white shadow-pop outline-none ring-1 ring-zinc-900/5"
        >
          <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5" role="group" aria-label="Filter by trade">
            <Choice on={isAll(value)} onPress={() => onChange(toggleAll(value))} count={jobs.length}>
              All trades
            </Choice>
            <div className="mx-1 my-1 h-px bg-zinc-100" />
            {order.map((id) => (
              <Choice key={id} on={value.includes(id)} onPress={() => onChange(toggleTrade(value, id))} count={counts.get(id) ?? 0}>
                <span style={{ color: categoryOf(id).color }}>
                  <CategoryIcon category={id} className="size-4" />
                </span>
                {categoryOf(id).short}
              </Choice>
            ))}
          </div>
          <div className="shrink-0 border-t border-zinc-100 p-2">
            <Popover.Close className="h-10 w-full rounded-xl bg-zinc-900 text-[14px] font-medium text-white hover:bg-zinc-800">Done</Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
