"use client";

import { CircleAlert, CircleCheckBig, Landmark, CreditCard, FileText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BRAND } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDay, formatIsoDay, formatPence } from "@/lib/format";
import { ukDay } from "@/lib/late";
import { ACCEPT_IDS, acceptWording, allTicked, PAYING_AS, PAYING_AS_IDS, START_IDS, startChosen, TERMS_PATH, type PayingAs, type PayTerms } from "@/lib/terms";
import { hasScope, type Scope } from "@/lib/scope";
import type { CustomerBill, CustomerJob } from "@/lib/types";
import { CancelSteps } from "./cancel-steps";
import { ScopeLists } from "../job/scope";
import { Button } from "../ui/button";
import { TickBox, toggled } from "../ui/tick";

/** What a customer has chosen and ticked so far. */
export type Agreeing = { payingAs: PayingAs | null; ticked: string[] };

export const NOTHING_TICKED: Agreeing = { payingAs: null, ticked: [] };

/** Whether everything that has to be chosen and ticked has been: how they are paying, the six boxes, and for a private customer when the work should start. */
export function readyToAgree(value: Agreeing): value is { payingAs: PayingAs; ticked: string[] } {
  return value.payingAs !== null && allTicked(ACCEPT_IDS, value.ticked) && (value.payingAs === "business" || startChosen(value.ticked) !== null);
}

/**
 * The part of accepting a price that is about what is being agreed to: how
 * they are paying, the boxes to tick, and what they are told beside them.
 * The same block is used when they accept a price and when they confirm one
 * that was accepted for them, so the two can never say different things.
 *
 * The sentences come from `terms.ts`, built from the figure on screen and
 * how they are paying. Nothing is ticked for them.
 */
