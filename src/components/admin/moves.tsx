"use client";

import { Banknote, Check, CircleAlert, ShieldAlert, ShieldCheck, Trophy } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { QuoteTerms } from "@/components/job/quote-summary";
import { SentInvoice } from "./sent-invoice";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useLatest } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { formatDate, formatPence, todayIso } from "@/lib/format";
import { invoiceTotals } from "@/lib/money";
import { movableOf } from "@/lib/movable";
import { checkMove, stageOf, STAGES, type StageId } from "@/lib/stages";
import type { AdminJob, QuoteDTO, TradePaymentView } from "@/lib/types";
import { Button } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";
import { TickBox } from "../ui/tick";

export { movableOf };

export const winnerOf = (job: AdminJob): QuoteDTO | undefined => (job.awardedQuoteId ? job.quotes.find((q) => q.id === job.awardedQuoteId) : undefined);

export const tradeLabel = (quote: QuoteDTO | undefined): string => quote?.tradesman?.businessName || quote?.tradesman?.name || "Tradesman";

/** What the tradesman is to be paid for a job, in pence: from the invoice once there is one, from the accepted price until then. */
export function costOf(job: AdminJob): number | null {
  if (job.teamJob || job.internal) return 0;
  if (job.invoice) return job.invoice.totalPence;
  const winner = winnerOf(job);
  return winner ? invoiceTotals(winner.amountPence, winner.vatMode).totalPence : null;
}

type Ask = { kind: "winner" | "payment"; job: AdminJob; to: StageId; quoteId?: string };

/**
 * Moves jobs between stages for the board, the sheet and the job window.
 *
 * It runs the stage rules first. A move that needs nothing is sent straight
 * away and shown at once (the card is in its new column before the server has
 * answered, and goes back if the server says no). A move that needs a
 * decision, whose price to accept or how a payment was made, opens the dialog
 * that asks, and is only sent once that is answered.
 */
export function useJobMover(jobs: AdminJob[], refresh: () => unknown) {
  const [placed, setPlaced] = useState<Record<string, StageId>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [sending, setSending] = useState(false);
  const latest = useLatest(jobs);

  const stageFor = useCallback((job: AdminJob): StageId => placed[job.id] ?? stageOf(job), [placed]);

  /** Sends a move, showing the job in its new stage straight away and putting it back if the server refuses. */
  const perform = useCallback(
    async (job: AdminJob, to: StageId, extra: { quoteId?: string; payment?: PaymentSent } = {}): Promise<boolean> => {
      setPlaced((p) => ({ ...p, [job.id]: to }));
      try {
        await api(`/api/admin/jobs/${job.id}/move`, { body: { to, ...extra } });
        await refresh();
        return true;
      } catch (error) {
        toast.error(errorMessage(error));
        void refresh();
        return false;
      } finally {
        setPlaced((p) => {
          const next = { ...p };
          delete next[job.id];
          return next;
        });
      }
    },
    [refresh],
  );

  const send = useCallback(
    async (job: AdminJob, to: StageId, extra: { quoteId?: string; payment?: PaymentSent } = {}, undoable = false): Promise<boolean> => {
      const from = stageOf(job);
      const ok = await perform(job, to, extra);
      if (!ok) return false;
      toast.success(`${job.ref} moved to ${STAGES[to].label}`, {
        action: undoable
          ? {
              label: "Undo",
              onClick: () => {
                const now = latest.current.find((j) => j.id === job.id);
                // Only offered for moves that can be walked straight back.
                if (now && checkMove(movableOf(now), from).kind === "ok") void perform(now, from).then((undone) => undone && toast.success(`${job.ref} put back in ${STAGES[from].label}`));
                else toast.error("That one can't be undone from here. Move it back by hand.");
              },
            }
          : undefined,
      });
      return true;
    },
    [perform, latest],
  );

  /** Asks for a job to be moved. Returns what the rules said, so the caller can react (the board springs a refused card back). */
  const move = useCallback(
    (job: AdminJob, to: StageId) => {
      const check = checkMove(movableOf(job), to);
      if (check.kind === "blocked") toast.error(check.reason);
      else if (check.kind === "needs_winner") setAsk({ kind: "winner", job, to });
      else if (check.kind === "needs_payment") setAsk({ kind: "payment", job, to });
      else if (check.kind === "ok") void send(job, to, {}, true);
      return check;
    },
    [send],
  );

  const dialogs = (
    <>
      <AwardDialog
        ask={ask?.kind === "winner" ? ask : null}
        busy={sending}
        onClose={() => setAsk(null)}
        onChoose={async (quoteId) => {
          if (!ask) return;
          setSending(true);
          const ok = await send(ask.job, ask.to, { quoteId });
          setSending(false);
          if (ok) setAsk(null);
        }}
      />
      <PaymentDialog
        ask={ask?.kind === "payment" ? ask : null}
        busy={sending}
        onClose={() => setAsk(null)}
        onPay={async (payment) => {
          if (!ask) return;
          setSending(true);
          const ok = await send(ask.job, ask.to, { payment });
          setSending(false);
          if (ok) setAsk(null);
        }}
      />
    </>
  );

  const moving = useCallback((id: string) => id in placed, [placed]);
  return { move, stageFor, dialogs, moving };
}

