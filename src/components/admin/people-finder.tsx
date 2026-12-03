"use client";

import { Check, ChevronDown, HardHat, MapPinOff, Search, SearchX, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Face } from "@/components/job/trust";
import { CATEGORIES } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { isNarrowed, toggled, type Facets, type PeopleFilter, type Person, type PersonKind } from "@/lib/people";
import { Button } from "../ui/button";

/** The colour each kind of person is drawn in, on the map and in the list. */
export const KIND_COLOR: Record<PersonKind, string> = { tradesman: "#18181b", customer: "#0284c7" };
const KIND_WORDS: Record<PersonKind, { one: string; many: string; title: string }> = {
  tradesman: { one: "tradesman", many: "tradesmen", title: "Tradesmen" },
  customer: { one: "customer", many: "customers", title: "Customers" },
};

/** How many towns are offered before "show all". Enough for a glance; the search narrows the rest. */
const TOWNS_AT_FIRST = 6;

/** Something that can be ticked: a little box that fills in, the name, and how many people it would show. */
function Tick({ on, onToggle, children, count, testId, data }: { on: boolean; onToggle: () => void; children: ReactNode; count: number; testId: string; data?: Record<string, string> }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      data-testid={testId}
      {...data}
      onClick={onToggle}
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-1.5 rounded-full pl-2 pr-2.5 text-[12.5px] font-medium ring-1 ring-inset transition-colors duration-150",
        on ? "bg-zinc-900 text-white ring-zinc-900" : count === 0 ? "bg-white text-zinc-400 ring-zinc-200" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50",
      )}
    >
      <span className={cn("grid size-4 shrink-0 place-items-center rounded-[5px] ring-1 ring-inset", on ? "bg-white text-zinc-900 ring-white" : "bg-white text-transparent ring-zinc-300")} aria-hidden="true">
        <Check className="size-3" strokeWidth={3.2} />
      </span>
      <span className="truncate">{children}</span>
      <span className={cn("shrink-0 tabular-nums text-[11px]", on ? "text-white/60" : "text-zinc-400")}>{count}</span>
    </button>
  );
}

