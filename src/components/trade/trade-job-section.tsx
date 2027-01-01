"use client";

import { CalendarClock, Check, CircleCheck, CircleCheckBig, FileText, Hammer, KeyRound, MapPin, MapPinned, Pencil, ReceiptText, Trophy, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ScopeLists } from "@/components/job/scope";
import { StartDate } from "@/components/job/start-date";
import { Section } from "@/components/job/job-detail";
import { QuoteForm } from "@/components/job/quote-form";
import { QuoteTerms } from "@/components/job/quote-summary";
import { BRAND } from "@/lib/brand";
import { api } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { formatIsoDay, formatPence, timeAgo } from "@/lib/format";
import type { Scope } from "@/lib/scope";
import { allTicked, BOOK_IDS, bookStatements, TERMS_PATH, TRADE_PAY_WORDS } from "@/lib/terms";
import type { TradeJob } from "@/lib/types";
import { Button } from "../ui/button";
import { ConfirmDialog, Dialog } from "../ui/dialog";
import { TickBox, toggled } from "../ui/tick";
import { WorkPhotos } from "./work-photos";
import { TradeCancelCard } from "@/components/job/cancel";
import { ReviewCard, SleakReviews } from "@/components/job/reviews";

/**
 * The boxes a tradesman ticks to take a job on: the standard they'll work to,
 * that they are insured and qualified for it, that extras are agreed first,
 * that they'll put their own work right, that they aren't paid without
 * before and after photos, and that the customer pays the business. `booking` is true when ticking them also books the
 * job in; false when it was booked in for them and this is them agreeing.
 */
function BookDialog({ asked, scope, open, booking, price, busy, onClose, onAgree }: { asked: Scope; scope: Scope; open: boolean; booking: boolean; price: string; busy: boolean; onClose: () => void; onAgree: (ticked: string[]) => void }) {
  const title = booking ? "Book this job in" : "Confirm the terms for this job";
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()} title={title} hideClose className="sm:max-w-md" variant="modal">
      {/* Only there while the window is open, so the boxes start empty every time it is opened. */}
      <BookBoxes asked={asked} scope={scope} title={title} booking={booking} price={price} busy={busy} onClose={onClose} onAgree={onAgree} />
    </Dialog>
  );
}

function BookBoxes({ asked, scope, title, booking, price, busy, onClose, onAgree }: { asked: Scope; scope: Scope; title: string; booking: boolean; price: string; busy: boolean; onClose: () => void; onAgree: (ticked: string[]) => void }) {
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="book-dialog">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 sm:p-6">
        <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
          {booking ? `You're taking this job on at ${price}, working for ${BRAND.company}. Tick each box to book it in.` : `${BRAND.name} booked this in for you at ${price}. Tick each box to confirm you're happy with the terms.`}
        </p>
        <div className="mt-4 space-y-2" data-testid="book-scopes">
          <ScopeLists scope={asked} included="The customer wants included" excluded="The customer wants left out" className="" testId="book-asked" />
          <ScopeLists scope={scope} included="Included in your price" excluded="Not included" className="" testId="book-scope" />
        </div>
        <div className="mt-4 space-y-2">
          {bookStatements().map((statement) => (
            <TickBox key={statement.id} testId={`tick-${statement.id}`} disabled={busy} checked={ticked.includes(statement.id)} onChange={(on) => setTicked((now) => toggled(now, statement.id, on))}>
              {statement.text}
            </TickBox>
          ))}
        </div>
        <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-sky-950 ring-1 ring-inset ring-sky-200" data-testid="trade-pay">
          {TRADE_PAY_WORDS}
        </p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-500">
          These are part of{" "}
          <a href={TERMS_PATH.tradesman} target="_blank" rel="noreferrer" className="font-medium text-brand-700 underline underline-offset-2">
            the terms for tradesmen
          </a>
          . The customer pays {BRAND.company}, and {BRAND.company} pays you.
        </p>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe sm:px-6">
        <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-xl px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100">
          Cancel
        </button>
        <Button variant="primary" size="md" loading={busy} disabled={!allTicked(BOOK_IDS, ticked)} onClick={() => onAgree(ticked)} data-testid="book-confirm">
          <Check className="size-4" />
          {booking ? "Book it in" : "I agree"}
        </Button>
      </div>
    </div>
  );
}

