"use client";

import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatPence, parsePounds } from "@/lib/format";
import { formatPercent } from "@/lib/money";
import { LIMITS } from "@/lib/schemas";
import { Spinner } from "../ui/spinner";

function penceToInput(pence: number): string {
  return pence % 100 === 0 ? String(pence / 100) : (pence / 100).toFixed(2);
}

/**
 * A sum of money that can be changed where it stands: click it, type, press
 * Enter. Used for what the customer is charged, and for correcting an
 * invoice. Clearing the box clears the figure, where that is allowed.
 */
export function MoneyEditor({
  valuePence,
  onSave,
  label,
  emptyLabel = "Add",
  allowEmpty = true,
  className,
  size = "sm",
  testId,
  maxPence = LIMITS.quoteMaxPence,
}: {
  valuePence: number | null;
  /** Saves the new figure. Throwing leaves the box open with what was typed. */
  onSave: (pence: number | null) => Promise<unknown>;
  /** Read to screen readers: what this figure is. */
  label: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  className?: string;
  size?: "sm" | "lg";
  testId?: string;
  /** The most that can be typed. A tradesman's price by default; what a customer pays can be more. */
  maxPence?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const cancelled = useRef(false);

  const open = () => {
    cancelled.current = false;
    setText(valuePence == null ? "" : penceToInput(valuePence));
    setEditing(true);
  };

  const commit = async () => {
    if (cancelled.current || busy) return;
    const trimmed = text.trim();
    const pence = trimmed === "" ? null : parsePounds(trimmed);
    if (trimmed !== "" && (pence === null || pence > maxPence)) {
      toast.error("Enter the amount as a number, like 180 or 180.50");
      return;
    }
    if (pence === null && !allowEmpty) {
      setEditing(false);
      return;
    }
    if (pence === valuePence) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onSave(pence);
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <span data-own-escape className={cn("relative inline-flex items-center", className)} onClick={(event) => event.stopPropagation()}>
        <span className={cn("pointer-events-none absolute left-2 text-zinc-500", size === "lg" ? "text-[15px]" : "text-[13px]")}>£</span>
        <input
          autoFocus
          inputMode="decimal"
          aria-label={label}
          data-testid={testId ? `${testId}-input` : undefined}
          value={text}
          // Read-only rather than switched off while it saves: a switched-off box loses the cursor, and then
          // Escape or Enter after a refused figure would go to whatever the box is sitting in instead.
          readOnly={busy}
          aria-busy={busy || undefined}
          onChange={(event) => setText(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape") {
              // Handled here. (`data-own-escape` on the wrapper is what stops a dialog closing on it too.)
              event.preventDefault();
              event.stopPropagation();
              cancelled.current = true;
              setEditing(false);
            }
          }}
          className={cn(
            "rounded-lg bg-white pl-5 pr-2 font-medium tabular-nums text-zinc-900 shadow-sm outline-none ring-2 ring-brand-500",
            size === "lg" ? "h-10 w-32 text-[15px]" : "h-8 w-[92px] text-[13px]",
          )}
          style={{ fontSize: size === "lg" ? 15 : 13 }}
        />
        {busy && <Spinner className="absolute right-1.5 size-3.5 text-zinc-400" />}
      </span>
    );
  }

  return (
    <button
      type="button"
      aria-label={valuePence == null ? `${label}: not set. Add it` : `${label}: ${formatPence(valuePence)}. Change it`}
      data-testid={testId}
      onClick={(event) => {
        event.stopPropagation();
        open();
      }}
      className={cn(
        "group/money inline-flex items-center gap-1.5 rounded-lg font-medium tabular-nums transition-colors hover:bg-zinc-900/5",
        size === "lg" ? "-mx-2 h-10 px-2 text-xl font-semibold tracking-tight" : "-mx-1.5 h-8 px-1.5 text-[13px]",
        valuePence == null ? "text-zinc-400 hover:text-zinc-700" : "text-zinc-900",
        className,
      )}
    >
      {valuePence == null ? emptyLabel : formatPence(valuePence)}
      <Pencil className={cn("shrink-0 text-zinc-400 opacity-0 transition-opacity group-hover/money:opacity-100 group-focus-visible/money:opacity-100 [@media(hover:none)]:opacity-60", size === "lg" ? "size-3.5" : "size-3")} />
    </button>
  );
}

/**
 * A percentage that can be changed where it stands, the same way as a sum of
 * money: click it, type, press Enter. Used for the margin on a price.
 */
export function PercentEditor({
  value,
  onSave,
  label,
  max,
  className,
  testId,
}: {
  /** Null when there is nothing to work a percentage out against. */
  value: number | null;
  onSave: (percent: number) => Promise<unknown>;
  label: string;
  max: number;
  className?: string;
  testId?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const cancelled = useRef(false);

  const commit = async () => {
    if (cancelled.current || busy) return;
    const trimmed = text.trim().replace(/%$/, "").trim();
    if (trimmed === "") {
      setEditing(false);
      return;
    }
    const percent = /^-?\d+(\.\d+)?$/.test(trimmed) ? Number.parseFloat(trimmed) : Number.NaN;
    if (!Number.isFinite(percent) || percent < -99 || percent > max) {
      toast.error("Enter the margin as a number, like 40 or 37.5");
      return;
    }
    if (percent === value) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onSave(percent);
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <span data-own-escape className={cn("relative inline-flex items-center", className)} onClick={(event) => event.stopPropagation()}>
        <input
          autoFocus
          inputMode="decimal"
          aria-label={label}
          data-testid={testId ? `${testId}-input` : undefined}
          value={text}
          // Read-only rather than switched off while it saves: a switched-off box loses the cursor, and then
          // Escape or Enter after a refused figure would go to whatever the box is sitting in instead.
          readOnly={busy}
          aria-busy={busy || undefined}
          onChange={(event) => setText(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelled.current = true;
              setEditing(false);
            }
          }}
          className="h-8 w-[72px] rounded-lg bg-white pl-2 pr-6 text-[13px] font-medium tabular-nums text-zinc-900 shadow-sm outline-none ring-2 ring-brand-500"
          style={{ fontSize: 13 }}
        />
        <span className="pointer-events-none absolute right-2 text-[13px] text-zinc-500">{busy ? <Spinner className="size-3.5 text-zinc-400" /> : "%"}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      aria-label={value == null ? `${label}. Set it` : `${label}: ${formatPercent(value)}. Change it`}
      data-testid={testId}
      onClick={(event) => {
        event.stopPropagation();
        cancelled.current = false;
        setText(value == null ? "" : String(value));
        setEditing(true);
      }}
      className={cn(
        "group/pct -mx-1.5 inline-flex h-8 items-center gap-1.5 rounded-lg px-1.5 text-[13px] font-medium tabular-nums text-zinc-900 transition-colors hover:bg-zinc-900/5",
        className,
      )}
    >
      {value == null ? "–" : formatPercent(value)}
      <Pencil className="size-3 shrink-0 text-zinc-400 opacity-0 transition-opacity group-hover/pct:opacity-100 group-focus-visible/pct:opacity-100 [@media(hover:none)]:opacity-60" />
    </button>
  );
}

/** Saves what the customer is being charged for a job. */
export function saveCharge(jobId: string, pence: number | null): Promise<unknown> {
  return api(`/api/admin/jobs/${jobId}`, { method: "PATCH", body: { customerPricePence: pence } });
}
