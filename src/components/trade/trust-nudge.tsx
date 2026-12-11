"use client";

import { Sparkles, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { ProfileNudge } from "@/lib/types";

const WORDS: Record<ProfileNudge, string> = {
  google: "Google reviews",
  facebook: "Facebook page",
  company: "Companies House (if you're limited)",
  id: "Photo ID",
  bio: "Purple biometric tick",
};

/** Closed for this long, on this device, then it can come back while anything is still missing. */
const SNOOZE_MS = 7 * 24 * 60 * 60_000;
const keyFor = (id: string) => `trust-nudge:${id}`;
const listeners = new Set<() => void>();
const listWords = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

function closedAt(id: string): number {
  try {
    return Number(window.localStorage.getItem(keyFor(id)) ?? 0) || 0;
  } catch {
    return 0;
  }
}

/**
 * A small, friendly nudge to fill in the parts of a profile that make customers trust a price:
 * reviews, their company, their ID. One slim line, the height the map leaves for a banner. One press takes
 * them there (where the full list is); the cross puts it away for a week.
 */
export function TrustNudgeCard({ tradesmanId, missing, onOpen }: { tradesmanId: string; missing: ProfileNudge[]; onOpen: () => void }) {
  // Read from this device only, after the page has loaded: the server never knows, so it starts closed.
  const hidden = useSyncExternalStore(
    (change) => {
      listeners.add(change);
      return () => listeners.delete(change);
    },
    () => Date.now() - closedAt(tradesmanId) < SNOOZE_MS,
    () => true,
  );
  if (hidden || missing.length === 0) return null;

  const close = () => {
    try {
      window.localStorage.setItem(keyFor(tradesmanId), String(Date.now()));
    } catch {
      // Private browsing: it just closes for now.
    }
    listeners.forEach((change) => change());
  };

  const short: Record<ProfileNudge, string> = { google: "Google", facebook: "Facebook", company: "Companies House", id: "ID", bio: "purple tick" };
  return (
    <div className="flex h-9 w-full items-center gap-2 rounded-xl bg-white pl-3 pr-1 text-[12.5px] shadow-sm ring-1 ring-zinc-200" data-testid="trust-nudge" data-missing={missing.join(" ")} title={missing.map((kind) => WORDS[kind]).join(" · ")}>
      <Sparkles className="size-4 shrink-0 text-brand-500" />
      <span className="min-w-0 truncate text-zinc-700">
        <span className="font-semibold text-zinc-900">Customers pay more for someone they trust.</span> Add your {listWords(missing.map((kind) => short[kind]))}.
      </span>
      <button type="button" onClick={onOpen} className="ml-auto h-7 shrink-0 rounded-lg bg-zinc-900 px-2.5 text-[12px] font-semibold text-white hover:bg-zinc-800" data-testid="trust-nudge-open">
        Add now
      </button>
      <button type="button" onClick={close} aria-label="Not now" title="Not now" className="grid size-7 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700" data-testid="trust-nudge-close">
        <X className="size-4" />
      </button>
    </div>
  );
}
