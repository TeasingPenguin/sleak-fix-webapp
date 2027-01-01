"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { VAT_MODES, VAT_MODE_IDS, type VatMode } from "@/lib/categories";
import { ApiFailure, errorMessage } from "@/lib/client/api";
import { formatBudget, parsePounds, todayIso } from "@/lib/format";
import { fieldErrors, LIMITS, quoteSchema, type QuoteInput } from "@/lib/schemas";
import { SCOPE_MAX, TRADE_SCOPE_MATTERS } from "@/lib/scope";
import type { JobDTO, QuoteDTO } from "@/lib/types";
import { ScopeLists } from "./scope";
import { Button } from "../ui/button";
import { ChoiceChips, TextArea, TextField } from "../ui/field";

function penceToInput(pence: number): string {
  return pence % 100 === 0 ? String(pence / 100) : (pence / 100).toFixed(2);
}

/**
 * The price a tradesman sends for a job. Used by tradesmen themselves and by
 * the admin entering one on their behalf (who passes a tradesman picker in
 * as `before`).
 */
export function QuoteForm({
  draftKey, job,
  initial,
  now,
  submitLabel,
  onSubmit,
  onCancel,
  before,
  canSubmit = true,
  needsScope = true,
}: {
  draftKey?:string;
  job: Pick<JobDTO, "budgetMin" | "budgetMax" | "scope" | "scopeVersion">;
  initial?: QuoteDTO | null;
  now: number;
  submitLabel: string;
  onSubmit: (input: QuoteInput) => Promise<void>;
  onCancel?: () => void;
  before?: ReactNode;
  /** False while something outside the form (the tradesman picker) is incomplete. */
  canSubmit?: boolean;
  /** False for the admin, who may only have been given a figure. */
  needsScope?: boolean;
}) {
  // The customer's lists as they were when this opened. If they change, the form says so, and they have to be looked at again.
  const [saved] = useState(() => {
    try {
      return draftKey
        ? (JSON.parse(sessionStorage.getItem(draftKey) ?? "null") as Partial<
            Record<"scopeIn" | "scopeOut" | "amount" | "note" | "duration" | "startDate" | "validUntil", string> & { materials: boolean; vatMode: VatMode }
          >)
        : null;
    } catch {
      return null;
    }
  });
  const [askedVersion, setAskedVersion] = useState(job.scopeVersion);
  const [scopeIn, setScopeIn] = useState(saved?.scopeIn ?? initial?.scope.included ?? "");
  const [scopeOut, setScopeOut] = useState(saved?.scopeOut ?? initial?.scope.excluded ?? "");
  const changed = askedVersion !== job.scopeVersion;
  const [amount, setAmount] = useState(saved?.amount ?? (initial ? penceToInput(initial.amountPence) : ""));
  const [vatMode, setVatMode] = useState<VatMode>(saved?.vatMode ?? initial?.vatMode ?? "none");
  const [materials, setMaterials] = useState(saved?.materials ?? initial?.includesMaterials ?? true);
  const [startDate, setStartDate] = useState(saved?.startDate ?? initial?.startDate ?? "");
  const [validUntil, setValidUntil] = useState(saved?.validUntil ?? initial?.validUntil ?? "");
  const [duration, setDuration] = useState(saved?.duration ?? initial?.durationText ?? "");
  const [note, setNote] = useState(saved?.note ?? initial?.note ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (draftKey)
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({ amount, vatMode, scopeIn, scopeOut, materials, startDate, duration, note, validUntil }));
      } catch {}
  }, [draftKey, amount, vatMode, scopeIn, scopeOut, materials, startDate, duration, note, validUntil]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const pence = parsePounds(amount);
    const parsed = quoteSchema.safeParse({
      amountPence: pence ?? Number.NaN,
      vatMode,
      includesMaterials: materials,
      startDate: startDate || null,
      validUntil: validUntil || undefined,
      durationText: duration,
      note,
      scopeIn,
      scopeOut,
      askedVersion,
    });
    // Everything that needs putting right is shown at once, not one thing at a time.
    const found: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);
    if (pence === null) found.amountPence = amount.trim() ? "Enter the price as a number, like 180 or 180.50" : "Enter your price";
    if (needsScope && !scopeIn.trim()) found.scopeIn = "Say what your price includes";
    if (!parsed.success || Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await onSubmit(parsed.data);
      if (draftKey)
        try {
          sessionStorage.removeItem(draftKey);
        } catch {}
    } catch (error) {
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else setFormError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4" data-testid="quote-form">
      {before}
      {draftKey&&<div className="flex flex-wrap gap-2 text-xs text-zinc-600"><span>Draft saved in this tab</span>
      <button type="button" className="underline" onClick={()=>{try{sessionStorage.setItem("scope:"+draftKey.split(":")[0],JSON.stringify([scopeIn,scopeOut]))}catch{}}}>Save scope template</button>
      <button type="button" className="underline" onClick={()=>{try{const data=sessionStorage.getItem("scope:"+draftKey.split(":")[0]);if(data){const [a,b]=JSON.parse(data);setScopeIn(a);setScopeOut(b)}else setFormError("Save a scope in this tab first.")}catch{}}}>Use template</button></div>}
      <ScopeLists scope={job.scope} included="The customer wants included" excluded="The customer wants left out" className="" testId="quote-asked" />
      {changed && (
        <div className="rounded-xl bg-amber-50 px-3.5 py-3 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-300" role="alert" data-testid="asked-changed">
          The customer has just changed what they want. Check their lists above and your price.
          <Button variant="secondary" size="sm" className="mt-2 h-9 px-3.5" onClick={() => setAskedVersion(job.scopeVersion)} data-testid="asked-checked">
            I&apos;ve checked it
          </Button>
        </div>
      )}
      <TextField
        label="Your best price"
        name="amount"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        error={errors.amountPence}
        hint={`The customer's budget: ${formatBudget(job.budgetMin, job.budgetMax).toLowerCase()}`}
        prefix={<span className="text-lg font-semibold text-zinc-900">£</span>}
        inputClassName="h-14 !pl-9 text-2xl font-semibold tabular-nums tracking-tight"
      />

      <ChoiceChips<VatMode> label="VAT" size="sm" value={vatMode} onChange={(v) => v && setVatMode(v)} options={VAT_MODE_IDS.map((id) => ({ value: id, label: VAT_MODES[id].label }))} />

      <label className="relative flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-zinc-50 px-3.5 py-3 ring-1 ring-inset ring-zinc-200">
        <span>
          <span className="block text-[13.5px] font-medium text-zinc-900">Price includes materials</span>
          <span className="block text-xs text-zinc-500">Turn off if parts and materials are extra</span>
        </span>
        <input type="checkbox" role="switch" checked={materials} onChange={(event) => setMaterials(event.target.checked)} className="peer sr-only" />
        <span className="relative h-6 w-11 shrink-0 rounded-full bg-zinc-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-emerald-500 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-2" />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <TextField label="Earliest start" optional type="date" name="startDate" min={todayIso(now)} value={startDate} onChange={(event) => setStartDate(event.target.value)} error={errors.startDate} />
        <TextField label="Price valid until" type="date" optional name="validUntil" min={todayIso(now)} value={validUntil} onChange={event=>setValidUntil(event.target.value)} error={errors.validUntil}/>
        <TextField label="How long" optional name="duration" placeholder="Half a day" maxLength={60} value={duration} onChange={(event) => setDuration(event.target.value)} error={errors.durationText} />
      </div>

      <div className="space-y-3 rounded-2xl bg-zinc-50 p-3.5 ring-1 ring-inset ring-zinc-200" data-testid="quote-scope">
        <div>
          <p className="text-[14px] font-semibold text-zinc-900">Proposed scope of works</p>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-600">{TRADE_SCOPE_MATTERS}</p>
        </div>
        <TextArea
          label="What's included"
          optional={!needsScope}
          name="scopeIn"
          rows={4}
          maxLength={SCOPE_MAX}
          placeholder={"e.g. Remove the old tap\nSupply and fit the new one\nTest it and clear up"}
          value={scopeIn}
          onChange={(event) => setScopeIn(event.target.value)}
          error={errors.scopeIn}
        />
        <TextArea
          label="What's not included"
          optional
          name="scopeOut"
          rows={3}
          maxLength={SCOPE_MAX}
          placeholder={"e.g. Replacing pipework\nTiling or decorating"}
          value={scopeOut}
          onChange={(event) => setScopeOut(event.target.value)}
          error={errors.scopeOut}
          hint="Please fill this in too. It helps avoid disputes. Leave out prices, names and contact details."
        />
      </div>

      <TextArea
        label="Anything to add"
        optional
        name="note"
        rows={3}
        maxLength={LIMITS.note}
        placeholder="A note for the office. The customer doesn't see this."
        value={note}
        onChange={(event) => setNote(event.target.value)}
        error={errors.note}
      />

      {formError && (
        <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
          {formError}
        </p>
      )}

      <div className="flex gap-2">
        {onCancel && (
          <Button variant="ghost" size="lg" onClick={onCancel} className="flex-none">
            Cancel
          </Button>
        )}
        <Button type="submit" variant="brand" size="lg" loading={busy} disabled={!canSubmit || changed} className="flex-1" data-testid="quote-submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
