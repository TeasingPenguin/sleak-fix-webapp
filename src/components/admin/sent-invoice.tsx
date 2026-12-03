import { FileDown } from "lucide-react";
import { formatDate } from "@/lib/format";
import type { InvoiceDTO } from "@/lib/types";

/** The invoice a tradesman sent for a job, for the admin to download, or that they haven't sent one. */
export function SentInvoice({ invoice }: { invoice: InvoiceDTO }) {
  const doc = invoice.doc;
  if (!doc) return invoice.status === "due" ? <p className="mt-2.5 text-[12px] text-zinc-500" data-testid="sent-invoice" data-sent="false">The tradesman hasn&apos;t sent their invoice yet</p> : null;
  return (
    <div className="mt-2.5 text-[12.5px]" data-testid="sent-invoice" data-sent="true">
      <a href={`/api/admin/invoices/${invoice.id}/file`} download className="inline-flex items-center gap-1.5 font-medium text-brand-700 underline underline-offset-2">
        <FileDown className="size-3.5" />
        {doc.kind === "made" ? "Auto-generated invoice" : "Their own invoice"}, sent {formatDate(doc.at)}
      </a>
      {doc.differs && invoice.status === "due" && <p className="mt-1 text-amber-700">The amount has changed since they made it. They&apos;ve been asked to send a new one.</p>}
      {doc.kind === "upload" && invoice.status === "due" && <p className="mt-1 text-zinc-500">Check its total matches. Pay only the checked bank details on file, not any on the invoice.</p>}
    </div>
  );
}
