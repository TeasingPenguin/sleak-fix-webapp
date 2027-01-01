"use client";

import { Check, Eye, EyeOff, Handshake, RotateCcw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatPence, parsePounds, timeAgo } from "@/lib/format";
import { formatPercent, marginPercentOf, MAX_MARGIN_PERCENT, shownMarginPercent, withMargin } from "@/lib/money";
import { LIMITS, settingsSchema } from "@/lib/schemas";
import type { AdminJob, AdminQuoteDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";
import { MoneyEditor, PercentEditor } from "./charge-editor";

const tradeLabel = (quote: AdminQuoteDTO) => quote.tradesman?.businessName || quote.tradesman?.name || "this tradesman";

function saveFigure(quoteId: string, customerPricePence: number | null): Promise<unknown> {
  return api(`/api/admin/quotes/${quoteId}`, { method: "PATCH", body: { customerPricePence } });
}

/** `£80` or `−£20`: what is left for the admin once the tradesman has been paid. */
function Keep({ pence }: { pence: number }) {
  return (
    <span className={cn("font-medium tabular-nums", pence >= 0 ? "text-emerald-700" : "text-red-600")}>
      {pence < 0 ? "−" : ""}
      {formatPence(Math.abs(pence))}
    </span>
  );
}

/**
 * What the customer is shown for one price, on that price's card. The admin
 * can type the figure, or type the margin and let the figure follow. Either
 * way the customer's page has it within a few seconds.
 *
 * Once the price has been accepted this turns into the record of what was
 * agreed and who said yes, and can no longer be changed.
 */
export function CustomerPrice({ quote, job, marginPercent, now, refresh }: { quote: AdminQuoteDTO; job: AdminJob; marginPercent: number; now: number; refresh: () => unknown }) {
  const [resetting, setResetting] = useState(false);
  const cost = quote.costPence;

  if (quote.status === "accepted") {
    const agreed = quote.customerPricePence;
    return (
      <div className="mt-3 rounded-xl bg-white/70 px-3 py-2.5 ring-1 ring-inset ring-emerald-200" data-testid="customer-price" data-state="agreed">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
          <Handshake className="size-3.5" />
          {job.acceptedBy === "customer" ? "Accepted by the customer" : "Accepted by you for the customer"}
        </p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px] text-zinc-600">
          {agreed == null ? (
            <span>No figure was written down for this one.</span>
          ) : (
            <>
              <span className="text-xl font-semibold tabular-nums tracking-tight text-zinc-900" data-testid="agreed-price">
                {formatPence(agreed)}
              </span>
              <span>
                you keep <Keep pence={agreed - cost} />
              </span>
            </>
          )}
          {job.acceptedAt && <span className="text-zinc-400">· {timeAgo(job.acceptedAt, now)}</span>}
        </p>
      </div>
    );
  }

  if (quote.status !== "submitted" || quote.customerPricePence == null) return null;
  const price = quote.customerPricePence;
  const percent = shownMarginPercent(price, cost);
  const editable = job.status === "open" || job.status === "paused";
  const seen = job.showPrices && job.status === "open";

  return (
    <div className={cn("mt-3 rounded-xl px-3 py-2.5 ring-1 ring-inset", seen ? "bg-brand-50/70 ring-brand-200/80" : "bg-zinc-50 ring-zinc-200")} data-testid="customer-price" data-state={quote.customerPriceSet ? "set" : "default"}>
      <p className={cn("flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider", seen ? "text-brand-800" : "text-zinc-500")}>
        {seen ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
        {seen ? `The customer sees · Price ${quote.optionNumber}` : job.showPrices ? "For the customer · not showing while paused" : "For the customer · hidden from them"}
      </p>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
        {editable ? (
          <MoneyEditor
            size="lg"
            valuePence={price}
            allowEmpty={false}
            maxPence={LIMITS.chargeMaxPence}
            label={`What the customer sees for the price from ${tradeLabel(quote)}`}
            testId="customer-figure"
            onSave={async (pence) => {
              if (pence == null) return;
              // Anything the server won't take (under a pound, say) comes back as a message and the box stays open.
              await saveFigure(quote.id, pence);
              await refresh();
            }}
          />
        ) : (
          <span className="text-xl font-semibold tabular-nums tracking-tight text-zinc-900">{formatPence(price)}</span>
        )}
        <span className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-zinc-600">
          <span>Margin</span>
          {editable ? (
            <PercentEditor
              value={percent}
              max={MAX_MARGIN_PERCENT}
              label={`The margin on the price from ${tradeLabel(quote)}`}
              testId="customer-margin"
              onSave={async (next) => {
                await saveFigure(quote.id, withMargin(cost, next));
                await refresh();
              }}
            />
          ) : (
            <span className="font-medium tabular-nums text-zinc-900">{percent == null ? "–" : formatPercent(percent)}</span>
          )}
          <span className="text-zinc-400">·</span>
          <span>
            you keep <Keep pence={price - cost} />
          </span>
        </span>
      </div>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-zinc-500">
        {quote.customerPriceSet ? "Set by you." : quote.marginPercent !== marginPercent ? `On their own margin of ${formatPercent(quote.marginPercent)}.` : `On your usual margin of ${formatPercent(marginPercent)}.`}
        {quote.customerPriceSet && editable && (
          <button
            type="button"
            disabled={resetting}
            data-testid="customer-reset"
            onClick={async () => {
              setResetting(true);
              try {
                await saveFigure(quote.id, null);
                await refresh();
              } catch (error) {
                toast.error(errorMessage(error));
              } finally {
                setResetting(false);
              }
            }}
            className="inline-flex items-center gap-1 font-medium text-zinc-700 underline-offset-2 hover:text-zinc-900 hover:underline disabled:opacity-50"
          >
            <RotateCcw className="size-3" />
            Back to {formatPercent(quote.marginPercent)}
          </button>
        )}
      </p>
    </div>
  );
}

/**
 * The admin accepting a price for the customer, as if they had agreed it over
 * the phone. The figure can be changed here, because a phone call doesn't
 * always end on the number that was on the screen.
 */
export function AcceptDialog({ job, quote, busy, onClose, onAccept }: { job: AdminJob; quote: AdminQuoteDTO | null; busy: boolean; onClose: () => void; onAccept: (quote: AdminQuoteDTO, customerPricePence: number) => void }) {
  return (
    <Dialog open={quote !== null} onOpenChange={(open) => !open && onClose()} title="Accept this price for the customer" className="sm:max-w-md" sticky>
      {quote && <AcceptForm key={quote.id} job={job} quote={quote} busy={busy} onClose={onClose} onAccept={onAccept} />}
    </Dialog>
  );
}

function AcceptForm({ job, quote, busy, onClose, onAccept }: { job: AdminJob; quote: AdminQuoteDTO; busy: boolean; onClose: () => void; onAccept: (quote: AdminQuoteDTO, customerPricePence: number) => void }) {
  // A charge typed in before anything was agreed is what the customer was told, so it comes first.
  const start = job.customerPricePence ?? quote.customerPricePence ?? 0;
  const [text, setText] = useState(start % 100 === 0 ? String(start / 100) : (start / 100).toFixed(2));
  const [error, setError] = useState<string | undefined>();
  const typed = parsePounds(text.trim());
  const keep = typed == null ? null : typed - quote.costPence;
  const percent = typed == null ? null : marginPercentOf(typed, quote.costPence);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (typed == null || typed > LIMITS.chargeMaxPence) {
      setError("Enter what they've agreed to pay, like 280 or 280.50");
      return;
    }
    setError(undefined);
    onAccept(quote, typed);
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col" data-testid="accept-dialog">
      <DialogHeader title={`Accept the price from ${tradeLabel(quote)}?`} subtitle={`${job.ref} · ${job.title}`} />
      <div className="scroll-slim min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <p className="text-[13.5px] leading-relaxed text-zinc-600">
          Do this when the customer has agreed it with you. {job.showPrices && job.status === "open" ? "They can also accept it themselves on their own page." : ""}
          {job.showPrices ? " You can't tick the terms for them: their page asks them to confirm the price and the terms the next time they open it." : ""}
        </p>
        <TextField
          label="The customer pays"
          name="agreedPrice"
          inputMode="decimal"
          autoComplete="off"
          prefix="£"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
          error={error}
          data-testid="agreed-input"
          hint={
            keep == null ? (
              `${tradeLabel(quote)} is paid ${formatPence(quote.costPence)}.`
            ) : (
              <>
                {tradeLabel(quote)} is paid {formatPence(quote.costPence)}. You keep <Keep pence={keep} />
                {percent != null && ` (${formatPercent(percent)})`}.
              </>
            )
          }
        />
        <p className="text-[12.5px] leading-relaxed text-zinc-500">
          {quote.tradesman?.name.split(" ")[0] ?? "They"} gets the full address and is asked to confirm before it&apos;s booked in. Everyone else who priced it is told it went elsewhere.
          {job.showPrices ? " The customer's page shows this as the price agreed." : ""}
        </p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="confirm-accept">
          <Check className="size-4" />
          Accept for the customer
        </Button>
      </footer>
    </form>
  );
}

