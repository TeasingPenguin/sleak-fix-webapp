"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A box to tick beside a sentence somebody is agreeing to. Never ticked for
 * them: it starts empty wherever it is used, and the button it guards stays
 * off until it has been pressed.
 */
export function TickBox({ checked, onChange, children, testId, optional = false, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; testId?: string; optional?: boolean; disabled?: boolean }) {
  return (
    <label
      className={cn(
        // `relative` keeps the hidden checkbox inside its row. Without it, it sits far down the page, and pressing it makes
        // the browser scroll panels that should never scroll to bring it into view.
        "relative flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 ring-inset transition-colors",
        checked ? "bg-emerald-50 ring-emerald-300" : "bg-white ring-zinc-200 hover:ring-zinc-300",
        disabled && "cursor-not-allowed opacity-60",
      )}
      data-testid={testId}
      data-checked={checked}
    >
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-md ring-[1.5px] ring-inset peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-500",
          checked ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white ring-zinc-400",
        )}
      >
        {checked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-zinc-800">
        {children}
        {optional && <span className="ml-1.5 whitespace-nowrap text-[12px] text-zinc-500">Optional</span>}
      </span>
    </label>
  );
}

/** Adds or removes one id from a list of ticked ones. */
export function toggled(ticked: readonly string[], id: string, on: boolean): string[] {
  return on ? [...ticked.filter((t) => t !== id), id] : ticked.filter((t) => t !== id);
}
