"use client";

import { Check, LoaderCircle, MapPin, Search } from "lucide-react";
import { useId, useState } from "react";
import { BUDGET_PRESETS, CATEGORY_LIST, TIMEFRAME_LIST, type CategoryId, type TimeframeId } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { normalisePostcode } from "@/lib/format";
import type { PostcodeResult } from "@/lib/types";
import { Button } from "../ui/button";
import { CategoryIcon } from "./category-icon";

/** The fields of a job as a form holds them: text as typed, numbers possibly blank. */
export type JobFormValues = {
  title: string;
  description: string;
  category: CategoryId | null;
  timeframe: TimeframeId | null;
  /** A preset id, "custom", "unsure" or "" for not chosen yet. */
  budgetChoice: string;
  budgetMin: string;
  budgetMax: string;
  propertyType: string | null;
  customerType: string | null;
  accessNotes: string;
  scopeIn: string;
  scopeOut: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  preferredContact: string | null;
  addressLine: string;
  postcode: string;
  town: string;
  areaLabel: string;
  lat: number | null;
  lng: number | null;
};

export const EMPTY_JOB: JobFormValues = {
  title: "",
  description: "",
  category: null,
  timeframe: null,
  budgetChoice: "",
  budgetMin: "",
  budgetMax: "",
  propertyType: null,
  customerType: null,
  accessNotes: "",
  scopeIn: "",
  scopeOut: "",
  customerName: "",
  customerPhone: "",
  customerEmail: "",
  preferredContact: null,
  addressLine: "",
  postcode: "",
  town: "",
  areaLabel: "",
  lat: null,
  lng: null,
};

/** Turns the budget part of a form into the two numbers the API stores. */
export function budgetOf(values: Pick<JobFormValues, "budgetChoice" | "budgetMin" | "budgetMax">): { budgetMin: number | null; budgetMax: number | null } {
  if (values.budgetChoice === "custom") {
    const parse = (text: string) => {
      const n = Number(text.replace(/[£,\s]/g, ""));
      return text.trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
    };
    return { budgetMin: parse(values.budgetMin), budgetMax: parse(values.budgetMax) };
  }
  const preset = BUDGET_PRESETS.find((p) => p.id === values.budgetChoice);
  return preset ? { budgetMin: preset.min, budgetMax: preset.max } : { budgetMin: null, budgetMax: null };
}

/** The reverse: which budget choice matches a stored pair of numbers. */
export function budgetChoiceFor(min: number | null, max: number | null): Pick<JobFormValues, "budgetChoice" | "budgetMin" | "budgetMax"> {
  if (min === null && max === null) return { budgetChoice: "unsure", budgetMin: "", budgetMax: "" };
  const preset = BUDGET_PRESETS.find((p) => p.min === min && p.max === max);
  if (preset) return { budgetChoice: preset.id, budgetMin: "", budgetMax: "" };
  return { budgetChoice: "custom", budgetMin: min === null ? "" : String(min), budgetMax: max === null ? "" : String(max) };
}

