"use client";

import { Banknote, CalendarClock, Camera, Check, CircleAlert, CreditCard, FileText, Link2, Undo2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Section } from "@/components/job/job-detail";
import { isWonStatus } from "@/lib/categories";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatIsoDay, formatPence, parsePounds, plural, todayIso } from "@/lib/format";
import { PAYING_AS, PAYING_AS_IDS, percentWords, type PayingAs } from "@/lib/terms";
import type { AdminJob, AgreementDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { TextField } from "../ui/field";
import { visitWords } from "@/lib/visit";
import type { VisitTextDTO } from "@/lib/types";

const TEXT_KIND: Record<VisitTextDTO["kind"], string> = { booked: "booking text", hour: "1-hour reminder", ten: "10-minute reminder" };
/** Anything but the first two means they haven't been told, so the admin may want to ring them. */
const TEXT_STATUS: Record<VisitTextDTO["status"], string> = {
  sending: "Sending",
  sent: "Sent",
  failed: "May not have been sent. Give them a ring",
  unknown: "Not sent: they aren't a contact in GoHighLevel",
  limit: "Not sent: the limit on texts was reached",
  off: "Not sent: no texting service is connected",
  no_mobile: "Not sent: there's no UK mobile on file",
};

type Run = (key: string, change: () => Promise<unknown>, success?: string) => Promise<boolean>;

/** Where a job stands on the customer paying: nothing asked, part paid, asked and due, overdue, or paid in full. */
export type BillState = "quiet" | "part" | "due" | "overdue" | "paid";

export function billState(job: AdminJob): BillState {
  const bill = job.bill;
  if (bill.asked) return bill.duePence === 0 ? "paid" : bill.daysLate > 0 ? "overdue" : "due";
  if (bill.paidPence === 0) return "quiet";
  return bill.pricePence !== null && bill.paidPence >= bill.pricePence + bill.lateFeePence ? "paid" : "part";
}

/* ------------------------------ what the customer owes ------------------------------ */

function RecordForm({ job, run, onDone }: { job: AdminJob; run: Run; onDone: () => void }) {
  const [today] = useState(() => todayIso(Date.now()));
  const [amount, setAmount] = useState(() => String((job.bill.duePence || job.bill.pricePence || 0) / 100));
  const [paidOn, setPaidOn] = useState(today);
  const [ref, setRef] = useState("");
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const pence = parsePounds(amount);
    if (pence === null || pence < 1) return setError("Enter how much they paid, like 280 or 280.50");
    setError(undefined);
    const ok = await run("bill:record", () => api(`/api/admin/jobs/${job.id}/bill`, { body: { action: "record", amountPence: pence, paidOn: paidOn || today, ref: ref.trim() } }), "Payment recorded");
    if (ok) onDone();
  };

  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-3 rounded-xl bg-zinc-50 p-3 ring-1 ring-inset ring-zinc-200" data-testid="bill-record-form">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Amount" name="billAmount" inputMode="decimal" prefix="£" value={amount} onChange={(e) => setAmount(e.target.value)} error={error} />
        <TextField label="Paid on" name="billPaidOn" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        <TextField label="Reference" name="billRef" autoComplete="off" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Bank transfer, cash…" />
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] leading-snug text-zinc-500">For money that reached you some other way. Card payments made here record themselves.</p>
        <span className="flex shrink-0 gap-1.5">
          <Button variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" data-testid="bill-record-save">
            Save
          </Button>
        </span>
      </div>
    </form>
  );
}

/**
 * What the customer owes for a job and what has come in: only the admin sees
 * this. The customer is asked to pay when the job is completed (or when the
 * admin asks), pays by card on their own page, and anything that arrives
 * another way is written down here. A charge for paying late is worked out
 * and offered, and only ever added by pressing the button.
 */
