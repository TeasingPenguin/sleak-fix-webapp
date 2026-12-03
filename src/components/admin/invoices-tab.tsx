"use client";

import { Banknote, Check, ExternalLink, MoreHorizontal, ReceiptText, Trash2, Undo2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { VAT_MODES } from "@/lib/categories";
import { api, ApiFailure } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { formatDate, formatPence, plural, todayIso } from "@/lib/format";
import type { InvoiceDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ConfirmDialog, Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";
import { MoneyEditor } from "./charge-editor";
import { PayTo, PhotosCheck } from "./moves";
import { SentInvoice } from "./sent-invoice";

type Listing = { invoices: InvoiceDTO[]; duePence: number; paidPence: number };

const whoFor = (invoice: InvoiceDTO) => invoice.tradesman?.businessName || invoice.tradesman?.name || "Tradesman";

/** Records that an invoice has been paid. Works for any invoice, including one whose job has since been deleted. */
function PayDialog({ invoice, onClose, onPaid }: { invoice: InvoiceDTO | null; onClose: () => void; onPaid: () => Promise<unknown> }) {
  return (
    <Dialog open={invoice !== null} onOpenChange={(open) => !open && onClose()} title="Record a payment" className="sm:max-w-md" sticky>
      {invoice && <PayForm key={invoice.id} invoice={invoice} onClose={onClose} onPaid={onPaid} />}
    </Dialog>
  );
}

function PayForm({ invoice, onClose, onPaid }: { invoice: InvoiceDTO; onClose: () => void; onPaid: () => Promise<unknown> }) {
  const { pending, run } = useAction(onPaid);
  const [today] = useState(() => todayIso(Date.now()));
  const [ref, setRef] = useState(invoice.jobRef || invoice.number);
  const [paidOn, setPaidOn] = useState(today);
  const [anyway, setAnyway] = useState(false);
  const photosIn = invoice.photos.before > 0 && invoice.photos.after > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!photosIn && !anyway) return;
    const payment = { paidOn: paidOn || today, ref: ref.trim(), ...(photosIn ? {} : { withoutPhotos: true }) };
    const ok = await run("pay", () => api(`/api/admin/invoices/${invoice.id}`, { method: "PATCH", body: { action: "pay", payment } }), `${invoice.number} marked as paid`);
    if (ok) onClose();
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" data-testid="payment-dialog" noValidate>
      <DialogHeader title={`Pay ${whoFor(invoice)}`} subtitle={`${invoice.number} · ${invoice.jobRef} ${invoice.jobTitle}`} />
      <div className="scroll-slim min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div>
          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Amount</p>
          <p className="text-[32px] font-semibold tabular-nums leading-none tracking-tight text-zinc-900" data-testid="payment-amount">
            {formatPence(invoice.totalPence)}
          </p>
        </div>
        {invoice.tradesman && <PayTo tradesmanId={invoice.tradesman.id} />}
        <SentInvoice invoice={invoice} />
        <PhotosCheck photos={invoice.photos} anyway={anyway} onAnyway={setAnyway} />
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
        <Button variant="ghost" onClick={onClose} disabled={pending === "pay"}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={pending === "pay"} disabled={!photosIn && !anyway} data-testid="confirm-payment">
          <Check className="size-4" />
          Mark as paid
        </Button>
      </footer>
    </form>
  );
}