export function AgreeBlock({ asked, scope, pricePence, pay, value, onChange, disabled = false }: { /** What they asked for, and what this price covers: both are shown above the box that agrees to them. */ asked: Scope; scope: Scope; pricePence: number; pay: PayTerms; value: Agreeing; onChange: (next: Agreeing) => void; disabled?: boolean }) {
  // The day they are looking at this, here. The server works the dates out again for itself when they agree.
  const [today] = useState(() => ukDay(Date.now()));
  const wording = value.payingAs ? acceptWording(pricePence, value.payingAs, pay, today, hasScope(scope)) : null;
  return (
    <div className="space-y-3.5" data-testid="agree-block">
      <CancelSteps />
      <div className="space-y-2" data-testid="agree-scopes">
        <p className="text-[13px] font-medium text-zinc-900">Read what&apos;s included first</p>
        <ScopeLists scope={scope} included="This price includes" excluded="This price doesn't include" className="" testId="agree-scope" />
        {!hasScope(scope) && <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70">This price was sent without a written scope. It&apos;s for the job as you described it.</p>}
        <ScopeLists scope={asked} included="You asked for" excluded="You asked to leave out" className="" testId="agree-asked" />
      </div>
      <div>
        <p className="text-[13px] font-medium text-zinc-900">How are you paying?</p>
        <div role="radiogroup" aria-label="How are you paying?" className="mt-2 grid gap-2 sm:grid-cols-2">
          {PAYING_AS_IDS.map((id) => {
            const on = value.payingAs === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                // Changing the answer changes what the boxes say, so anything ticked is unticked.
                onClick={() => onChange({ payingAs: id, ticked: [] })}
                data-testid={`paying-${id}`}
                className={cn("rounded-xl p-3 text-left ring-1 ring-inset transition-colors disabled:opacity-60", on ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-900 ring-zinc-200 hover:ring-zinc-300")}
              >
                <span className="block text-[13.5px] font-semibold">{PAYING_AS[id].label}</span>
                <span className={cn("mt-0.5 block text-[12px] leading-snug", on ? "text-zinc-300" : "text-zinc-500")}>{PAYING_AS[id].hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {wording && (
        <>
          {/* Above the boxes on purpose: what paying late costs and how cancelling works are read on the way to ticking, not found afterwards. */}
          <ul className="space-y-1.5 rounded-xl bg-amber-50 p-3 text-[12.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70" data-testid="agree-notes">
            {wording.notes.map((note) => (
              <li key={note.id} className="flex gap-2" data-note={note.id}>
                {note.id === "rights" ? <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-amber-700" /> : <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />}
                <span>{note.text}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-2">
            {wording.required.map((statement) => (
              <TickBox key={statement.id} testId={`tick-${statement.id}`} disabled={disabled} checked={value.ticked.includes(statement.id)} onChange={(on) => onChange({ ...value, ticked: toggled(value.ticked, statement.id, on) })}>
                {statement.text}
                {statement.id === "terms" && (
                  <>
                    {" "}
                    <a href={TERMS_PATH.customer} target="_blank" rel="noreferrer" className="whitespace-nowrap font-medium text-brand-700 underline underline-offset-2" onClick={(event) => event.stopPropagation()}>
                      Read the terms
                    </a>
                  </>
                )}
              </TickBox>
            ))}
          </div>
          {wording.start.length > 0 && (
            <div>
              <p className="text-[13px] font-medium text-zinc-900">When should the work start?</p>
              <div role="radiogroup" aria-label="When should the work start?" className="mt-2 space-y-2">
                {wording.start.map((statement) => {
                  const on = value.ticked.includes(statement.id);
                  return (
                    <button
                      key={statement.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={disabled}
                      // One or the other: choosing one lets go of the other.
                      onClick={() => onChange({ ...value, ticked: [...value.ticked.filter((id) => !(START_IDS as readonly string[]).includes(id)), statement.id] })}
                      data-testid={`start-${statement.id}`}
                      className={cn("flex w-full items-start gap-3 rounded-xl p-3 text-left ring-1 ring-inset transition-colors disabled:opacity-60", on ? "bg-emerald-50 ring-emerald-300" : "bg-white ring-zinc-200 hover:ring-zinc-300")}
                    >
                      <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ring-[1.5px] ring-inset", on ? "bg-emerald-600 ring-emerald-600" : "bg-white ring-zinc-400")}>
                        {on && <span className="size-2 rounded-full bg-white" />}
                      </span>
                      <span className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-zinc-800">{statement.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The address beside the one prices are accepted at: `…/accept` → `…/confirm`, `…/pay`, `…/start` or `…/scope`. */
export const beside = (acceptUrl: string, what: "confirm" | "pay" | "start" | "scope" | "review" | "cancel"): string => acceptUrl.replace(/accept$/, what);

/**
 * Shown when a price was accepted for a customer and they haven't ticked the
 * boxes themselves: what was agreed, and the same boxes they would have had.
 * The admin, looking at this page as its customer, can read it and can't
 * press it.
 */
export function ConfirmTerms({ job, acceptUrl, refresh, preview }: { job: CustomerJob; acceptUrl: string; refresh: () => unknown; preview: boolean }) {
  const [value, setValue] = useState<Agreeing>({ payingAs: job.terms.payingAs, ticked: [] });
  const [busy, setBusy] = useState(false);
  const pricePence = job.agreed?.pricePence;
  if (pricePence == null) return null;

  const confirm = async () => {
    if (busy || !readyToAgree(value)) return;
    setBusy(true);
    try {
      await api(beside(acceptUrl, "confirm"), { body: { pricePence, payingAs: value.payingAs, agree: value.ticked, scopeSeen: job.agreedScope?.version } });
      toast.success("Thank you. That's confirmed");
    } catch (error) {
      toast.error(errorMessage(error));
    }
    await refresh();
    setBusy(false);
  };

  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-inset ring-amber-300" data-testid="confirm-terms">
      <p className="flex items-center gap-2 text-[15px] font-semibold text-zinc-900">
        <FileText className="size-4 shrink-0 text-amber-600" />
        Please confirm {formatPence(pricePence)}
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">
        {BRAND.name} has booked this in for you at <strong className="font-semibold text-zinc-900">{formatPence(pricePence)}</strong>. Have a look at what you&apos;re agreeing to and confirm it&apos;s right.
      </p>
      {preview && <p className="mt-3 rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white">You&apos;re looking as the customer. Only they can tick these: they are asked when they open their link.</p>}
      <div className="mt-3.5">
        <AgreeBlock asked={job.scope} scope={job.agreedScope ?? { included: "", excluded: "" }} pricePence={pricePence} pay={job.terms.pay} value={value} onChange={setValue} disabled={preview || busy} />
      </div>
      <Button variant="primary" size="md" className="mt-3.5 w-full" disabled={preview || !readyToAgree(value)} loading={busy} onClick={() => void confirm()} data-testid="confirm-terms-button">
        <CircleCheckBig className="size-4" />
        Confirm with obligation to pay {formatPence(pricePence)}
      </Button>
    </div>
  );
}

/** Where a customer is sent back to after paying, remembered on their own device so the address given to the payment page needn't carry their link. */
export const returnKey = (paymentId: string): string => `sf:pay:${paymentId}`;

function BillLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 text-[13px]", strong ? "font-semibold text-zinc-900" : "text-zinc-600")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * What a customer owes for a finished job, with a button to pay it online and where to send a transfer,
 * or a thank-you once it is paid. The button sends nothing but the press: the
 * amount is worked out on the server, and they are taken to the payment
 * service's own page to pay it.
 */
export function PayCard({ bill, acceptUrl, preview, refunded=0 }: { refunded?:number; bill: CustomerBill; acceptUrl: string; preview: boolean }) {
  const [busy, setBusy] = useState(false);

  if (bill.duePence === 0) {
    if (bill.paidPence === 0) return null;
    const last = bill.payments[bill.payments.length - 1];
    return (
      <div className="rounded-2xl bg-teal-50 p-4 ring-1 ring-inset ring-teal-200" data-testid="bill" data-state="paid">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-teal-900">
          <CircleCheckBig className="size-4 shrink-0" />
          Paid: {formatPence(bill.paidPence)}
          {bill.paidPence - refunded > bill.pricePence + bill.lateFeePence && (
            <span className="block">Overpayment of {formatPence(bill.paidPence - refunded - bill.pricePence - bill.lateFeePence)}. Please contact Sleak Fix to arrange a review.</span>
          )}
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-teal-800">Thank you{last ? `. Received ${formatDay(last.paidAt)}${last.method === "card" ? " online" : ""}.` : "."}</p>
      </div>
    );
  }

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { url, paymentId } = await api<{ url: string; paymentId: string }>(beside(acceptUrl, "pay"), { body: {} });
      try {
        window.localStorage.setItem(returnKey(paymentId), window.location.pathname);
      } catch {
        // Private browsing: they still pay, and are told to open their link again afterwards.
      }
      window.location.assign(url);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  };

  const split = bill.lateFeePence > 0 || bill.paidPence > 0;
  return (
    <div className={cn("rounded-2xl bg-white p-4 shadow-sm ring-1 ring-inset", bill.overdue ? "ring-red-300" : "ring-zinc-200")} data-testid="bill" data-state={bill.overdue ? "overdue" : "due"}>
      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">{bill.early ? "Pay now, or when it's done" : "To pay"}</p>
      <p className="mt-0.5 text-[28px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900" data-testid="bill-due">
        {formatPence(bill.duePence)}
      </p>
      {bill.dueOn && (
        <p className={cn("mt-1.5 text-[13px] leading-relaxed", bill.overdue ? "font-medium text-red-700" : "text-zinc-600")} data-testid="bill-when">
          {bill.overdue ? `This was due on ${formatIsoDay(bill.dueOn)}.` : bill.dueToday ? "The work is finished. Payment is due today." : `The work is finished. Please pay by ${formatIsoDay(bill.dueOn)}.`}
        </p>
      )}
      {bill.early && (
        <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-600" data-testid="bill-when">
          Nothing is due until the work is finished. You can pay now if you&apos;d rather. If the job is cancelled, we refund what you&apos;re owed.
        </p>
      )}
      {split && (
        <dl className="mt-3 space-y-1 border-t border-zinc-100 pt-3" data-testid="bill-lines">
          <BillLine label="The job" value={formatPence(bill.pricePence)} />
          {bill.lateFeePence > 0 && <BillLine label="Charge for paying late" value={formatPence(bill.lateFeePence)} />}
          {bill.paidPence > 0 && <BillLine label="Paid so far" value={`−${formatPence(bill.paidPence)}`} />}
          <BillLine label="Left to pay" value={formatPence(bill.duePence)} strong />
        </dl>
      )}
      {bill.card ? (
        <Button variant="primary" size="md" className="mt-3.5 w-full !bg-[#635bff] !text-white hover:!bg-[#5146e5]" loading={busy} disabled={preview} title={preview ? "Customers pay from their own link" : undefined} onClick={() => void pay()} data-testid="pay-card">
          <CreditCard className="size-4" />
          Pay {formatPence(bill.duePence)} now
        </Button>
      ) : bill.transfer ? null : (
        <p className="mt-3 rounded-xl bg-zinc-50 px-3 py-2.5 text-[13px] leading-relaxed text-zinc-700 ring-1 ring-inset ring-zinc-200" data-testid="pay-ask">
          Get in touch with {BRAND.name} to pay.
        </p>
      )}
      {bill.card && (
        <p className="mt-2 text-center text-[12.5px] text-zinc-600" data-testid="pay-ways">
          {bill.klarna ? "Card, Apple Pay, Google Pay or Klarna, where available" : "Card, Apple Pay or Google Pay, where available"}
        </p>
      )}
      {bill.transfer && (
        <div className="mt-3 rounded-xl bg-zinc-50 p-3 ring-1 ring-inset ring-zinc-200" data-testid="pay-transfer">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-zinc-900">
            <Landmark className="size-4 shrink-0 text-zinc-500" />
            {bill.card ? "Or pay by bank transfer" : "Pay by bank transfer"}
          </p>
          <dl className="mt-2 space-y-1 text-[13px]">
            {[
              ["Name", bill.transfer.name],
              ["Account Number", bill.transfer.accountNumber],
              ["Sort Code", bill.transfer.sortCode],
              ["Reference", bill.transfer.reference],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-zinc-500">{label}</dt>
                <dd className="select-all text-right font-medium tabular-nums text-zinc-900">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[12px] leading-relaxed text-zinc-500">This page updates once {BRAND.name} has checked that the transfer has arrived.</p>
        </div>
      )}
      <p className="mt-2.5 text-[12.5px] font-medium leading-relaxed text-zinc-700" data-testid="pay-only">
        Only pay {BRAND.company}. Money paid to the tradesman doesn&apos;t count as payment for this job.
      </p>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-500">
        {bill.card ? "You pay on a secure page run by Stripe. We never see your card number. " : ""}
        Something not right with the work? Tell {BRAND.name} before you pay.
      </p>
    </div>
  );
}