/** A group of ticks that folds away, with how many are ticked shown on the fold. */
function Group({ label, ticked, open, onOpenChange, children, testId }: { label: string; ticked: number; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode; testId: string }) {
  return (
    <div data-testid={testId} data-open={open}>
      <button type="button" aria-expanded={open} onClick={() => onOpenChange(!open)} className="flex h-7 w-full items-center gap-1.5 text-left text-[11.5px] font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-900">
        {label}
        {ticked > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-zinc-900 px-1 text-[10.5px] font-semibold tabular-nums tracking-normal text-white">{ticked}</span>}
        <ChevronDown className={cn("ml-auto size-3.5 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && <div className="flex flex-wrap gap-1.5 pb-1 pt-1">{children}</div>}
    </div>
  );
}

function Row({ person, current, hovered, onChoose, onHover }: { person: Person; current: boolean; hovered: boolean; onChoose: () => void; onHover: (hovering: boolean) => void }) {
  return (
    <li>
      <button
        type="button"
        data-testid="finder-row"
        data-person={person.key}
        data-kind={person.kind}
        aria-current={current || undefined}
        onClick={onChoose}
        onPointerEnter={(event) => event.pointerType === "mouse" && onHover(true)}
        onPointerLeave={(event) => event.pointerType === "mouse" && onHover(false)}
        onFocus={() => onHover(true)}
        onBlur={() => onHover(false)}
        className={cn("flex w-full items-center gap-3 rounded-2xl p-2 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500", current ? "bg-brand-50 ring-1 ring-inset ring-brand-200" : hovered ? "bg-zinc-900/[0.05]" : "hover:bg-zinc-900/[0.05]", !person.active && "opacity-60")}
      >
        {person.kind === "tradesman" ? (
          <Face url={person.photoUrl} className="size-10" />
        ) : (
          <span className="grid size-10 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: KIND_COLOR.customer }} aria-hidden="true">
            <UserRound className="size-[18px]" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold tracking-tight text-zinc-900">{person.name}</span>
            {!person.active && <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 text-[10.5px] font-medium text-zinc-500">switched off</span>}
          </span>
          <span className="block truncate text-[12px] text-zinc-500">{person.detail || (person.kind === "tradesman" ? "No trades set" : "")}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className={cn("max-w-[108px] truncate text-[12px]", person.town ? "text-zinc-600" : "text-zinc-400")}>{person.town || "No town"}</span>
          {person.lat === null && (
            <span className="flex items-center gap-1 text-[10.5px] text-zinc-400" title="No postcode or listing, so there is nowhere to put them on the map">
              <MapPinOff className="size-3" />
              not on map
            </span>
          )}
          {current && <Check className="size-4 text-brand-600" aria-label="The one you're looking at now" />}
        </span>
      </button>
    </li>
  );
}

/**
 * Finding one tradesman or customer among hundreds. This is what the
 * "see it as" box opens.
 *
 * The top line is a search, and the list follows every letter: a name, a
 * town, a trade, or any mix ("blackpool electrician"). Under it, who to look
 * among, and towns and trades that can be ticked to narrow it further; any
 * number of each, and the figure on each says how many it would show. The map
 * behind shows the same people as pins, so whoever fits can be seen where
 * they are.
 */
export function PeopleFinder({
  title,
  filter,
  onFilter,
  results,
  facets,
  currentKey,
  hoveredKey,
  onHover,
  onChoose,
  onClose,
  loading,
  autoFocus,
  roomy,
  footer,
}: {
  title: string;
  filter: PeopleFilter;
  onFilter: (next: PeopleFilter) => void;
  results: Person[];
  facets: Facets;
  /** Whoever is being looked at now, to mark them in the list. */
  currentKey: string | null;
  hoveredKey: string | null;
  onHover: (key: string | null) => void;
  onChoose: (person: Person) => void;
  onClose: () => void;
  loading: boolean;
  /** Put the cursor in the search straight away. Off on a phone, where that would throw the keyboard over the list. */
  autoFocus: boolean;
  /** Whether there is room to have the towns and trades open to begin with. */
  roomy: boolean;
  /** Something for the foot of the list: a way to add whoever couldn't be found. */
  footer?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Towns start open where there is room, since a town is what people are mostly looked for by. Trades start folded,
  // so the list of people isn't pushed off the bottom: typing "electrician" does the same job.
  const [open, setOpen] = useState({ towns: roomy, trades: false });
  const [allTowns, setAllTowns] = useState(false);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const set = (patch: Partial<PeopleFilter>) => onFilter({ ...filter, ...patch });
  const narrowed = isNarrowed(filter);
  const tradesmen = results.filter((p) => p.kind === "tradesman");
  const customers = results.filter((p) => p.kind === "customer");
  // Ticked towns are always in sight. After those, the busiest ones, until all are asked for.
  const towns = allTowns ? facets.towns : [...facets.towns.filter((t) => t.on), ...facets.towns.filter((t) => !t.on)].slice(0, Math.max(TOWNS_AT_FIRST, facets.towns.filter((t) => t.on).length));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="finder" data-count={results.length}>
      <div className="shrink-0 space-y-2.5 p-3 pb-2">
        <div className="flex items-center gap-2">
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">{title}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <input
              ref={input}
              type="search"
              value={filter.query}
              onChange={(event) => set({ query: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && results.length === 1) onChoose(results[0]);
                if (event.key === "Escape") {
                  // The first press clears what was typed; with nothing typed, it shuts the finder.
                  event.stopPropagation();
                  if (filter.query) set({ query: "" });
                  else onClose();
                }
              }}
              placeholder="Name, town or trade"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              data-testid="finder-search"
              className="h-11 w-full rounded-xl bg-zinc-900/[0.05] pl-9 pr-9 text-zinc-900 outline-none transition-shadow placeholder:text-zinc-500 focus:bg-white focus:ring-2 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden"
              style={{ fontSize: 16 }}
            />
            {filter.query && (
              <button type="button" aria-label="Clear the search" onClick={() => set({ query: "" })} className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-zinc-500 hover:bg-zinc-900/10">
                <X className="size-4" />
              </button>
            )}
          </label>
          <button type="button" aria-label="Close" onClick={onClose} data-testid="finder-close" className="grid size-11 shrink-0 place-items-center rounded-xl text-zinc-500 hover:bg-zinc-900/5 hover:text-zinc-900">
            <X className="size-[18px]" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Who to look among">
          {(["tradesman", "customer"] as const).map((kind) => (
            <Tick key={kind} on={filter.kinds.includes(kind)} onToggle={() => set({ kinds: toggled(filter.kinds, kind) })} count={facets.kinds[kind]} testId={`finder-kind-${kind}`}>
              <span className="inline-flex items-center gap-1">
                {kind === "tradesman" ? <HardHat className="size-3.5" /> : <UserRound className="size-3.5" />}
                {KIND_WORDS[kind].title}
              </span>
            </Tick>
          ))}
        </div>

        {facets.towns.length > 0 && (
          <Group label="Town" ticked={filter.towns.length} open={open.towns} onOpenChange={(towns) => setOpen((now) => ({ ...now, towns }))} testId="finder-towns">
            {towns.map((town) => (
              <Tick key={town.key} on={town.on} onToggle={() => set({ towns: toggled(filter.towns, town.key) })} count={town.count} testId="finder-town" data={{ "data-town": town.key }}>
                {town.name}
              </Tick>
            ))}
            {facets.towns.length > towns.length && (
              <button type="button" onClick={() => setAllTowns(true)} data-testid="finder-all-towns" className="inline-flex h-8 items-center rounded-full px-2.5 text-[12.5px] font-medium text-zinc-600 underline-offset-2 hover:underline">
                All {facets.towns.length} towns
              </button>
            )}
          </Group>
        )}

        {facets.trades.length > 0 && (
          <Group label="Trade" ticked={filter.trades.length} open={open.trades} onOpenChange={(trades) => setOpen((now) => ({ ...now, trades }))} testId="finder-trades">
            {facets.trades.map((trade) => (
              <Tick key={trade.id} on={trade.on} onToggle={() => set({ trades: toggled(filter.trades, trade.id) })} count={trade.count} testId="finder-trade" data={{ "data-trade": trade.id }}>
                {CATEGORIES[trade.id].short}
              </Tick>
            ))}
          </Group>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-zinc-900/5 px-4 py-2">
        <p className="text-[12.5px] font-medium text-zinc-600" data-testid="finder-count" aria-live="polite">
          {loading ? "Loading…" : results.length === 0 ? "Nobody fits" : [tradesmen.length > 0 ? plural(tradesmen.length, "tradesman", "tradesmen") : "", customers.length > 0 ? plural(customers.length, "customer") : ""].filter(Boolean).join(" · ")}
        </p>
        {narrowed && (
          <button type="button" onClick={() => set({ query: "", towns: [], trades: [] })} data-testid="finder-clear" className="text-[12.5px] font-medium text-zinc-600 underline-offset-2 hover:text-zinc-900 hover:underline">
            Clear
          </button>
        )}
      </div>

      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe" data-testid="finder-results">
        {results.length === 0 && !loading ? (
          <div className="flex flex-col items-center px-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">
              <SearchX className="size-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-zinc-900">{filter.kinds.length === 0 ? "Tick who to look among" : "Nobody fits all of that"}</p>
            <p className="mt-1 max-w-[30ch] text-[13px] leading-relaxed text-zinc-500">{filter.kinds.length === 0 ? "Tradesmen, customers, or both." : "Try fewer words, or untick something."}</p>
            {narrowed && (
              <Button variant="primary" size="sm" className="mt-4 h-9" onClick={() => set({ query: "", towns: [], trades: [] })}>
                Clear the search
              </Button>
            )}
          </div>
        ) : (
          (["tradesman", "customer"] as const).map((kind) => {
            const rows = kind === "tradesman" ? tradesmen : customers;
            if (rows.length === 0) return null;
            return (
              <section key={kind} aria-label={KIND_WORDS[kind].title}>
                {tradesmen.length > 0 && customers.length > 0 && (
                  <h3 className="flex items-center gap-2 px-4 pb-1 pt-3 text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">
                    <span className="size-2 rounded-full" style={{ backgroundColor: KIND_COLOR[kind] }} aria-hidden="true" />
                    {KIND_WORDS[kind].title}
                    <span className="font-medium tabular-nums">{rows.length}</span>
                  </h3>
                )}
                <ul className="space-y-0.5 p-2">
                  {rows.map((person) => (
                    <Row key={person.key} person={person} current={person.key === currentKey} hovered={person.key === hoveredKey} onChoose={() => onChoose(person)} onHover={(hovering) => onHover(hovering ? person.key : null)} />
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
      {footer && <div className="shrink-0 border-t border-zinc-900/5 p-3 pb-safe">{footer}</div>}
    </div>
  );
}

/** What hangs above somebody's pin while they are being looked for: who they are, and a button to see the app as them. */
export function PersonCard({ person, onChoose, onProfile }: { person: Person; onChoose: () => void; onProfile?: () => void }) {
  return (
    <div className="p-3.5" data-testid="person-card-body" data-person={person.key}>
      <div className="flex items-center gap-3">
        {person.kind === "tradesman" ? (
          <Face url={person.photoUrl} className="size-11" />
        ) : (
          <span className="grid size-11 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: KIND_COLOR.customer }} aria-hidden="true">
            <UserRound className="size-5" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold tracking-tight text-zinc-900">{person.name}</p>
          <p className="truncate text-[12.5px] text-zinc-500">{person.detail}</p>
        </div>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-zinc-600">
        {person.kind === "tradesman" ? <HardHat className="size-3.5 shrink-0 text-zinc-400" /> : <UserRound className="size-3.5 shrink-0 text-zinc-400" />}
        <span className="truncate">{[person.kind === "tradesman" ? "Tradesman" : "Customer", person.town].filter(Boolean).join(" · ")}</span>
      </p>
      <Button variant="primary" size="sm" className="mt-3 h-9 w-full" onClick={onChoose} data-testid="person-choose">
        See it as {person.kind === "tradesman" ? "them" : "this customer"}
      </Button>
      {onProfile && (
        <Button variant="secondary" size="sm" className="mt-2 h-9 w-full" onClick={onProfile} data-testid="person-profile">
          Profile and checks
        </Button>
      )}
    </div>
  );
}
