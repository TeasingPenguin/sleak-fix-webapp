"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { CategoryId } from "../categories";
import { readMediaFilter, type MediaFilter } from "../media-filter";
import { readFilter, startingFilter, writeFilter, type TradeFilter } from "../trade-filter";

const watchers = new Set<() => void>();
/** Choices made since the page opened, so they still hold where the browser won't keep anything. */
const thisVisit = new Map<string, string>();

function kept(key: string): string | null {
  const now = thisVisit.get(key);
  if (now !== undefined) return now;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function watch(notify: () => void): () => void {
  watchers.add(notify);
  return () => watchers.delete(notify);
}

/** Goes back to following somebody's own trades, once those have changed: otherwise a new one could stay hidden behind an old choice. */
export function forgetTradeFilter(rememberAs: string): void {
  const key = `sf:trades:${rememberAs}`;
  thisVisit.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
  for (const notify of watchers) notify();
}

/**
 * Which trades are ticked. It starts with `mine` and follows it until they
 * change something; after that their last choice is remembered on this device
 * under `rememberAs`. `peek` shows a trade for now without it being remembered
 * (being taken to a job that is filtered out, say).
 */
export function useTradeFilter(rememberAs: string, mine: readonly CategoryId[] | undefined) {
  const key = `sf:trades:${rememberAs}`;
  const raw = useSyncExternalStore(
    watch,
    () => kept(key),
    () => null,
  );
  const [extra, setExtra] = useState<{ key: string; id: CategoryId } | null>(null);
  const extraId = extra?.key === key ? extra.id : null;

  const filter = useMemo<TradeFilter>(() => {
    const base = readFilter(raw) ?? startingFilter(mine);
    return extraId && !base.includes(extraId) ? [...base, extraId] : base;
  }, [raw, mine, extraId]);

  const choose = useCallback(
    (next: TradeFilter) => {
      setExtra(null);
      const text = writeFilter(next);
      thisVisit.set(key, text);
      try {
        window.localStorage.setItem(key, text);
      } catch {
        // Private browsing: it holds until the page is closed.
      }
      for (const notify of watchers) notify();
    },
    [key],
  );
  const peek = useCallback((id: CategoryId) => setExtra({ key, id }), [key]);
  return { filter, choose, peek };
}

/** The photos switch over the map, remembered on this device under `rememberAs` like the trades. All until changed. */
export function useMediaFilter(rememberAs: string) {
  const key = `sf:media:${rememberAs}`;
  const raw = useSyncExternalStore(
    watch,
    () => kept(key),
    () => null,
  );
  const filter = readMediaFilter(raw);
  const choose = useCallback(
    (next: MediaFilter) => {
      thisVisit.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Private browsing: it holds until the page is closed.
      }
      for (const notify of watchers) notify();
    },
    [key],
  );
  return { filter, choose };
}
