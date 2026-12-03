"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { settingsSchema } from "@/lib/schemas";
import { percentWords, type PayTerms } from "@/lib/terms";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";

const number = (text: string): number => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number.parseFloat(text.trim()) : Number.NaN);

/**
 * How long customers have to pay, and what paying late costs a private
 * customer. These are quoted in the boxes customers tick, so a change only
 * ever applies to prices accepted from then on: each agreement keeps the
 * figures it was made with.
 */
export function PayTermsDialog({ open, terms, onClose, onSaved }: { open: boolean; terms: PayTerms; onClose: () => void; onSaved: () => unknown }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Payment terms" className="sm:max-w-md" sticky>
      {open && <PayTermsForm terms={terms} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  );
}

function PayTermsForm({ terms, onClose, onSaved }: { terms: PayTerms; onClose: () => void; onSaved: () => unknown }) {
  const [days, setDays] = useState(String(terms.paymentDays));
  const [household, setHousehold] = useState(String(terms.householdPercent));
  const [base, setBase] = useState(String(terms.basePercent));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = settingsSchema.safeParse({ paymentDays: number(days), householdPercent: number(household), basePercent: number(base) });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api("/api/admin/settings", { method: "PUT", body: parsed.data });
      await onSaved();
      toast.success("Payment terms saved");
      onClose();
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const both = number(household) + number(base);
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate data-testid="pay-terms-dialog">
      <DialogHeader title="Payment terms" subtitle="What customers are told when they accept a price" />
      <div className="scroll-slim min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <TextField label="Days to pay, after the work is finished" name="paymentDays" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} error={errors.paymentDays} hint="Customers are asked to pay on their page when the job is completed." />
        <TextField
          label="Late interest for private customers, above the base rate"
          name="householdPercent"
          inputMode="decimal"
          suffix={<span className="pr-2 text-sm text-zinc-500">%</span>}
          value={household}
          onChange={(e) => setHousehold(e.target.value)}
          error={errors.householdPercent}
          hint={Number.isFinite(both) ? `That makes ${percentWords(both)} a year today. Keep it modest: a charge out of proportion to being paid late can't be enforced.` : "A percentage a year, like 4."}
        />
        <TextField
          label="Bank of England base rate"
          name="basePercent"
          inputMode="decimal"
          suffix={<span className="pr-2 text-sm text-zinc-500">%</span>}
          value={base}
          onChange={(e) => setBase(e.target.value)}
          error={errors.basePercent}
          hint="Change this when the Bank changes it. Businesses are charged 8% above the rate as it stood on the last 30 June or 31 December, which the app works out from the changes you make here."
        />
        <p className="text-[12.5px] leading-relaxed text-zinc-500">Nothing is ever added to a bill by itself. When a job is overdue you are shown what could be added, and you choose.</p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="pay-terms-save">
          Save
        </Button>
      </footer>
    </form>
  );
}