/* ------------------------------ who gets the job? ------------------------------ */

function AwardDialog({ ask, busy, onClose, onChoose }: { ask: Ask | null; busy: boolean; onClose: () => void; onChoose: (quoteId: string) => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const job = ask?.job;
  const live = (job?.quotes ?? []).filter((q) => q.status === "submitted").sort((a, b) => a.amountPence - b.amountPence);

  return (
    <Dialog open={ask !== null} onOpenChange={(open) => !open && onClose()} title="Who gets the job?" className="sm:max-w-md">
      {ask && job && (
        <div data-testid="award-dialog" className="flex min-h-0 flex-1 flex-col">
          <DialogHeader title={`Who gets ${job.ref}?`} subtitle={`${job.title}. Pick a price to accept and it moves to ${STAGES[ask.to].label}.`} />
          <ul className="scroll-slim min-h-0 flex-1 space-y-2 overflow-y-auto p-4 sm:p-5">
            {live.map((quote, index) => (
              <li key={quote.id}>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="award-option"
                  onClick={() => {
                    setChosen(quote.id);
                    onChoose(quote.id);
                  }}
                  className={cn(
                    "group w-full rounded-2xl bg-white p-4 text-left ring-1 ring-inset ring-zinc-200 transition-[box-shadow,transform] duration-150 hover:shadow-float hover:ring-zinc-300 active:scale-[0.99] disabled:opacity-60",
                    chosen === quote.id && busy && "ring-2 ring-brand-500",
                  )}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-[14.5px] font-semibold text-zinc-900">{tradeLabel(quote)}</span>
                      {quote.tradesman?.businessName && <span className="block truncate text-[12.5px] text-zinc-500">{quote.tradesman.name}</span>}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-xl font-semibold tabular-nums leading-none tracking-tight text-zinc-900">{formatPence(quote.amountPence)}</span>
                      {index === 0 && live.length > 1 && <span className="mt-1 block text-[11.5px] font-medium text-brand-700">Lowest</span>}
                    </span>
                  </span>
                  <QuoteTerms quote={quote} className="mt-2.5" />
                  {(job.customerPricePence ?? quote.customerPricePence) != null && (
                    <span className="mt-2 block text-[12.5px] text-zinc-600" data-testid="award-customer-price">
                      The customer pays <span className="font-semibold tabular-nums text-zinc-900">{formatPence((job.customerPricePence ?? quote.customerPricePence) as number)}</span>
                    </span>
                  )}
                  <span className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[13px] font-medium text-white transition-colors group-hover:bg-zinc-800">
                    <Trophy className="size-3.5" />
                    Award to {quote.tradesman?.name.split(" ")[0] ?? "them"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="shrink-0 border-t border-zinc-100 px-5 py-3 text-[12.5px] leading-relaxed text-zinc-500">
            Do this when the customer has agreed the price with you. The tradesman gets the full address straight away and is asked to confirm. Everyone else who priced it is told it went elsewhere.
          </p>
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------ recording a payment ------------------------------ */

/** What is sent when a tradesman's payment is recorded. */
export type PaymentSent = { paidOn?: string; ref: string; withoutPhotos?: boolean };

/**
 * Whether the tradesman's before and after photos are in, shown wherever
 * their payment is recorded. They were told at booking that they aren't paid
 * without both, so when one is missing the admin has to tick that they are
 * paying anyway. The rule is theirs to waive, never to forget.
 */
export function PhotosCheck({ photos, anyway, onAnyway }: { photos: { before: number; after: number }; anyway: boolean; onAnyway: (on: boolean) => void }) {
  if (photos.before > 0 && photos.after > 0) {
    return (
      <p className="flex items-center gap-1.5 text-[12.5px] text-emerald-700" data-testid="photos-check" data-in="true">
        <ShieldCheck className="size-3.5 shrink-0" />
        Before and after photos are in ({photos.before} and {photos.after}).
      </p>
    );
  }
  const missing = photos.before === 0 && photos.after === 0 ? "before or after photos" : photos.before === 0 ? "before photos" : "after photos";
  return (
    <div className="space-y-2.5 rounded-2xl bg-amber-50 p-3.5 ring-1 ring-inset ring-amber-200/70" data-testid="photos-check" data-in="false">
      <p className="flex gap-2 text-[13px] leading-relaxed text-amber-950">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <span>There are no {missing} for this job yet. They were told when they booked it in that they aren&apos;t paid without both.</span>
      </p>
      <TickBox testId="pay-anyway" checked={anyway} onChange={onAnyway}>
        Pay anyway, without the photos
      </TickBox>
    </div>
  );
}

/** What to pay, where to send it and whether those details can be trusted yet. Shown wherever a payment is recorded. */
export function PayTo({ tradesmanId, className }: { tradesmanId: string; className?: string }) {
  const { data, error, isLoading } = useSWR<TradePaymentView, ApiFailure>(`/api/admin/tradesmen/${tradesmanId}/payment`, (url: string) => api(url), { revalidateOnFocus: false });
  if (isLoading) return <div className={cn("skeleton h-[104px] rounded-2xl", className)} aria-hidden="true" />;
  if (error || !data) return null;
  const bank = data.bank;

  if (!bank) {
    return (
      <div className={cn("flex gap-2.5 rounded-2xl bg-amber-50 p-3.5 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70", className)} data-testid="pay-to" data-bank="none">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <span>
          No bank details on file for {data.profile.businessName || data.profile.name}. Ask them for these, or add them yourself under <strong className="font-semibold">Tradesmen</strong>.
        </span>
      </div>
    );
  }

  const checked = bank.checkedAt !== null;
  return (
    <div className={cn("rounded-2xl bg-zinc-50 p-3.5 ring-1 ring-inset ring-zinc-200", className)} data-testid="pay-to" data-bank={checked ? "checked" : "unchecked"}>
      <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Pay to</p>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 text-[13.5px]">
        <dt className="text-zinc-500">Name</dt>
        <dd className="min-w-0 truncate font-medium text-zinc-900">{bank.accountName}</dd>
        <CopyButton text={bank.accountName} variant="ghost" size="icon-sm" aria-label="Copy the account name" />
        <dt className="text-zinc-500">Sort code</dt>
        <dd className="font-mono font-medium tabular-nums text-zinc-900">{bank.sortCode}</dd>
        <CopyButton text={bank.sortCode.replace(/-/g, "")} variant="ghost" size="icon-sm" aria-label="Copy the sort code" />
        <dt className="text-zinc-500">Account</dt>
        <dd className="font-mono font-medium tabular-nums text-zinc-900" data-testid="pay-account">
          {bank.accountNumber}
        </dd>
        <CopyButton text={bank.accountNumber} variant="ghost" size="icon-sm" aria-label="Copy the account number" />
      </dl>
      {checked ? (
        <p className="mt-2.5 flex items-center gap-1.5 text-[12.5px] text-emerald-700">
          <ShieldCheck className="size-3.5 shrink-0" />
          Checked {formatDate(bank.checkedAt as number)}
        </p>
      ) : (
        <p className="mt-2.5 flex gap-1.5 rounded-xl bg-amber-100/70 px-2.5 py-2 text-[12.5px] leading-relaxed text-amber-950">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <span>
            {bank.updatedBy === "tradesman" ? "They entered" : "These were entered"} these on {formatDate(bank.updatedAt)} and you haven&apos;t checked them yet. Ring them on a number you already have before sending money.
          </span>
        </p>
      )}
    </div>
  );
}

function PaymentDialog({ ask, busy, onClose, onPay }: { ask: Ask | null; busy: boolean; onClose: () => void; onPay: (payment: PaymentSent) => void }) {
  return (
    <Dialog open={ask !== null} onOpenChange={(open) => !open && onClose()} title="Record a payment" className="sm:max-w-md" sticky>
      {ask && <PaymentForm key={ask.job.id} job={ask.job} busy={busy} onClose={onClose} onPay={onPay} />}
    </Dialog>
  );
}

function PaymentForm({ job, busy, onClose, onPay }: { job: AdminJob; busy: boolean; onClose: () => void; onPay: (payment: PaymentSent) => void }) {
  const winner = winnerOf(job);
  const total = costOf(job) ?? 0;
  const [ref, setRef] = useState(job.ref);
  const [paidOn, setPaidOn] = useState(() => todayIso(Date.now()));
  const [today] = useState(() => todayIso(Date.now()));
  const [anyway, setAnyway] = useState(false);
  // Before there is an invoice (a job dragged straight to Paid) the job's own photos are what there is to count.
  const photos = job.invoice?.photos ?? { before: job.workPhotos.filter((p) => p.phase === "before").length, after: job.workPhotos.filter((p) => p.phase === "after").length };
  const photosIn = photos.before > 0 && photos.after > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!photosIn && !anyway) return;
    onPay({ paidOn: paidOn || today, ref: ref.trim(), ...(photosIn ? {} : { withoutPhotos: true }) });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" data-testid="payment-dialog" noValidate>
      <DialogHeader title={`Pay ${tradeLabel(winner)}`} subtitle={`${job.ref} · ${job.title}`} />
      <div className="scroll-slim min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Amount</p>
            <p className="text-[32px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900" data-testid="payment-amount">
              {formatPence(total)}
            </p>
          </div>
          {winner && winner.vatMode !== "none" && (
            <p className="text-right text-[12.5px] leading-snug text-zinc-500">
              {formatPence(winner.amountPence)} {winner.vatMode === "plus" ? "plus VAT" : "including VAT"}
            </p>
          )}
        </div>

        {job.invoice && <SentInvoice invoice={job.invoice} />}
        {winner?.tradesman && <PayTo tradesmanId={winner.tradesman.id} />}
        <PhotosCheck photos={photos} anyway={anyway} onAnyway={setAnyway} />

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Reference" name="paymentRef" autoComplete="off" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} hint="What shows on the bank transfer" />
          <TextField label="Paid on" name="paidOn" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </div>

        <p className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-500">
          <Banknote className="mt-0.5 size-4 shrink-0 text-zinc-400" />
          This doesn&apos;t send any money. Pay them from your bank as usual, then record it here so you both have it written down.
        </p>
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!photosIn && !anyway} data-testid="confirm-payment">
          <Check className="size-4" />
          Mark as paid
        </Button>
      </footer>
    </form>
  );
}