/**
 * What a tradesman sees under the brief: the form to send their best price,
 * or their price as it stands, or (once they have the job) where to go.
 */
function TradeJobBody({
  job,
  api: base,
  now,
  refresh,
  onBehalf,
  draftOwner,
  onOpenAccount,
}: {
  job: TradeJob;
  chat?: boolean;
  draftOwner?: string;
  api: string;
  now: number;
  refresh: () => unknown;
  /** Set when the admin is previewing: whoever they are acting for. */
  onBehalf?: string;
  /** Opens the tradesman's account, where their invoices are. */
  onOpenAccount?: () => void;
}) {
  const { pending, run } = useAction(refresh);
  const [editing, setEditing] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [confirm, setConfirm] = useState<null | "hand_back" | "finish" | "book" | "agree" | "book_for">(null);
  const quote = job.myQuote && job.myQuote.status !== "withdrawn" ? job.myQuote : null;

  if (job.won && job.award) {
    const price = formatPence(job.myQuote?.amountPence ?? 0);
    const progress = (action: "confirm" | "hand_back" | "finish" | "agree", message: string, agree?: string[]) =>
      run(action, () => api(`${base}/jobs/${job.id}/progress`, { body: { action, ...(agree ? { agree } : {}) } }), message);
    const done = job.status === "completed";
    const underWay = job.status === "in_progress";
    const photosIn = Boolean(job.work && job.work.before.length > 0 && job.work.after.length > 0);
    return (
      <Section title={done ? "Job finished" : "This job is yours"}>
        {onBehalf && (
          <p className="mb-3 rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white">
            You&apos;re previewing as {onBehalf}. Anything you press here is done for them and recorded as done by you.
          </p>
        )}
        <div className={cn("rounded-2xl p-4 text-white", done ? "bg-sky-700" : "bg-emerald-600")} data-testid="won-card" data-status={job.status}>
          <p className="flex items-center gap-2 text-[15px] font-semibold">
            {done ? <CircleCheckBig className="size-4" /> : underWay ? <Hammer className="size-4" /> : <Trophy className="size-4" />}
            {done ? "Work marked finished" : underWay ? `You're on this job at ${price}` : `Your price of ${price} was accepted`}
          </p>
          <p className={cn("mt-1 text-[13px] leading-relaxed", done ? "text-sky-50" : "text-emerald-50")}>
            {done
              ? photosIn && job.work?.submittedAt
                ? "Evidence received. Check your account for any invoices due."
                : "Add and submit your before and after evidence below."
              : underWay
                ? "Thanks for confirming. Add your photos or videos below, and tell us here when the work is done."
                : "The customer has said yes. Confirm you'll take it and it's booked in. If you can't after all, hand it back so someone else can."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {job.status === "awarded" && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-9 px-3.5"
                  loading={pending === "confirm"}
                  onClick={() => setConfirm(onBehalf ? "book_for" : "book")}
                  data-testid="confirm-job"
                >
                  <Check className="size-4" />
                  Book it in
                </Button>
                <Button variant="ghost" size="sm" className="h-9 text-white hover:bg-white/15 active:bg-white/20" onClick={() => setConfirm("hand_back")} data-testid="hand-back">
                  I can&apos;t do it
                </Button>
              </>
            )}
            {underWay && (
              <>
                <Button variant="secondary" size="sm" className="h-9 px-3.5" disabled={!!job.notBefore} onClick={() => setConfirm("finish")} data-testid="finish-job">
                  <CircleCheckBig className="size-4" />
                  Mark as finished
                </Button>
                <Button variant="ghost" size="sm" className="h-9 text-white hover:bg-white/15 active:bg-white/20" onClick={() => setConfirm("hand_back")} data-testid="hand-back">
                  Hand it back
                </Button>
              </>
            )}
            {done && onOpenAccount && (
              <Button variant="secondary" size="sm" className="h-9 px-3.5" onClick={onOpenAccount} data-testid="see-invoice">
                <ReceiptText className="size-4" />
                {job.work?.submittedAt ? "Send your invoice" : "See what you're owed"}
              </Button>
            )}
          </div>
        </div>
        {job.toAgree && (
          <div className="mt-3 rounded-2xl bg-amber-50 p-4 ring-1 ring-inset ring-amber-200" data-testid="trade-to-agree">
            <p className="flex items-center gap-2 text-[14px] font-semibold text-amber-950">
              <FileText className="size-4 shrink-0 text-amber-600" />
              Please confirm the terms for this job
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-amber-900">
              {onBehalf
                ? `It was booked in for ${onBehalf}. They are asked to tick the terms themselves when they open it: only they can.`
                : `${BRAND.name} booked this in for you. Have a look at the terms and tick them yourself.`}
            </p>
            {!onBehalf && (
              <Button variant="primary" size="sm" className="mt-3 h-9 px-3.5" onClick={() => setConfirm("agree")} data-testid="agree-job">
                See the terms
              </Button>
            )}
          </div>
        )}
        {job.notBefore && (
          <p className="mt-3 flex gap-2.5 rounded-2xl bg-sky-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-sky-950 ring-1 ring-inset ring-sky-200" data-testid="not-before">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-sky-600" />
            <span>
              Don&apos;t start, or buy materials, before <strong className="font-semibold">{formatIsoDay(job.notBefore)}</strong>. The customer can still change their mind until
              then. {BRAND.name} will tell you if that changes.
            </span>
          </p>
        )}
        {job.myQuote && <ScopeLists scope={job.myQuote.scope} included="Included in your price" excluded="Not included" className="mt-3" testId="my-scope" />}
        {job.dispatch && (
          <p className="mt-3 rounded-xl bg-sky-50 p-3 text-sm text-sky-950">
            Assigned to {job.dispatch.crew || "whole company"} {job.dispatch.van && "· " + job.dispatch.van} · {job.dispatch.minutes} min on site · {job.dispatch.travel} min travel
          </p>
        )}
        {job.start && <StartDate start={job.start} notBefore={job.notBefore} other="The customer" url={`${base}/jobs/${job.id}/start`} refresh={refresh} className="mt-3" />}
        <WorkPhotos job={job} api={base} refresh={refresh} className="mt-3" />
        <BookDialog
          asked={job.scope}
          scope={job.myQuote?.scope ?? { included: "", excluded: "" }}
          key={confirm === "agree" ? "agree" : "book"}
          open={confirm === "book" || confirm === "agree"}
          booking={confirm !== "agree"}
          price={price}
          busy={pending === "confirm" || pending === "agree"}
          onClose={() => setConfirm(null)}
          onAgree={async (ticked) => {
            if (confirm === "agree") await progress("agree", "Thanks. That's confirmed", ticked);
            else await progress("confirm", "Booked in. It's yours", ticked);
            setConfirm(null);
          }}
        />
        <ConfirmDialog
          open={confirm === "book_for"}
          onOpenChange={(open) => !open && setConfirm(null)}
          title={`Book it in for ${onBehalf ?? "them"}?`}
          body="The job moves to In progress. They are asked to tick the terms themselves the next time they open it: that part is theirs to do."
          confirmLabel="Book it in"
          tone="primary"
          loading={pending === "confirm"}
          onConfirm={async () => {
            await progress("confirm", "Booked in for them");
            setConfirm(null);
          }}
        />
        <ConfirmDialog
          open={confirm === "hand_back"}
          onOpenChange={(open) => !open && setConfirm(null)}
          title="Hand this job back?"
          body={`It goes back out to other tradesmen and your price is withdrawn. Only do this if you really can't do it, and give ${BRAND.name} a ring if it's short notice.`}
          confirmLabel="Hand it back"
          loading={pending === "hand_back"}
          onConfirm={async () => {
            await progress("hand_back", "Handed back");
            setConfirm(null);
          }}
        />
        <ConfirmDialog
          open={confirm === "finish"}
          onOpenChange={(open) => !open && setConfirm(null)}
          title="Is the work all done?"
          body={
            photosIn
              ? "Confirm all work is finished. This can send the customer a bill."
              : "Before or after evidence is missing. Only confirm if the work is finished. This can send the customer a bill."
          }
          confirmLabel="Yes, it's finished"
          tone="primary"
          loading={pending === "finish"}
          onConfirm={async () => {
            await progress("finish", "Marked as finished");
            setConfirm(null);
          }}
        />
        <dl className="mt-4 space-y-3.5">
          <div className="flex gap-3">
            <MapPin className="mt-0.5 size-4 shrink-0 text-zinc-400" />
            <div>
              <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Address</dt>
              <dd className="text-[14.5px] font-medium text-zinc-900">{[job.award.addressLine, job.award.postcode].filter(Boolean).join(", ") || job.areaLabel}</dd>
              <dd>
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${job.lat},${job.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[13px] font-medium text-brand-700 underline-offset-2 hover:underline"
                >
                  Get directions
                </a>
              </dd>
            </div>
          </div>
          {job.award.customerName && (
            <div className="flex gap-3">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <div>
                <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Ask for</dt>
                <dd className="text-[14.5px] text-zinc-900">{job.award.customerName}</dd>
              </div>
            </div>
          )}
          {job.award.accessNotes && (
            <div className="flex gap-3">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <div>
                <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Access</dt>
                <dd className="whitespace-pre-line text-[14px] text-zinc-800">{job.award.accessNotes}</dd>
              </div>
            </div>
          )}
        </dl>
      </Section>
    );
  }

  const where = (
    <p className="mt-4 flex gap-2.5 rounded-2xl bg-brand-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-brand-900 ring-1 ring-inset ring-brand-200/70">
      <MapPinned className="mt-0.5 size-4 shrink-0 text-brand-600" />
      <span>The pin shows the rough area ({job.outcode || job.town}), not the house. You get the full address if the job is yours.</span>
    </p>
  );

  if (job.status !== "open") {
    const text =
      quote?.status === "declined"
        ? "This one went to someone else. Thanks for pricing it."
        : job.status === "paused"
          ? "This job is on hold for now. Your price is kept and nothing more is needed from you."
          : "This job is closed.";
    return (
      <Section title="Your price">
        {quote && <p className="text-2xl font-semibold tabular-nums tracking-tight text-zinc-400">{formatPence(quote.amountPence)}</p>}
        <p className="mt-1 text-[14px] leading-relaxed text-zinc-600">{text}</p>
      </Section>
    );
  }

  if (quote && !editing) {
    return (
      <Section title="Your price">
        <div className="rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200" data-testid="my-quote">
          <div className="flex items-end justify-between gap-3">
            <p className="text-[32px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900">{formatPence(quote.amountPence)}</p>
            <p className="text-[12.5px] text-zinc-500">
              {quote.submittedBy === "admin" ? `Entered by ${BRAND.name}` : "Sent"} {timeAgo(quote.updatedAt, now)}
            </p>
          </div>
          <QuoteTerms quote={quote} className="mt-3" />
          <ScopeLists scope={quote.scope} included="Included in your price" excluded="Not included" className="mt-3" testId="my-scope" />
          {quote.validUntil && <p className="text-sm">Price valid until {quote.validUntil}. Update it to extend the offer.</p>}
          {quote.stale && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-300" data-testid="price-stale">
              The customer has changed what they want. Check their lists, then update your price. They can&apos;t accept it until you do.
            </p>
          )}
          {quote.note && <p className="mt-3 text-[13.5px] leading-relaxed text-zinc-700">&ldquo;{quote.note}&rdquo;</p>}
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" size="sm" className="h-9" onClick={() => setEditing(true)} data-testid="edit-quote">
              <Pencil className="size-3.5" />
              Change price
            </Button>
            <Button variant="ghost" size="sm" className="h-9" onClick={() => setConfirmWithdraw(true)} data-testid="withdraw-quote">
              <Undo2 className="size-3.5" />
              Withdraw
            </Button>
          </div>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-zinc-500">You&apos;ll hear from {BRAND.name} if your price is chosen. You can change it any time before then.</p>
        {where}
        <ConfirmDialog
          open={confirmWithdraw}
          onOpenChange={setConfirmWithdraw}
          title="Withdraw your price?"
          body="You'll no longer be considered for this job. You can send a new price while it's still open."
          confirmLabel="Withdraw"
          loading={pending === "withdraw"}
          onConfirm={async () => {
            await run("withdraw", () => api(`${base}/jobs/${job.id}/quote`, { method: "DELETE" }), "Price withdrawn");
            setConfirmWithdraw(false);
          }}
        />
      </Section>
    );
  }

  return (
    <Section title={quote ? "Change your price" : "Send your best price"}>
      {onBehalf && (
        <p className="mb-3 rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white">
          You&apos;re previewing as {onBehalf}. A price sent from here is saved for them and marked as entered by you.
        </p>
      )}
      <QuoteForm
        draftKey={onBehalf || !draftOwner ? undefined : draftOwner + ":" + job.id + ":" + job.scopeVersion + ":" + (quote?.revision ?? 0)}
        job={job}
        initial={quote}
        now={now}
        needsScope={!onBehalf}
        submitLabel={quote ? "Update price" : "Send price"}
        onCancel={quote ? () => setEditing(false) : undefined}
        onSubmit={async (input) => {
          await api(`${base}/jobs/${job.id}/quote`, { method: "PUT", body: input });
          await refresh();
          setEditing(false);
          toast.success(quote ? "Price updated" : "Price sent");
        }}
      />
      {where}
    </Section>
  );
}

