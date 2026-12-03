"use client";

import { Check, ChevronDown, MapPin, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { facetsOf, isNarrowed, toggled, type Person, type PeopleFilter, type PersonKind } from "@/lib/people";

/** What is typed and ticked to find somebody in a list of one kind of person. */
export function useFind(people: Person[], kind: PersonKind) {
  const [query, setQuery] = useState("");
  const [towns, setTowns] = useState<string[]>([]);
  const filter = useMemo<PeopleFilter>(() => ({ query, kinds: [kind], towns, trades: [] }), [query, kind, towns]);
  const areas = useMemo(() => facetsOf(people, filter).towns, [people, filter]);
  const clear = () => {
    setQuery("");
    setTowns([]);
  };
  return { filter, areas, setQuery, setTowns, clear, narrowed: isNarrowed(filter) };
}

const BUTTON = "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl text-[13.5px] font-medium ring-1 ring-inset transition-colors";

/** Search and Area, side by side over a list. Search opens a box that narrows the list with every letter; Area opens towns to tick. */
export function FindBar({ find, label, placeholder, count }: { find: ReturnType<typeof useFind>; label: string; placeholder: string; count: number }) {
  const { query, towns } = find.filter;
  const [searching, setSearching] = useState(query !== "");
  const [choosing, setChoosing] = useState(false);
  const closeSearch = () => {
    find.setQuery("");
    setSearching(false);
  };

  return (
    <div className="space-y-2" data-testid="find-bar">
      <div className="flex gap-2">
        <button
          type="button"
          aria-expanded={searching}
          onClick={() => (searching ? closeSearch() : setSearching(true))}
          className={cn(BUTTON, searching ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-800 ring-zinc-200 hover:bg-zinc-50")}
          data-testid="find-search"
        >
          <Search className="size-4" />
          Search
        </button>
        <button
          type="button"
          aria-expanded={choosing}
          onClick={() => setChoosing((v) => !v)}
          className={cn(BUTTON, towns.length > 0 ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-800 ring-zinc-200 hover:bg-zinc-50")}
          data-testid="find-area"
        >
          <MapPin className="size-4" />
          {towns.length > 0 ? `Area (${towns.length})` : "Area"}
          <ChevronDown className={cn("size-4 transition-transform", choosing && "rotate-180")} />
        </button>
      </div>

      {searching && (
        <label className="relative block">
          <span className="sr-only">{label}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            // It was asked for by pressing Search, so the next thing is typing.
            autoFocus
            data-own-escape
            value={query}
            onChange={(event) => find.setQuery(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && closeSearch()}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            data-testid="find-input"
            className="h-11 w-full rounded-xl bg-white pl-9 pr-10 text-zinc-900 outline-none ring-1 ring-inset ring-zinc-200 placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden"
            style={{ fontSize: 16 }}
          />
          {query && (
            <button type="button" aria-label="Clear the search" onClick={() => find.setQuery("")} className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100">
              <X className="size-4" />
            </button>
          )}
        </label>
      )}

      {choosing && (
        <div className="scroll-slim max-h-56 overflow-y-auto rounded-xl bg-white p-1 ring-1 ring-inset ring-zinc-200" role="group" aria-label="Filter by area">
          {find.areas.length === 0 && <p className="px-3 py-3 text-[13px] text-zinc-500">No areas to show.</p>}
          {find.areas.map((area) => (
            <button
              key={area.key}
              type="button"
              role="checkbox"
              aria-checked={area.on}
              onClick={() => find.setTowns(toggled(towns, area.key))}
              className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-zinc-800 hover:bg-zinc-100"
            >
              <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-items-center rounded-md ring-[1.5px] ring-inset", area.on ? "bg-emerald-500 text-white ring-emerald-500" : "bg-white ring-zinc-400")}>
                {area.on && <Check className="size-3.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{area.name}</span>
              <span className="text-[12px] tabular-nums text-zinc-500">{area.count}</span>
            </button>
          ))}
        </div>
      )}

      {find.narrowed && (
        <p className="flex items-center justify-between px-1 text-[12.5px] text-zinc-600">
          <span aria-live="polite" data-testid="find-count">
            {count} found
          </span>
          <button type="button" onClick={find.clear} className="font-medium underline-offset-2 hover:underline">
            Clear
          </button>
        </p>
      )}
    </div>
  );
}
