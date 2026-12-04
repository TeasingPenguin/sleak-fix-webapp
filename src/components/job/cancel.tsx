"use client";

import { CircleSlash } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BRAND } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatIsoDay } from "@/lib/format";
import type { AdminCancel, CustomerCancel, TradeCancel } from "@/lib/types";
import { Button } from "../ui/button";

const box = "rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200";

async function call(url: string, init: Parameters<typeof api>[1], done: string, refresh: () => unknown) {
  try {
    await api(url, init);
    toast.success(done);
    await refresh();
    return true;
  } catch (error) {
    toast.error(errorMessage(error));
    return false;
  }
}

/**
 * The customer's way to cancel a job whose price they accepted. Asking doesn't
 * cancel it: the request waits until the tradesman agrees or we have checked
 * what's been done, and they are told so.
 */
export function CustomerCancelCard({ cancel, url, refresh, readOnly = false }: { cancel: CustomerCancel; url: string; refresh: () => unknown; readOnly?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const ask = async () => {
    setBusy(true);
    if (await call(url, { body: { reason: reason.trim() || undefined } }, "Cancellation requested", refresh)) setAsking(false);
    setBusy(false);
  };
  const withdraw = async () => {
    setBusy(true);
    await call(url, { method: "DELETE" }, "Your job carries on as planned", refresh);
    setBusy(false);
  };

  if (cancel.state === "pending") {
    return (
      <div className={cn(box, "bg-amber-50 ring-amber-200")} data-testid="cancel-pending">
        <p className="text-[14px] font-semibold text-amber-900">Cancellation pending, subject to checks</p>
        <p className="mt-1 text-[13px] leading-relaxed text-amber-900/80">
          {cancel.likelyFine
            ? "You're within your 14 days to cancel and no work has started, so this is allowed. We're just double-checking with the tradesman."
            : "We're checking with the tradesman what, if anything, has been done. We'll let you know here."}
        </p>
        {!readOnly && (
          <Button variant="ghost" size="sm" className="mt-2 -ml-2.5" loading={busy} onClick={() => void withdraw()} data-testid="cancel-withdraw">
            I don&apos;t want to cancel after all
          </Button>
        )}
      </div>
    );
  }

  if (cancel.state === "cancelled") {
    return (
      <div className={box} data-testid="cancel-done">
        <p className="text-[14px] font-semibold text-zinc-900">This job is cancelled</p>
        <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">{BRAND.name} will be in touch about anything you&apos;ve already paid.</p>
        {cancel.note && <p className="mt-1 text-[13px] leading-relaxed text-zinc-700">{cancel.note}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {cancel.state === "refused" && (
        <div className={cn(box, "bg-zinc-50")} data-testid="cancel-refused">
          <p className="text-[14px] font-semibold text-zinc-900">We couldn&apos;t cancel this as you asked</p>
          {cancel.note && <p className="mt-1 text-[13px] leading-relaxed text-zinc-700">{cancel.note}</p>}
          <p className="mt-1 text-[12.5px] text-zinc-500">Your job carries on. Get in touch if you&apos;d like to talk it through.</p>
        </div>
      )}
      {cancel.canAsk && !readOnly && !asking && (
        <Button variant="danger-ghost" size="sm" className="-ml-2.5" onClick={() => setAsking(true)} data-testid="cancel-open">
          <CircleSlash className="size-4" />
          Cancel this job
        </Button>
      )}
      {asking && (
        <div className={box} data-testid="cancel-form">
          <p className="text-[14px] font-semibold text-zinc-900">Ask to cancel this job?</p>
          <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">
            It won&apos;t be cancelled straight away. We check with the tradesman first, then let you know here. Until the tradesman arrives, cancelling is free.
          </p>
          <label htmlFor="cancel-reason" className="mt-3 block text-[13px] font-medium text-zinc-800">
            Why? <span className="font-normal text-zinc-500">(optional, only {BRAND.name} sees this)</span>
          </label>
          <textarea id="cancel-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-xl bg-white p-3 text-[14px] ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500" data-testid="cancel-reason" />
          <div className="mt-2 flex gap-2">
            <Button variant="danger" loading={busy} onClick={() => void ask()} data-testid="cancel-send">
              Ask to cancel
            </Button>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Keep my job
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The tradesman whose job it is: the customer has asked to cancel, and one press agrees. */
export function TradeCancelCard({ cancel, url, refresh, readOnly = false }: { cancel: TradeCancel; url: string; refresh: () => unknown; readOnly?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn(box, "bg-amber-50 ring-amber-200")} data-testid="trade-cancel">
      <p className="text-[14px] font-semibold text-amber-900">The customer has asked to cancel</p>
      <p className="mt-1 text-[13px] leading-relaxed text-amber-900/80">
        Asked {formatDateTime(cancel.askedAt)}. If you agree, the job is cancelled. If you&apos;ve already been out or done any work, tell {BRAND.name} instead, and we&apos;ll check before deciding.
      </p>
      {!readOnly && (
        <Button
          variant="primary"
          size="sm"
          className="mt-2"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await call(url, { body: {} }, "Job cancelled", refresh);
            setBusy(false);
          }}
          data-testid="trade-cancel-agree"
        >
          Agree to cancel
        </Button>
      )}
    </div>
  );
}

/** What the admin checks before deciding: how long since the price was accepted, and whether anything has been started. */
export function AdminCancelCard({ cancel, url, refresh }: { cancel: AdminCancel; url: string; refresh: () => unknown }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const f = cancel.facts;
  const decide = async (yes: boolean) => {
    setBusy(true);
    await call(url, { body: { cancel: yes, note: note.trim() || undefined } }, yes ? "Job cancelled" : "Request turned down", refresh);
    setBusy(false);
  };
  const row = (label: string, value: string, good?: boolean) => (
    <div className="contents">
      <dt className="text-zinc-500">{label}</dt>
      <dd className={cn("font-medium", good === true ? "text-emerald-700" : good === false ? "text-red-700" : "text-zinc-800")}>{value}</dd>
    </div>
  );
  return (
    <div className={cn(box, "bg-red-50/60 ring-red-200")} data-testid="admin-cancel">
      <p className="text-[14px] font-semibold text-red-900">Cancellation requested</p>
      <p className="text-[12.5px] text-red-900/70">Asked {formatDateTime(cancel.askedAt)}. It waits until the tradesman agrees or you decide.</p>
      {cancel.reason && <p className="mt-2 text-[13px] leading-relaxed text-zinc-800">&ldquo;{cancel.reason}&rdquo;</p>}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
        {row("Price accepted", f.daysSinceAccepted === null ? "Not known" : `${f.daysSinceAccepted} ${f.daysSinceAccepted === 1 ? "day" : "days"} ago`)}
        {row("14 days to cancel", !f.household ? "Business customer: doesn't apply" : f.within14 ? "Still inside them" : "Over", f.household ? f.within14 : undefined)}
        {f.household && row("Early start", f.earlyStart === null ? "Not asked" : f.earlyStart ? "They asked for one" : "They chose to wait")}
        {row("Visit", f.visit ? `${formatIsoDay(f.visit.day)}${f.visit.time ? ` at ${f.visit.time}` : ""}${f.visit.passed ? " (passed)" : ""}` : "None agreed", f.visit ? !f.visit.passed : true)}
        {row("Photos of the work", f.workPhotos === 0 ? "None" : String(f.workPhotos), f.workPhotos === 0)}
        {row("Work signed off", f.workSubmitted ? "Yes" : "No", !f.workSubmitted)}
      </dl>
      <p className={cn("mt-2 text-[12.5px] font-medium", f.nothingStarted ? "text-emerald-700" : "text-amber-800")}>
        {f.nothingStarted ? "Nothing looks to have started. Check with the tradesman that they haven't been out." : "Something may have started. Check with the tradesman what's been done before deciding."}
      </p>
      <label htmlFor="cancel-note" className="mt-3 block text-[12.5px] font-medium text-zinc-800">
        Note for the customer <span className="font-normal text-zinc-500">(needed to turn it down)</span>
      </label>
      <textarea id="cancel-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-xl bg-white p-2.5 text-[13.5px] ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500" data-testid="admin-cancel-note" />
      <div className="mt-2 flex gap-2">
        <Button variant="danger" size="sm" loading={busy} onClick={() => void decide(true)} data-testid="admin-cancel-yes">
          Cancel the job
        </Button>
        <Button variant="secondary" size="sm" disabled={busy || note.trim().length < 3} onClick={() => void decide(false)} data-testid="admin-cancel-no">
          Turn it down
        </Button>
      </div>
    </div>
  );
}