function InvoiceCard({ invoice, refresh, onOpenJob, onPay }: { invoice: InvoiceDTO; refresh: () => Promise<unknown>; onOpenJob: (jobId: string) => void; onPay: () => void }) {
  const { pending, run } = useAction(refresh);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const paid = invoice.status === "paid";

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2 }}
      data-testid="invoice-card"
      data-status={invoice.status}
      data-number={invoice.number}
      className={cn("rounded-2xl p-4 ring-1 ring-inset", paid ? "bg-zinc-50 ring-zinc-200" : "bg-white ring-zinc-200")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14.5px] font-semibold text-zinc-900">{whoFor(invoice)}</p>
          <p className="mt-0.5 truncate text-[12.5px] text-zinc-500">
            <span className="font-mono tracking-wide">{invoice.number}</span> · {invoice.jobRef} {invoice.jobTitle}
          </p>
        </div>
        <Menu
          trigger={
            <button type="button" aria-label="More actions" className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" data-testid="invoice-menu">
              <MoreHorizontal className="size-4" />
            </button>
          }
        >
          {invoice.jobId && (
            <MenuItem icon={<ExternalLink className="size-4" />} onSelect={() => onOpenJob(invoice.jobId as string)}>
              Open {invoice.jobRef}
            </MenuItem>
          )}
          {paid && (
            <MenuItem icon={<Undo2 className="size-4" />} hint="If it was recorded by mistake" onSelect={() => void run("unpay", () => api(`/api/admin/invoices/${invoice.id}`, { method: "PATCH", body: { action: "unpay" } }), `${invoice.number} put back to unpaid`)} testId="invoice-unpay">
              Put back to unpaid
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem tone="danger" icon={<Trash2 className="size-4" />} onSelect={() => setConfirmDelete(true)}>
            Delete
          </MenuItem>
        </Menu>
      </div>

      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          {paid ? (
            <p className="text-xl font-semibold tabular-nums tracking-tight text-zinc-900">{formatPence(invoice.totalPence)}</p>
          ) : (
            <MoneyEditor
              size="lg"
              valuePence={invoice.amountPence}
              allowEmpty={false}
              label={`The amount of ${invoice.number}`}
              testId="invoice-amount"
              onSave={async (pence) => {
                await api(`/api/admin/invoices/${invoice.id}`, { method: "PATCH", body: { action: "update", amountPence: pence } });
                await refresh();
              }}
            />
          )}
          <p className="text-[12px] text-zinc-500">
            {invoice.vatMode === "none" ? VAT_MODES.none.label : invoice.vatMode === "plus" ? `Plus ${formatPence(invoice.vatPence)} VAT: ${formatPence(invoice.totalPence)} in all` : `Includes ${formatPence(invoice.vatPence)} VAT`}
            {invoice.supplierRef ? ` · their ref ${invoice.supplierRef}` : ""}
          </p>
        </div>
        {paid ? (
          <Badge tone="teal">
            <Check className="size-3" />
            Paid {invoice.paidAt ? formatDate(invoice.paidAt) : ""}
          </Badge>
        ) : (
          <Button variant="primary" size="sm" className="h-9 px-3.5" onClick={onPay} disabled={pending !== null} data-testid="record-payment">
            <Banknote className="size-4" />
            Record payment
          </Button>
        )}
      </div>

      <SentInvoice invoice={invoice} />
      {paid && invoice.paidRef && <p className="mt-2 truncate text-[12px] text-zinc-500">Reference {invoice.paidRef}</p>}
      {!paid && invoice.tradesman && (
        <p className={cn("mt-2.5 text-[12px]", invoice.tradesman.hasBank ? (invoice.tradesman.bankChecked ? "text-emerald-700" : "text-amber-700") : "text-amber-700")}>
          {invoice.tradesman.hasBank ? (invoice.tradesman.bankChecked ? "Bank details on file and checked" : "Bank details on file, not checked yet") : "No bank details on file yet"}
        </p>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${invoice.number}?`}
        body={paid ? "This is your record of a payment you made. Deleting it removes it from the tradesman's account as well." : "The tradesman will no longer see it as owed. You can raise it again from the job."}
        confirmLabel="Delete invoice"
        loading={pending === "delete"}
        onConfirm={async () => {
          await run("delete", () => api(`/api/admin/invoices/${invoice.id}`, { method: "DELETE" }), "Invoice deleted");
          setConfirmDelete(false);
        }}
      />
    </motion.li>
  );
}

/** What is owed to tradesmen and what has been paid. Each invoice is raised when its job is marked complete. */
export function InvoicesTab({ open, refresh, onOpenJob }: { open: boolean; refresh: () => unknown; onOpenJob: (jobId: string) => void }) {
  const query = useSWR<Listing, ApiFailure>(open ? "/api/admin/invoices" : null, (url: string) => api(url), { refreshInterval: 6000 });
  const [paying, setPaying] = useState<InvoiceDTO | null>(null);
  const refreshAll = () => Promise.all([query.mutate(), refresh()]);
  const invoices = query.data?.invoices ?? [];
  const due = invoices.filter((i) => i.status === "due");
  const paid = invoices.filter((i) => i.status === "paid");

  return (
    <>
      <p className="px-1 text-[13px] leading-relaxed text-zinc-600">
        An invoice is raised for the agreed price when a job is marked complete. The tradesman then uploads theirs, or has one made. Check it, pay them from your bank, then record it here. They see the same list in their account.
      </p>

      <div className="grid grid-cols-2 gap-3" data-testid="invoice-sums">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">To pay</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-zinc-900" data-testid="sum-due">
            {formatPence(query.data?.duePence ?? 0)}
          </p>
          <p className="text-[12px] text-zinc-500">{plural(due.length, "invoice")}</p>
        </div>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Paid</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-teal-700" data-testid="sum-paid">
            {formatPence(query.data?.paidPence ?? 0)}
          </p>
          <p className="text-[12px] text-zinc-500">{plural(paid.length, "invoice")}</p>
        </div>
      </div>

      {query.isLoading ? (
        <div className="space-y-3" aria-hidden="true">
          <div className="skeleton h-28 rounded-2xl" />
          <div className="skeleton h-28 rounded-2xl" />
        </div>
      ) : invoices.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-zinc-300 px-4 py-10 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">
            <ReceiptText className="size-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-zinc-900">No invoices yet</p>
          <p className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-zinc-500">Award a job, mark it complete, and what you owe the tradesman appears here.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false}>
            {invoices.map((invoice) => (
              <InvoiceCard key={invoice.id} invoice={invoice} refresh={refreshAll} onOpenJob={onOpenJob} onPay={() => setPaying(invoice)} />
            ))}
          </AnimatePresence>
        </ul>
      )}

      <PayDialog invoice={paying} onClose={() => setPaying(null)} onPaid={refreshAll} />
    </>
  );
}
