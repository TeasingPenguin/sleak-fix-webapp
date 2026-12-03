"use client";

import { Landmark, Pencil, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { BankForm, ProfileForm } from "@/components/account/forms";
import { api, ApiFailure } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { formatDate, formatPence } from "@/lib/format";
import type { TradePaymentView, TradesmanDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { ConfirmDialog, Dialog, DialogHeader } from "../ui/dialog";

function Block({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-zinc-100 px-5 py-5 first:border-t-0 sm:px-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Everything the admin holds for paying one tradesman: bank details in full,
 * the details they keep on file, and what they're owed. The admin can fill
 * any of it in for a tradesman who would rather not do it themselves.
 */
export function PaymentDetailsDialog({ tradesman, onClose, refresh }: { tradesman: TradesmanDTO | null; onClose: () => void; refresh: () => unknown }) {
  return (
    <Dialog open={tradesman !== null} onOpenChange={(open) => !open && onClose()} title="Payment details" className="sm:max-w-xl">
      {tradesman && <Body key={tradesman.id} tradesman={tradesman} refresh={refresh} />}
    </Dialog>
  );
}

function Body({ tradesman, refresh }: { tradesman: TradesmanDTO; refresh: () => unknown }) {
  const base = `/api/t/${tradesman.urlKey}`;
  const query = useSWR<TradePaymentView, ApiFailure>(`/api/admin/tradesmen/${tradesman.id}/payment`, (url: string) => api(url), { revalidateOnFocus: false });
  const refreshAll = () => Promise.all([query.mutate(), refresh()]);
  const { pending, run } = useAction(refreshAll);
  const [editingBank, setEditingBank] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const data = query.data;
  const bank = data?.bank ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="payment-details">
      <DialogHeader title={tradesman.businessName || tradesman.name} subtitle="Where to pay them, and the details they keep on file" />
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!data ? (
          <div className="space-y-3 p-5" aria-hidden="true">
            <div className="skeleton h-28 rounded-2xl" />
            <div className="skeleton h-40 rounded-2xl" />
          </div>
        ) : (
          <>
            <Block
              title="Bank details"
              action={
                bank && !editingBank ? (
                  <Badge tone={bank.checkedAt ? "green" : "amber"}>
                    {bank.checkedAt ? <ShieldCheck className="size-3" /> : <ShieldAlert className="size-3" />}
                    {bank.checkedAt ? "Checked" : "Not checked"}
                  </Badge>
                ) : undefined
              }
            >
              {bank && !editingBank ? (
                <div data-testid="bank-on-file" data-checked={bank.checkedAt !== null}>
                  <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 rounded-2xl bg-zinc-50 p-4 text-[14px] ring-1 ring-inset ring-zinc-200">
                    <dt className="text-zinc-500">Name</dt>
                    <dd className="min-w-0 truncate font-medium text-zinc-900">{bank.accountName}</dd>
                    <CopyButton text={bank.accountName} variant="ghost" size="icon-sm" aria-label="Copy the account name" />
                    <dt className="text-zinc-500">Sort code</dt>
                    <dd className="font-mono font-medium tabular-nums text-zinc-900">{bank.sortCode}</dd>
                    <CopyButton text={bank.sortCode.replace(/-/g, "")} variant="ghost" size="icon-sm" aria-label="Copy the sort code" />
                    <dt className="text-zinc-500">Account</dt>
                    <dd className="font-mono font-medium tabular-nums text-zinc-900" data-testid="bank-account-number">
                      {bank.accountNumber}
                    </dd>
                    <CopyButton text={bank.accountNumber} variant="ghost" size="icon-sm" aria-label="Copy the account number" />
                  </dl>
                  <p className={cn("mt-2.5 text-[12.5px] leading-relaxed", bank.checkedAt ? "text-zinc-500" : "text-amber-800")}>
                    {bank.checkedAt
                      ? `${bank.updatedBy === "admin" ? "Entered by you" : "Entered by them"} on ${formatDate(bank.updatedAt)}. Checked ${formatDate(bank.checkedAt)}.`
                      : `They entered these themselves on ${formatDate(bank.updatedAt)}. Ring them on a number you already have and read the details back before you send any money.`}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!bank.checkedAt && (
                      <Button
                        variant="primary"
                        size="sm"
                        className="h-9"
                        loading={pending === "check"}
                        onClick={() => void run("check", () => api(`/api/admin/tradesmen/${tradesman.id}/payment`, { method: "POST", body: { action: "check" } }), "Marked as checked")}
                        data-testid="mark-checked"
                      >
                        <ShieldCheck className="size-3.5" />
                        I&apos;ve checked these with them
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" className="h-9" onClick={() => setEditingBank(true)}>
                      <Pencil className="size-3.5" />
                      Replace
                    </Button>
                    <Button variant="danger-ghost" size="sm" className="h-9" onClick={() => setConfirmClear(true)}>
                      <Trash2 className="size-3.5" />
                      Remove
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {!bank && (
                    <p className="mb-3.5 flex gap-2.5 rounded-2xl bg-zinc-50 p-3.5 text-[13px] leading-relaxed text-zinc-600 ring-1 ring-inset ring-zinc-200">
                      <Landmark className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                      <span>Nothing on file yet. They can add these from their account, or you can type them in here.</span>
                    </p>
                  )}
                  <BankForm
                    base={base}
                    viewer="admin"
                    replacing={bank !== null}
                    onCancel={bank ? () => setEditingBank(false) : undefined}
                    onSaved={async () => {
                      setEditingBank(false);
                      await refreshAll();
                    }}
                  />
                </>
              )}
            </Block>

            <Block title="Details on file">
              <ProfileForm key={JSON.stringify(data.profile)} base={base} viewer="admin" profile={data.profile} onSaved={() => void refreshAll()} />
            </Block>

            <Block title="Invoices" action={<span className="text-[12.5px] text-zinc-500">{data.invoices.length === 0 ? "None yet" : `${formatPence(data.duePence)} to pay · ${formatPence(data.paidPence)} paid`}</span>}>
              {data.invoices.length === 0 ? (
                <p className="text-[13px] leading-relaxed text-zinc-500">An invoice appears here each time a job of theirs is marked complete.</p>
              ) : (
                <ul className="divide-y divide-zinc-100 rounded-2xl ring-1 ring-inset ring-zinc-200">
                  {data.invoices.map((invoice) => (
                    <li key={invoice.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-900">
                          {invoice.jobRef} {invoice.jobTitle}
                        </span>
                        <span className="block font-mono text-[11.5px] tracking-wide text-zinc-400">{invoice.number}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2.5">
                        <span className="font-semibold tabular-nums text-zinc-900">{formatPence(invoice.totalPence)}</span>
                        <Badge tone={invoice.status === "paid" ? "teal" : "blue"}>{invoice.status === "paid" ? "Paid" : "To pay"}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Block>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Remove their bank details?"
        body="You'll need them again before you can pay this tradesman."
        confirmLabel="Remove details"
        loading={pending === "clear"}
        onConfirm={async () => {
          await run("clear", () => api(`${base}/account/bank`, { method: "DELETE" }), "Bank details removed");
          setConfirmClear(false);
        }}
      />
    </div>
  );
}
