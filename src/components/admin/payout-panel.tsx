"use client";

import { CirclePause, CirclePlay, CreditCard, RotateCcw, Send } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatPence } from "@/lib/format";
import type { AdminJob, InvoiceDTO, PayoutDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { ConfirmDialog } from "../ui/dialog";

/**
 * Paying the tradesman through Stripe (payouts.ts; Jordan, 11 December 2026), inside the invoice card of the
 * admin's job window. It says where the automatic payout has got to, or what it is waiting for, and gives the
 * admin the say: stop it, let it go, pay by Stripe now, or record that a sent one was reversed in Stripe.
 * Paying by bank transfer is still "Record payment" beside it, with a note; that calls off anything waiting.
 */
export function PayoutPanel({
  job,
  invoice,
  payout,
  pending,
  run,
}: {
  job: AdminJob;
  invoice: InvoiceDTO;
  payout: PayoutDTO;
  pending: string | null;
  run: (key: string, change: () => Promise<unknown>, success?: string) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState(false);
  const [withoutPhotos, setWithoutPhotos] = useState(false);
  if (!payout.available) return null;
  const send = (action: string, extra: Record<string, unknown> = {}) => api(`/api/admin/jobs/${job.id}/payout`, { method: "POST", body: { action, ...extra } });
  const name = invoice.tradesman?.businessName || invoice.tradesman?.name || "the tradesman";
  const photosIn = invoice.photos.before > 0 && invoice.photos.after > 0;
  const canPayNow = invoice.status === "due" && payout.linked === "ready" && ["waiting", "scheduled", "stopped", "failed"].includes(payout.state);

  const line = (() => {
    switch (payout.state) {
      case "scheduled":
        return { tone: "violet", text: `Paid by Stripe on ${payout.dueAt ? formatDateTime(payout.dueAt) : "its date"}, unless you stop it.` };
      case "stopped":
        return { tone: "amber", text: payout.reason ?? "Stopped." };
      case "sending":
        return { tone: "violet", text: "Going through Stripe now." };
      case "sent":
        return { tone: "teal", text: `Sent by Stripe${payout.amountPence !== null ? `: ${formatPence(payout.amountPence)}` : ""}${payout.transferId ? ` (${payout.transferId})` : ""}.${payout.error ? ` ${payout.error}` : ""}` };
      case "failed":
        return { tone: "red", text: payout.error ?? "The payout didn't go." };
      case "reversed":
        return { tone: "zinc", text: "A Stripe payout was reversed. Pay them again, by Stripe or by hand." };
      case "paid":
        return null;
      default:
        return { tone: "zinc", text: payout.reason ?? "" };
    }
  })();
  if (!line && payout.state === "paid") return null;

  return (
    <div className="mt-3 rounded-xl bg-zinc-50 px-3 py-2.5 ring-1 ring-inset ring-zinc-200" data-testid="payout" data-state={payout.state} data-linked={payout.linked}>
      <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-zinc-500">
        <CreditCard className="size-3.5" />
        Stripe payout
      </p>
      {line && (
        <p
          className={cn(
            "mt-1 break-words text-[13px] leading-relaxed",
            line.tone === "violet" && "text-violet-800",
            line.tone === "amber" && "text-amber-800",
            line.tone === "teal" && "text-teal-800",
            line.tone === "red" && "text-red-700",
            line.tone === "zinc" && "text-zinc-600",
          )}
          data-testid="payout-line"
        >
          {line.text}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {(payout.state === "scheduled" || (payout.state === "waiting" && invoice.status === "due")) && (
          <Button variant="secondary" size="sm" className="h-8" loading={pending === "payout-stop"} onClick={() => void run("payout-stop", () => send("stop"), "Automatic payout stopped")} data-testid="payout-stop">
            <CirclePause className="size-3.5" />
            {payout.state === "scheduled" ? "Stop" : "Don't pay automatically"}
          </Button>
        )}
        {payout.state === "stopped" && (
          <Button variant="secondary" size="sm" className="h-8" loading={pending === "payout-resume"} onClick={() => void run("payout-resume", () => send("resume"), "Automatic payout back on")} data-testid="payout-resume">
            <CirclePlay className="size-3.5" />
            Resume
          </Button>
        )}
        {canPayNow && (
          <Button variant="secondary" size="sm" className="h-8" onClick={() => setAsking(true)} data-testid="payout-now">
            <Send className="size-3.5" />
            {payout.state === "failed" ? "Try again now" : "Pay by Stripe now"}
          </Button>
        )}
        {payout.state === "sent" && (
          <Button variant="ghost" size="sm" className="h-8" loading={pending === "payout-reversed"} onClick={() => void run("payout-reversed", () => send("reversed"), "Payout marked as reversed")} data-testid="payout-reversed">
            <RotateCcw className="size-3.5" />
            It&apos;s been reversed
          </Button>
        )}
      </div>
      {invoice.status === "due" && payout.linked !== "ready" && (
        <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">They can link Stripe from their account, under Bank. Until then, pay by bank transfer and record it.</p>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        tone="primary"
        title={`Pay ${name} by Stripe now?`}
        body={
          <>
            <span className="block">
              {formatPence(invoice.totalPence)} goes from your Stripe balance to theirs straight away, for {invoice.number}
              {job.bill.pricePence === null || job.bill.duePence > 0 ? ", although the customer hasn't paid in full yet" : ""}. It marks the invoice paid today.
            </span>
            {!photosIn && (
              <label className="mt-3 flex items-start gap-2 text-zinc-700">
                <input type="checkbox" className="mt-1" checked={withoutPhotos} onChange={(event) => setWithoutPhotos(event.target.checked)} data-testid="payout-without-photos" />
                <span>Pay anyway: their before and after photos aren&apos;t in.</span>
              </label>
            )}
          </>
        }
        confirmLabel="Pay now"
        loading={pending === "payout-now"}
        onConfirm={() =>
          void run("payout-now", () => send("now", { withoutPhotos: !photosIn && withoutPhotos }), `Paid ${name} by Stripe`).then((done) => {
            if (done) setAsking(false);
          })
        }
      />
    </div>
  );
}
