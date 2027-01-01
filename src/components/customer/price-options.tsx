"use client";
import { JobChat } from "@/components/inbox";

import { CalendarDays, Check, CircleCheckBig, Hourglass, Package, Tag } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { BRAND } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDay, formatIsoDay, formatPence } from "@/lib/format";
import type { CustomerJob, PriceOption } from "@/lib/types";
import { CustomerCancelCard } from "../job/cancel";
import { ReviewCard } from "../job/reviews";
import { hasTrust, TrustRow } from "../job/trust";
import { ScopeLists } from "../job/scope";
import { StartDate } from "../job/start-date";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { CancelSteps } from "./cancel-steps";
import { AgreeBlock, beside, ConfirmTerms, NOTHING_TICKED, PayCard, readyToAgree, type Agreeing } from "./agree";

function Bit({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-zinc-400">{icon}</span>
      {children}
    </span>
  );
}

/** What comes with a price: when the work could start, how long it takes and whether materials are in it. */
function Terms({ option, className }: { option: PriceOption; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-zinc-600", className)}>
      {option.startDate && <Bit icon={<CalendarDays className="size-3.5" />}>Can start {formatIsoDay(option.startDate)}</Bit>}
      {option.durationText && <Bit icon={<Hourglass className="size-3.5" />}>{option.durationText}</Bit>}
      <Bit icon={<Package className="size-3.5" />}>{option.includesMaterials ? "Materials included" : "Materials extra"}</Bit>
    </div>
  );
}

/** One line for the confirmation: "Price 2 at £280, starting Mon 30 Nov." */
function inWords(option: PriceOption): string {
  return `Price ${option.number} at ${formatPence(option.pricePence)}${option.startDate ? `, with a start from ${formatIsoDay(option.startDate)}` : ""}`;
}

/** Whether there is anything about prices to show this customer at the moment. */
export function hasPrices(job: CustomerJob): boolean {
  return job.options.length > 0 || job.agreed?.pricePence != null || job.bill !== null;
}

/** The lowest of the prices a customer can choose from, or null when there are none. */
export function lowestPrice(job: CustomerJob): number | null {
  return job.options.length === 0 ? null : Math.min(...job.options.map((o) => o.pricePence));
}

/**
 * The prices on a customer's own job. While the job is open this is every
 * price that has come in, as one total each, with a button to accept it.
 * Accepting sends back the figure that was on screen, so a price that changed
 * a moment ago is never agreed to by accident. Once one has been accepted it
 * shows what was agreed instead.
 *
 * `acceptUrl` is where an acceptance is sent: the customer's link, or their
 * account. The admin's preview of this page uses the customer's own, with
 * `preview` set: they can accept for the customer, but can't tick the boxes or
 * pay for them.
 */