/**
 * A job as a tradesman sees it: who the customer is as far as they may know
 * (one letter, and how other tradesmen rated them), what to do next, and once
 * it's finished, their review of the customer.
 */
export function TradeJobSection(props: Parameters<typeof TradeJobBody>[0]) {
  const { job, api: base, refresh, onBehalf } = props;
  const name = job.award?.customerName;
  return (
    <>
      {props.chat && job.status === "open" && !job.myQuote && (
        <button
          type="button"
          className="mb-3 rounded-lg bg-orange-50 px-3 py-2 text-sm font-semibold"
          onClick={async () => {
            try {
              await api(base + "/inbox", { body: { job: job.id, channel: "survey", action: "survey" } });
              toast.success("Survey requested. Follow it in your inbox.");
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Try again");
            }
          }}
        >
          Request a survey before pricing
        </button>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 px-3.5 py-2.5 ring-1 ring-inset ring-zinc-200" data-testid="customer-about">
        <span className="text-[12px] font-medium uppercase tracking-wider text-zinc-400">Customer</span>
        {name ? (
          <span className="text-[14px] font-semibold text-zinc-900">{name}</span>
        ) : job.customer.initial ? (
          <span className="text-[14px] font-semibold text-zinc-900" aria-label="Name hidden until the job is yours">
            {job.customer.initial}
            <span className="select-none blur-[3px]" aria-hidden="true">
              xxxxx
            </span>
          </span>
        ) : null}
        {job.customer.sleak ? <SleakReviews summary={job.customer.sleak} url={job.customer.reviewsUrl} /> : <span className="text-[12.5px] text-zinc-500">No reviews yet</span>}
      </div>
      {job.cancel && (
        <div className="mb-3">
          <TradeCancelCard cancel={job.cancel} url={`${base}/jobs/${job.id}/cancel`} refresh={refresh} readOnly={Boolean(onBehalf)} />
        </div>
      )}
      <TradeJobBody {...props} />
      {job.review && !onBehalf && (
        <div className="mt-3">
          <ReviewCard slot={job.review} by="tradesman" url={`${base}/jobs/${job.id}/review`} onDone={refresh} />
        </div>
      )}
    </>
  );
}