export function CategoryPicker({ value, onChange, error }: { value: CategoryId | null; onChange: (value: CategoryId) => void; error?: string }) {
  return (
    <div>
      <div role="radiogroup" aria-label="Type of work" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {CATEGORY_LIST.map((category) => {
          const selected = category.id === value;
          return (
            <button
              key={category.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`category-${category.id}`}
              onClick={() => onChange(category.id)}
              className={cn(
                "relative flex items-center gap-2.5 rounded-2xl p-2.5 text-left ring-1 ring-inset transition-all duration-150",
                selected ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-800 ring-zinc-200 hover:ring-zinc-300",
              )}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-xl" style={selected ? { backgroundColor: "rgb(255 255 255 / 0.14)", color: "#fff" } : { backgroundColor: category.tint, color: category.color }}>
                <CategoryIcon category={category.id} className="size-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold leading-tight">{category.short}</span>
                <span className={cn("block truncate text-[11.5px] leading-tight", selected ? "text-white/60" : "text-zinc-500")}>{category.hint}</span>
              </span>
              {selected && <Check className="absolute right-2 top-2 size-3.5 text-brand-400" strokeWidth={3} />}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export function TimeframePicker({ value, onChange, error }: { value: TimeframeId | null; onChange: (value: TimeframeId) => void; error?: string }) {
  return (
    <div>
      <div role="radiogroup" aria-label="How soon" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TIMEFRAME_LIST.map((t) => {
          const selected = t.id === value;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`timeframe-${t.id}`}
              onClick={() => onChange(t.id)}
              className={cn(
                "rounded-2xl px-3 py-2.5 text-left ring-1 ring-inset transition-all duration-150",
                selected ? (t.id === "emergency" ? "bg-red-600 text-white ring-red-600" : "bg-zinc-900 text-white ring-zinc-900") : "bg-white text-zinc-800 ring-zinc-200 hover:ring-zinc-300",
              )}
            >
              <span className="block text-[13.5px] font-semibold leading-tight">{t.label}</span>
              <span className={cn("block text-[11.5px] leading-tight", selected ? "text-white/70" : "text-zinc-500")}>{t.hint}</span>
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export function BudgetPicker({
  values,
  onChange,
  error,
}: {
  values: Pick<JobFormValues, "budgetChoice" | "budgetMin" | "budgetMax">;
  onChange: (change: Partial<JobFormValues>) => void;
  error?: string;
}) {
  const id = useId();
  const chip = (selected: boolean) =>
    cn("h-10 rounded-full px-3.5 text-[13.5px] font-medium ring-1 ring-inset transition-colors", selected ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:ring-zinc-300");
  const options = [...BUDGET_PRESETS.map((p) => ({ id: p.id, label: p.label })), { id: "custom", label: "Set my own" }, { id: "unsure", label: "Not sure" }];
  return (
    <div>
      <div role="radiogroup" aria-label="Budget" className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button key={option.id} type="button" role="radio" aria-checked={values.budgetChoice === option.id} data-testid={`budget-${option.id}`} onClick={() => onChange({ budgetChoice: option.id })} className={chip(values.budgetChoice === option.id)}>
            {option.label}
          </button>
        ))}
      </div>
      {values.budgetChoice === "custom" && (
        <div className="mt-3 flex items-center gap-2">
          {(["budgetMin", "budgetMax"] as const).map((field, index) => (
            <label key={field} className="relative flex-1" htmlFor={`${id}-${field}`}>
              <span className="sr-only">{index === 0 ? "From, in pounds" : "Up to, in pounds"}</span>
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-zinc-500">£</span>
              <input
                id={`${id}-${field}`}
                inputMode="numeric"
                placeholder={index === 0 ? "From" : "Up to"}
                value={values[field]}
                onChange={(event) => onChange({ [field]: event.target.value.replace(/[^\d]/g, "").slice(0, 7) })}
                className="h-11 w-full rounded-xl bg-white pl-7 pr-3 text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </label>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Finds a postcode and reports where it is. `geoUrl` is the lookup endpoint
 * for whoever is filling in the form (`/api/admin/geo`, `/api/c/<token>/geo`).
 * If the lookup service is down the caller is told, so it can fall back to
 * placing the pin by hand.
 */
export function PostcodeLookup({
  geoUrl,
  value,
  onChange,
  onFound,
  onUnavailable,
  found,
  error,
  label = "Postcode",
}: {
  geoUrl: string;
  value: string;
  onChange: (value: string) => void;
  onFound: (result: PostcodeResult) => void;
  onUnavailable?: () => void;
  /** The place the current postcode resolved to, shown as confirmation. */
  found: string | null;
  error?: string;
  label?: string;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const lookup = async () => {
    const postcode = normalisePostcode(value);
    if (!postcode) {
      setProblem(value.trim() ? "That doesn't look like a UK postcode" : "Enter a postcode");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const result = await api<PostcodeResult>(`${geoUrl}?postcode=${encodeURIComponent(postcode)}`);
      onChange(result.postcode);
      onFound(result);
    } catch (err) {
      setProblem(errorMessage(err));
      if (err instanceof ApiFailure && err.status === 503) onUnavailable?.();
    } finally {
      setBusy(false);
    }
  };

  const message = problem ?? error;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-zinc-800">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          name="postcode"
          autoComplete="postal-code"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="e.g. FY1 4BJ"
          value={value}
          aria-invalid={Boolean(message)}
          onChange={(event) => {
            onChange(event.target.value.toUpperCase().slice(0, 10));
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void lookup();
            }
          }}
          onBlur={() => {
            // Typed a full postcode and tabbed away without pressing Find: do it for them.
            if (!found && normalisePostcode(value) && !busy) void lookup();
          }}
          className="h-11 min-w-0 flex-1 rounded-xl bg-white px-3.5 font-medium uppercase tracking-wide text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-brand-500 aria-[invalid=true]:ring-red-400"
        />
        <Button variant="secondary" onClick={() => void lookup()} disabled={busy} className="h-11 shrink-0" data-testid="postcode-find">
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Search className="size-4" />}
          Find
        </Button>
      </div>
      {message ? (
        <p role="alert" className="text-xs text-red-600">
          {message}
        </p>
      ) : found ? (
        <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-700" data-testid="postcode-found">
          <MapPin className="size-3.5" />
          {found}
        </p>
      ) : null}
    </div>
  );
}