export function PriceOptions({ job, acceptUrl, refresh, className, preview = false }: { job: CustomerJob; acceptUrl: string; refresh: () => unknown; className?: string; preview?: boolean }) {
  const [chosen, setChosen] = useState<PriceOption | null>(null);
  const [agreeing, setAgreeing] = useState<Agreeing>(NOTHING_TICKED);
  const [busy, setBusy] = useState(false);

  if (job.agreed || job.bill) {
    const who = job.awardedTo ?? "your tradesman";
    const price = job.agreed?.pricePence ?? null;
    return (
      <div className={cn("space-y-2.5", className)}>
        {/* Accepted for them, and not yet ticked by them: that comes first. */}
        {job.terms.toConfirm && <ConfirmTerms job={job} acceptUrl={acceptUrl} refresh={refresh} preview={preview} />}
        {job.agreed && price != null && (
          <div className="rounded-2xl bg-emerald-600 p-4 text-white" data-testid="price-agreed">
            <p className="flex items-center gap-2 text-[15px] font-semibold">
              <CircleCheckBig className="size-4 shrink-0" />
              <span>
                {job.agreed.by === "customer" ? "You accepted" : "Price agreed:"} <span className="tabular-nums">{formatPence(price)}</span>
              </span>
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-emerald-50">
              {job.status === "completed"
                ? "The work is finished. Thank you."
                : job.status === "in_progress"
                  ? `${who} has confirmed and is booked in.`
                  : `We've asked ${who} to confirm. You'll see it here as soon as they do.`}
              {job.agreed.at ? ` Agreed ${formatDay(job.agreed.at)}.` : ""}
            </p>
            {job.terms.cancelBy && (
              <p className="mt-1 text-[12.5px] leading-relaxed text-emerald-50" data-testid="cancel-by">
                Changed your mind? Your 14-day right to cancel lasts until {formatIsoDay(job.terms.cancelBy)}. Just tell {BRAND.name}. You only pay for work done in that time if
                you asked for an early start.
              </p>
            )}
            {job.awardedTrust && hasTrust(job.awardedTrust) && (
              <div className="mt-3 rounded-xl bg-white p-3" data-testid="matched-trust">
                <p className="mb-2 text-[12px] leading-snug text-zinc-500">
                  Your contract is with {BRAND.company}. The work {job.status === "completed" ? "was done" : "is being done"} for us by:
                </p>
                <TrustRow trust={job.awardedTrust} name={job.awardedTo ?? undefined} />
              </div>
            )}
            {job.review && !preview && (
              <div className="mt-3">
                <ReviewCard slot={job.review} by="customer" url={beside(acceptUrl, "review")} onDone={refresh} />
              </div>
            )}
          </div>
        )}
        {job.agreed && price != null && !job.terms.toConfirm && job.status !== "completed" && <CancelSteps />}
        {job.agreedScope && !job.terms.toConfirm && (
          <ScopeLists scope={job.agreedScope} included="Included in your price" excluded="Not included in your price" className="" testId="agreed-scope" />
        )}
        {job.start && !job.terms.toConfirm && (
          <StartDate start={job.start} notBefore={job.notBefore} other="The tradesman" url={beside(acceptUrl, "start")} refresh={refresh} readOnly={preview} />
        )}
        {!preview && job.status === "completed" && <JobChat id={job.id} channel="desk" label="Check the work or report a problem" />}
        {job.changes?.map((c, i) => (
          <p key={i} className="text-sm">
            Extra agreed {formatDay(c.at)} · {c.reason} · {formatPence(c.amount)}
          </p>
        ))}
        {job.refunds?.map((c, i) => (
          <p key={i} className="text-sm">
            Refund recorded {formatDay(c.at)} · {formatPence(c.amount)}
          </p>
        ))}
        {job.bill && <PayCard bill={job.bill} acceptUrl={acceptUrl} preview={preview} refunded={job.refunds?.reduce((total,r)=>total+r.amount,0)} />}
        {!preview && job.bill && job.bill.paidPence > 0 && (
          <button
            className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold"
            onClick={() => {
              const bill = job.bill!;
              const text = [
                BRAND.company,
                job.ref + " · " + job.title,
                "Payment record",
                job.agreed?.at ? "Accepted " + formatDay(job.agreed.at) : "",
                ...(job.changes ?? []).map((c) => formatDay(c.at) + " · Extra · " + c.reason + " · " + formatPence(c.amount)),
                ...(job.refunds ?? []).map((c) => formatDay(c.at) + " · Refunded " + formatPence(c.amount)),
                "Overpayment remaining " + formatPence(Math.max(0, bill.paidPence - bill.pricePence - bill.lateFeePence - (job.refunds ?? []).reduce((s, c) => s + c.amount, 0))),
                job.agreedScope ? "Included: " + job.agreedScope.included + "\nExcluded: " + job.agreedScope.excluded : "",
                price != null ? "Originally agreed " + formatPence(price) : "",
                "Charge " + formatPence(bill.pricePence + bill.lateFeePence),
                ...bill.payments.map((p) => formatDay(p.paidAt) + " · " + (p.method === "card" ? "Stripe" : "Recorded by Sleak Fix") + " · " + formatPence(p.amountPence)),
                "Received " + formatPence(bill.paidPence),
                "Currently requested " + formatPence(bill.duePence),
              ].join("\n");
              const link = document.createElement("a");
              link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
              link.download = job.ref + "-receipt.txt";
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            }}
          >
            Download payment record
          </button>
        )}
        {job.cancel && <CustomerCancelCard cancel={job.cancel} url={beside(acceptUrl, "cancel")} refresh={refresh} readOnly={preview} />}
      </div>
    );
  }

  if (job.options.length === 0) return null;
  const lowest = lowestPrice(job);
  const single = job.options.length === 1;

  /**
   * Sends the figure they pressed the button on, never a newer one. If the
   * price moved in the meantime the server says so, and they are shown the
   * page as it now stands to decide again.
   */
  const accept = async (option: PriceOption) => {
    if (busy || (!preview && !readyToAgree(agreeing))) return;
    setBusy(true);
    try {
      // The admin, looking as the customer, accepts for them and ticks nothing: the customer is asked to do that themselves.
      await api(acceptUrl, { body: { optionId: option.id, pricePence: option.pricePence, ...(preview ? {} : { payingAs: agreeing.payingAs, agree: agreeing.ticked, scopeSeen: option.version }) } });
      toast.success(preview ? "Accepted for them. They'll be asked to confirm the terms" : "Accepted. We're asking your tradesman to confirm");
    } catch (error) {
      toast.error(errorMessage(error));
    }
    await refresh();
    setBusy(false);
    setChosen(null);
  };

  const choose = (option: PriceOption | null) => {
    // A fresh start each time: boxes ticked for one price are never carried over to another.
    setAgreeing({ payingAs: job.terms.payingAs, ticked: [] });
    setChosen(option);
  };

  return (
    <div className={className} data-testid="price-options">
      <p className="text-[13px] leading-relaxed text-zinc-600">Accept {single ? "this price" : "the one that suits you"}, or wait for more. Nothing is booked until you do.</p>
      {/* One line here, so the prices stay in sight on a phone. The full steps are under them, and above the boxes. */}
      <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] font-semibold leading-snug text-emerald-950 ring-1 ring-inset ring-emerald-300" data-testid="cancel-line">
        Free to cancel until the tradesman arrives
      </p>
      <ul className="mt-3 space-y-2.5">
        <AnimatePresence initial={false}>
          {job.options.map((option) => (
            <motion.li
              key={option.id}
              layout="position"
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-inset ring-zinc-200"
              data-testid="price-option"
              data-option={option.id}
              data-number={option.number}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">
                    <Tag className="size-3.5" />
                    Price {option.number}
                  </p>
                  {/* Keyed on the figure, so a price changed while they watch visibly ticks over. */}
                  <motion.p
                    key={option.pricePence}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                    className="mt-0.5 text-[28px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900"
                    data-testid="option-price"
                  >
                    {formatPence(option.pricePence)}
                  </motion.p>
                </div>
                {!single && option.pricePence === lowest && <Badge tone="brand">Lowest</Badge>}
              </div>
              <Terms option={option} className="mt-3" />
              <ScopeLists scope={option.scope} included="Included" excluded="Not included" className="mt-3" testId="option-scope" />
              {/* Who is behind it, without saying who: a blurred face, the first letter of the name, the ID tick, their reviews and how long they've been going. */}
              <TrustRow trust={option.trust} className="mt-3 rounded-xl bg-zinc-50 p-2.5 ring-1 ring-inset ring-zinc-100" />
              {!preview && <JobChat id={job.id} channel={option.id} />}
              {option.validUntil && <p className="mt-2 text-xs">{option.expired ? "Expired · ask for a new price" : "Valid until " + formatIsoDay(option.validUntil)}</p>}
              {option.stale && (
                <p className="mt-3 text-[12.5px] leading-relaxed text-amber-800" data-testid="option-stale">
                  You&apos;ve changed what you want, so the tradesman needs to check this price before you can accept it.
                </p>
              )}
              <Button variant="primary" size="md" className="mt-3.5 w-full" disabled={option.stale || option.expired} onClick={() => choose(option)} data-testid="accept-option">
                <Check className="size-4" />
                Accept this price
              </Button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <CancelSteps className="mt-3" />
      <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-500">
        Prices are worked out from your photos and description. The cheapest isn&apos;t always the one to pick: reviews and time in business count too. You&apos;ll see who a
        tradesman is, name and photo, as soon as you accept their price. Not sure? {BRAND.name} can talk you through them.
      </p>
      <Dialog
        open={chosen !== null}
        onOpenChange={(open) => !open && !busy && choose(null)}
        title={chosen ? `Go ahead at ${formatPence(chosen.pricePence)}?` : "Go ahead?"}
        hideClose
        className="sm:max-w-md"
        variant="modal"
      >
        {chosen && (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="accept-dialog">
            <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 sm:p-6">
              <h2 className="text-base font-semibold text-zinc-900">Go ahead at {formatPence(chosen.pricePence)}?</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
                You&apos;re accepting <strong className="text-zinc-900">{inWords(chosen)}</strong>. We&apos;ll ask the tradesman to confirm. You can then agree an arrival day and
                time with them here.
              </p>
              {preview ? (
                <p className="mt-4 rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white" data-testid="accept-preview-note">
                  You&apos;re looking as the customer, so this is recorded as accepted by you. The boxes are theirs to tick: they are asked to when they next open their link.
                </p>
              ) : (
                <div className="mt-4">
                  <AgreeBlock asked={job.scope} scope={chosen.scope} pricePence={chosen.pricePence} pay={job.terms.pay} value={agreeing} onChange={setAgreeing} disabled={busy} />
                </div>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe sm:px-6">
              <button type="button" onClick={() => choose(null)} disabled={busy} className="h-10 rounded-xl px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100">
                Cancel
              </button>
              <Button variant="primary" size="md" loading={busy} disabled={!preview && !readyToAgree(agreeing)} onClick={() => void accept(chosen)} data-testid="accept-confirm">
                {preview ? "Accept" : "Book with obligation to pay"} {formatPence(chosen.pricePence)}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** A bar pinned to the foot of the job window on phones, so prices are never a scroll away from being noticed. */
export function PricesFooter({ job }: { job: CustomerJob }) {
  const lowest = lowestPrice(job);
  if (lowest == null) return null;
  const count = job.options.length;
  return (
    <div className="flex items-center justify-between gap-3 lg:hidden" data-testid="prices-footer">
      <p className="min-w-0 text-[13.5px] leading-snug text-zinc-700">
        <span className="font-semibold text-zinc-900">{count === 1 ? "1 price is in" : `${count} prices are in`}</span>
        <span className="block text-[12.5px] text-zinc-500">{count === 1 ? formatPence(lowest) : `from ${formatPence(lowest)}`}</span>
      </p>
      <Button variant="primary" size="md" className="shrink-0" onClick={() => document.getElementById("your-prices")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
        See {count === 1 ? "it" : "them"}
      </Button>
    </div>
  );
}