/** Changes the usual margin: what goes on top of every price that hasn't been given a figure of its own. */
export function MarginDialog({ open, marginPercent, onClose, onSaved }: { open: boolean; marginPercent: number; onClose: () => void; onSaved: () => unknown }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Usual margin" className="sm:max-w-sm" sticky>
      {open && <MarginForm marginPercent={marginPercent} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  );
}

function MarginForm({ marginPercent, onClose, onSaved }: { marginPercent: number; onClose: () => void; onSaved: () => unknown }) {
  const [text, setText] = useState(String(marginPercent));
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const typed = /^\d+(\.\d+)?$/.test(text.trim()) ? Number.parseFloat(text.trim()) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = settingsSchema.safeParse({ marginPercent: typed ?? Number.NaN });
    if (!parsed.success) {
      setError("Enter a percentage, like 40 or 37.5");
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/admin/settings", { method: "PUT", body: parsed.data });
      await onSaved();
      toast.success(`Usual margin set to ${formatPercent(parsed.data.marginPercent ?? 0)}`);
      onClose();
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col" data-testid="margin-dialog">
      <DialogHeader title="Usual margin" subtitle="What goes on top of a tradesman's price to make the customer's" />
      <div className="scroll-slim min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5">
        <TextField
          label="Margin"
          name="usualMargin"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
          error={error}
          data-testid="margin-input"
          suffix={<span className="pr-2 text-sm text-zinc-500">%</span>}
          hint={typed == null ? undefined : `A tradesman's £100 is shown to the customer as ${formatPence(withMargin(10000, typed))}.`}
        />
        <p className="text-[12.5px] leading-relaxed text-zinc-500">
          Every price you haven&apos;t given a figure of its own follows this straight away, on your screen and the customer&apos;s. Prices already agreed don&apos;t move. Customers only ever see the total.
        </p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="save-margin">
          Save
        </Button>
      </footer>
    </form>
  );
}