export function BillSection({ job, pending, run }: { job: AdminJob; pending: string | null; run: Run }) {
  const bill = job.bill;
  const [recording, setRecording] = useState(false);
  const act = (key: string, body: Record<string, unknown>, message: string) => run(`bill:${key}`, () => api(`/api/admin/jobs/${job.id}/bill`, { body }), message);
  const finished = job.status === "completed";
  const paid = bill.payments.filter((p) => p.status === "paid");
  const inFlight = bill.payments.find((p) => p.status === "open");
  const state = billState(job);
  const suggested = bill.suggested;
  const household = job.payingAs !== "business";
  const customerAgreed = job.agreements.some((a) => a.party === "customer" && a.stage === "accept");

  return (
    <Section
      // (Not "Customer payment": the section under it is called Customer, and the two are told apart by more than a glance.)
      title="Getting paid"
      action={
        <Badge tone={state === "paid" ? "teal" : state === "overdue" ? "red" : state === "due" ? "blue" : "neutral"}>
          {state === "paid" ? "Paid" : state === "overdue" ? `${plural(bill.daysLate, "day")} late` : state === "due" ? "Asked to pay" : state === "part" ? "Part paid" : "Not asked"}
        </Badge>
      }
    >
      <div className={cn("rounded-2xl p-4 ring-1 ring-inset", state === "overdue" ? "bg-red-50 ring-red-200" : state === "paid" ? "bg-teal-50 ring-teal-200" : "bg-white ring-zinc-200")} data-testid="bill-admin" data-state={state}>
        {!!job.refunded&&<p className="text-sm font-semibold">Refunds recorded · {formatPence(job.refunded)}. Receipts below are before refunds.</p>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">{bill.pricePence!=null&&bill.paidPence-(job.refunded??0)>bill.pricePence+bill.lateFeePence ? "Overpaid · review "+formatPence(bill.paidPence-(job.refunded??0)-bill.pricePence-bill.lateFeePence) : state === "paid" ? "Paid in full" : "Still to pay"}</p>
            <p className="text-[26px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900" data-testid="bill-admin-due">
              {bill.pricePence === null ? "–" : formatPence(state === "paid" ? bill.paidPence : bill.duePence)}
            </p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-600" data-testid="bill-admin-when">
              {bill.pricePence === null
                ? "Say what you're charging under Money, and the customer can be asked for it. Or record what they paid, and that becomes the charge."
                : bill.asked && bill.dueOn
                  ? bill.duePence === 0
                    ? "Nothing left to pay."
                    : `Their page asks for it${bill.card ? ", with a button to pay online" : ""}. Due ${formatIsoDay(bill.dueOn)}.`
                  : finished
                    ? "The customer isn't being asked to pay for this one here."
                    : "They can pay early from their page once they've accepted, and are asked to when the job is completed."}
            </p>
          </div>
          <div className="flex max-w-full flex-wrap gap-2">
            {finished && bill.pricePence !== null && !bill.asked && (
              <Button variant="primary" size="sm" className="h-9 px-3.5" loading={pending === "bill:ask"} onClick={() => void act("ask", { action: "ask" }, "Their page now asks them to pay")} data-testid="bill-ask">
                <CreditCard className="size-4" />
                Ask for payment
              </Button>
            )}
            {bill.pricePence !== null && bill.duePence > 0 && (
              // Everything still owed, paid today some other way: one press (Jordan, 11 December 2026). Record a payment is for part, or another day.
              <Button
                variant="secondary"
                size="sm"
                className="h-9"
                loading={pending === "bill:record"}
                onClick={() => void act("record", { action: "record", amountPence: bill.duePence, paidOn: todayIso(Date.now()), ref: "Marked as paid" }, `Marked as paid: ${formatPence(bill.duePence)}`)}
                data-testid="bill-mark-paid"
              >
                <Check className="size-3.5" />
                Mark as paid
              </Button>
            )}
            {(bill.pricePence === null || bill.duePence > 0) && (
              // With no charge set yet, what they paid becomes the charge (recordPayment).
              <Button variant="secondary" size="sm" className="h-9" onClick={() => setRecording((now) => !now)} data-testid="bill-record">
                <Banknote className="size-3.5" />
                Record a payment
              </Button>
            )}
            {bill.asked && bill.duePence > 0 && (
              <Button variant="ghost" size="sm" className="h-9" loading={pending === "bill:stop"} onClick={() => void act("stop", { action: "stop" }, "Their page no longer asks for payment")} data-testid="bill-stop">
                Stop asking
              </Button>
            )}
          </div>
        </div>

        {(bill.lateFeePence > 0 || bill.paidPence > 0) && bill.pricePence !== null && (
          <dl className="mt-3 space-y-1 border-t border-zinc-900/5 pt-3 text-[13px] text-zinc-600" data-testid="bill-admin-lines">
            <div className="flex justify-between gap-3">
              <dt>You charge</dt>
              <dd className="tabular-nums">{formatPence(bill.pricePence)}</dd>
            </div>
            {bill.lateFeePence > 0 && (
              <div className="flex justify-between gap-3">
                <dt>
                  Late charge
                  {bill.lateFeeNote && <span className="text-zinc-400"> · {bill.lateFeeNote}</span>}{" "}
                  <button type="button" onClick={() => void act("late", { action: "late_fee", amountPence: 0 }, "Late charge taken off")} className="font-medium text-zinc-500 underline underline-offset-2 hover:text-zinc-900" data-testid="late-remove">
                    Take off
                  </button>
                </dt>
                <dd className="tabular-nums">{formatPence(bill.lateFeePence)}</dd>
              </div>
            )}
            {bill.paidPence > 0 && (
              <div className="flex justify-between gap-3">
                <dt>Paid so far</dt>
                <dd className="tabular-nums">−{formatPence(bill.paidPence)}</dd>
              </div>
            )}
          </dl>
        )}

        {paid.length > 0 && (
          <ul className="mt-3 space-y-1.5 border-t border-zinc-900/5 pt-3" data-testid="bill-payments">
            {paid.map((payment) => (
              <li key={payment.id} className="flex items-center justify-between gap-3 text-[12.5px] text-zinc-700" data-method={payment.method}>
                <span className="flex min-w-0 items-start gap-1.5">
                  {payment.method === "card" ? <CreditCard className="mt-0.5 size-3.5 shrink-0 text-zinc-400" /> : <Banknote className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />}
                  {/* Wraps rather than cutting off: a long reference on one line once pushed the whole job window past its edge. */}
                  <span className="min-w-0 break-words">
                    <span className="font-medium tabular-nums text-zinc-900">{formatPence(payment.amountPence)}</span> {payment.method === "card" ? "online" : "recorded by you"}
                    {payment.paidAt ? ` · ${formatDate(payment.paidAt)}` : ""}
                    {payment.ref ? ` · ${payment.ref}` : ""}
                  </span>
                </span>
                {payment.method === "manual" && (
                  <button type="button" onClick={() => void act("undo", { action: "undo", paymentId: payment.id }, "Payment taken off")} className="inline-flex shrink-0 items-center gap-1 font-medium text-zinc-500 underline-offset-2 hover:text-zinc-900 hover:underline" data-testid="bill-undo">
                    <Undo2 className="size-3" />
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {inFlight && <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-500">A card payment of {formatPence(inFlight.amountPence)} was started and hasn&apos;t been finished yet.</p>}

        {recording && <RecordForm job={job} run={run} onDone={() => setRecording(false)} />}

        {suggested && bill.duePence > 0 && (
          <div className="mt-3 rounded-xl bg-amber-50 p-3 ring-1 ring-inset ring-amber-200/70" data-testid="late-offer">
            <p className="flex gap-2 text-[12.5px] leading-relaxed text-amber-950">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              <span>
                {plural(suggested.daysLate, "day")} late. Interest at {percentWords(suggested.ratePercent)} a year comes to <strong className="font-semibold tabular-nums">{formatPence(suggested.interestPence)}</strong>
                {suggested.fixedPence > 0 ? `, plus the fixed sum of ${formatPence(suggested.fixedPence)} the law gives a business that is paid late` : ""}.{" "}
                {household
                  ? customerAgreed
                    ? "That is the rate in the terms they ticked. Don't add it to an amount they are disputing."
                    : "They haven't ticked the terms, so they haven't agreed to interest. Think twice before adding it."
                  : "That is statutory interest, which a business owes whether or not it agreed to it."}
              </span>
            </p>
            {suggested.totalPence > 0 && suggested.totalPence !== bill.lateFeePence && (
              <Button
                variant="secondary"
                size="sm"
                className="mt-2.5 h-9"
                loading={pending === "bill:late"}
                onClick={() => void act("late", { action: "late_fee", amountPence: suggested.totalPence, note: `${plural(suggested.daysLate, "day")} late at ${percentWords(suggested.ratePercent)}` }, "Late charge added to their bill")}
                data-testid="late-add"
              >
                {bill.lateFeePence > 0 ? `Change the late charge to ${formatPence(suggested.totalPence)}` : `Add ${formatPence(suggested.totalPence)} late charge`}
              </Button>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-zinc-900/5 pt-3 text-[12.5px] text-zinc-600" data-testid="paying-as" data-value={job.payingAs ?? "unset"}>
          <span>Paying as</span>
          {PAYING_AS_IDS.map((id: PayingAs) => (
            <button
              key={id}
              type="button"
              aria-pressed={job.payingAs === id}
              onClick={() => job.payingAs !== id && void act("as", { action: "paying_as", payingAs: id }, `Marked as ${PAYING_AS[id].short.toLowerCase()}`)}
              className={cn("h-7 rounded-full px-2.5 font-medium ring-1 ring-inset", job.payingAs === id ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50")}
              data-testid={`paying-as-${id}`}
            >
              {PAYING_AS[id].short}
            </button>
          ))}
          {!job.payingAs && <span className="text-zinc-400">They haven&apos;t said. Treated as a private customer.</span>}
        </div>
        {!bill.card && !job.isDemo && <p className="mt-2 text-[12px] leading-snug text-zinc-500">Card payments aren&apos;t connected, so their page asks them to get in touch to pay.</p>}
        {job.isDemo && <p className="mt-2 text-[12px] leading-snug text-zinc-500">A demo job can&apos;t be paid by card.</p>}
      </div>
    </Section>
  );
}

/* ------------------------------ what each side ticked ------------------------------ */

function Agreed({ agreement }: { agreement: AgreementDTO }) {
  const who = agreement.party === "customer" ? "Customer" : "Tradesman";
  const extra = [agreement.amountPence != null ? formatPence(agreement.amountPence) : null, agreement.payingAs ? agreement.payingAs.toLowerCase() : null, agreement.earlyStart === true ? "asked for it to start as soon as possible" : agreement.earlyStart === false ? "chose to wait out their 14 days" : null].filter(Boolean);
  return (
    <li className="rounded-xl bg-white px-3 py-2.5 ring-1 ring-inset ring-zinc-200" data-testid="agreement" data-party={agreement.party} data-stage={agreement.stage}>
      <p className="flex items-start gap-2 text-[13px] text-zinc-800">
        <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" strokeWidth={2.5} />
        <span className="min-w-0">
          <span className="font-semibold text-zinc-900">
            {who}: {agreement.what.toLowerCase()}
          </span>
          {extra.length > 0 && <span> · {extra.join(" · ")}</span>}
          <span className="block text-[12px] text-zinc-500">
            {formatDateTime(agreement.at)} · through their {agreement.via === "pin" ? "link and PIN" : agreement.via} · terms of {agreement.termsVersion}
          </span>
        </span>
      </p>
      <details className="mt-1.5 pl-6">
        <summary className="cursor-pointer text-[12.5px] font-medium text-zinc-600 hover:text-zinc-900">What they ticked</summary>
        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed text-zinc-700">
          {agreement.ticked.map((statement) => (
            <li key={statement.id}>{statement.text}</li>
          ))}
        </ul>
        {agreement.told.length > 0 && (
          <>
            <p className="mt-2 text-[12px] font-medium text-zinc-500">And were told</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed text-zinc-600">
              {agreement.told.map((statement) => (
                <li key={statement.id}>{statement.text}</li>
              ))}
            </ul>
          </>
        )}
      </details>
    </li>
  );
}

/**
 * Who has ticked what on a job, word for word as it was shown to them, and
 * who still has to. Somebody the admin acted for is asked to tick for
 * themselves the next time they open the job: there is no button here that
 * does it for them.
 */
export function AgreementsSection({ job, onCopyLink }: { job: AdminJob; onCopyLink: () => void }) {
  const nothing = job.agreements.length === 0 && !job.customerToConfirm && !job.tradesmanToConfirm && !job.notBefore && !job.start;
  return (
    <Section title="What they agreed">
      <div className="space-y-2" data-testid="agreements">
        {job.customerToConfirm && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2.5 ring-1 ring-inset ring-amber-200/70" data-testid="customer-to-confirm">
            <p className="flex min-w-0 flex-1 gap-2 text-[12.5px] leading-relaxed text-amber-950">
              <FileText className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <span>The customer hasn&apos;t ticked the terms. You accepted for them, so they are asked to when they open their link. Only they can.</span>
            </p>
            <Button variant="secondary" size="sm" className="h-8 shrink-0" onClick={onCopyLink}>
              <Link2 className="size-3.5" />
              Copy their link
            </Button>
          </div>
        )}
        {job.tradesmanToConfirm && (
          <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70" data-testid="tradesman-to-confirm">
            <FileText className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>The tradesman hasn&apos;t ticked the terms. It was booked in for them, so they are asked to when they open the job. Only they can.</span>
          </p>
        )}
        {job.notBefore && (
          <p className="flex gap-2 rounded-xl bg-sky-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-sky-950 ring-1 ring-inset ring-sky-200" data-testid="admin-not-before">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-sky-600" />
            {job.status === "completed" ? (
              <span>
                This was finished before <strong className="font-semibold">{formatIsoDay(job.notBefore)}</strong>, inside their 14 days to cancel, and they had chosen to wait. They can still cancel until then, and a private customer who cancels work they didn&apos;t ask to start early doesn&apos;t have to pay for it. Talk to them before you count on this one.
              </span>
            ) : (
              <span>
                No work before <strong className="font-semibold">{formatIsoDay(job.notBefore)}</strong>. They are a private customer and chose to wait out their 14 days to cancel. The tradesman is shown the date. If they change their mind and want it sooner, get that from them in writing first.
              </span>
            )}
          </p>
        )}
        {job.start && (
          <p className="flex gap-2 px-1 text-[12.5px] leading-relaxed text-zinc-700" data-testid="admin-start">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-zinc-500" />
            {job.start.agreed ? `Visit agreed by both: ${visitWords(job.start.on, job.start.time)}` : `The ${job.start.by} suggested ${visitWords(job.start.on, job.start.time)}. Waiting for the ${job.start.by === "customer" ? "tradesman" : "customer"}.`}
          </p>
        )}
        {job.visitTexts.length > 0 && (
          <ul className="space-y-1 px-1 text-[12.5px] leading-relaxed text-zinc-600" data-testid="visit-texts">
            {job.visitTexts.map((text) => (
              <li key={`${text.party}-${text.kind}`} className={text.status === "sent" || text.status === "sending" ? undefined : "font-medium text-red-700"} data-status={text.status}>
                {text.party === "customer" ? "Customer" : "Tradesman"}: {TEXT_KIND[text.kind]}. {TEXT_STATUS[text.status]}
              </li>
            ))}
          </ul>
        )}
        {job.agreements.length > 0 && (
          <ul className="space-y-2">
            {job.agreements.map((agreement) => (
              <Agreed key={agreement.id} agreement={agreement} />
            ))}
          </ul>
        )}
        {nothing && <p className="text-[12.5px] leading-relaxed text-zinc-500">Nothing yet. A customer ticks boxes to send a job and to accept a price. A tradesman ticks theirs to book it in. Each is kept here, word for word.</p>}
      </div>
    </Section>
  );
}

/* ------------------------------ before and after ------------------------------ */

/** The tradesman's before and after photos of the work. They aren't paid without both, and this is where the admin looks at them. */
export function WorkPhotosSection({ job }: { job: AdminJob }) {
  if (job.workPhotos.length === 0 && !(job.awardedQuoteId && isWonStatus(job.status))) return null;
  const halves = (["before", "after"] as const).map((phase) => ({ phase, photos: job.workPhotos.filter((p) => p.phase === phase) }));
  return (
    <Section title="Before and after photos and videos">
      <div className="space-y-3" data-testid="admin-work-photos" data-submitted={job.workSubmittedAt !== null}>
        {job.workPhotos.length > 0 && <p className={cn("text-[12.5px]", job.workSubmittedAt ? "text-emerald-700" : "text-amber-700")}>{job.workSubmittedAt ? `Submitted ${formatDateTime(job.workSubmittedAt)}` : "Not submitted yet"}</p>}
        {job.workPhotos.length === 0 && (
          <p className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-500">
            <Camera className="mt-0.5 size-4 shrink-0 text-zinc-400" />
            None yet. The tradesman adds them from the job, and is told they aren&apos;t paid without both.
          </p>
        )}
        {(job.workPhotos.length > 0 ? halves : []).map(({ phase, photos }) => (
            <div key={phase} data-testid={`admin-work-${phase}`} data-count={photos.length}>
              <p className="text-[12.5px] font-semibold capitalize text-zinc-900">
                {phase} <span className="font-normal text-zinc-500">· {photos.length === 0 ? "none yet" : photos.length}</span>
              </p>
              {photos.length > 0 && (
                <ul className="mt-1.5 grid grid-cols-4 gap-1.5 sm:grid-cols-5">
                  {photos.map((photo) => (
                    <li key={photo.id}>
                      <a href={photo.url} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-inset ring-zinc-900/10" title={`Added ${formatDateTime(photo.addedAt)}${photo.addedBy === "admin" ? " by you" : ""}`}>
                        {photo.kind === "video" ? (
                          <video src={photo.url} muted playsInline preload="metadata" className="size-full bg-zinc-900 object-cover" aria-label={`${phase} video. Opens to play`} />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element -- behind the admin's sign-in
                          <img src={photo.url} alt={`${phase} photo`} className="size-full object-cover" loading="lazy" decoding="async" />
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
      </div>
    </Section>
  );
}