/** A margin of one tradesman's own: none for the business's own work, or anything else. Blank goes back to the usual one. */
export function TradeMarginDialog({ open, tradesman, usual, onClose, onSaved }: { open: boolean; tradesman: { id: string; name: string; teamMember: boolean; marginPercent: number | null }; usual: number; onClose: () => void; onSaved: () => unknown }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Team and margin" className="sm:max-w-sm" sticky>
      {open && <TradeMarginForm tradesman={tradesman} usual={usual} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  );
}

function TradeMarginForm({ tradesman, usual, onClose, onSaved }: { tradesman: { id: string; name: string; teamMember: boolean; marginPercent: number | null }; usual: number; onClose: () => void; onSaved: () => unknown }) {
  const [team, setTeam] = useState(tradesman.teamMember);
  const [text, setText] = useState(tradesman.marginPercent == null ? "" : String(tradesman.marginPercent));
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const blank = text.trim() === "";
  const typed = /^\d+(\.\d+)?$/.test(text.trim()) ? Number.parseFloat(text.trim()) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!blank && (typed == null || typed > MAX_MARGIN_PERCENT)) {
      setError("Enter a percentage, like 0 or 25, or leave it empty");
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      await api(`/api/admin/tradesmen/${tradesman.id}`, { method: "PATCH", body: { marginPercent: blank ? null : typed, ...(team !== tradesman.teamMember && { teamMember: team }) } });
      await onSaved();
      toast.success(team !== tradesman.teamMember ? (team ? "New awards go to Internal" : "New awards go to Subcontractors") : blank ? `${tradesman.name} is on the usual margin` : `${tradesman.name}'s margin set to ${formatPercent(typed ?? 0)}`);
      onClose();
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const shown = blank ? usual : typed;
  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col" data-testid="trade-margin-dialog">
      <DialogHeader title="Team and margin" subtitle={`What goes on top of ${tradesman.name}'s prices`} />
      <div className="scroll-slim min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5">
        <label className="block rounded-xl bg-zinc-50 p-3 text-sm font-medium">
          <input type="checkbox" className="mr-2" checked={team} onChange={e => setTeam(e.target.checked)} />
          Internal team member
          <span className="mt-1 block text-xs font-normal text-zinc-600">New awards go to Internal with no invoice or Stripe payout. Existing awards keep their pipeline.</span>
        </label>
        <TextField
          label="Margin"
          name="tradeMargin"
          inputMode="decimal"
          autoComplete="off"
          placeholder={`Usual (${formatPercent(usual)})`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
          error={error}
          data-testid="trade-margin-input"
          suffix={<span className="pr-2 text-sm text-zinc-500">%</span>}
          hint={shown == null ? undefined : `Their £100 is shown to the customer as ${formatPence(withMargin(10000, shown))}.`}
        />
        <p className="text-[12.5px] leading-relaxed text-zinc-500">
          Use 0 for your own work. Leave it empty to follow your usual margin. Their prices on open jobs follow it straight away; prices already agreed, or given a figure by you, don&apos;t move.
        </p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="save-trade-margin">
          Save
        </Button>
      </footer>
    </form>
  );
}
