"use client";

import { originWords } from "@/lib/origin";
import { AdminCancelCard } from "../job/cancel";
import { Archive, ArchiveRestore, Banknote, Building2, Check, CirclePause, CirclePlay, CircleUserRound, ExternalLink, Hammer, Link2, Mail, Map as MapIcon, MapPin, MessageCircle, Pencil, Phone, Plus, ReceiptText, RotateCcw, StickyNote, Trash2, Trophy, Undo2, UserRound, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { liveQuotes } from "@/components/job/describe";
import { Section } from "@/components/job/job-detail";
import { QuoteForm } from "@/components/job/quote-form";
import { QuoteTerms } from "@/components/job/quote-summary";
import { CONTACT_METHODS, CUSTOMER_TYPES, isWonStatus, VAT_MODES } from "@/lib/categories";
import { ScopeLists } from "@/components/job/scope";
import { Stars } from "@/components/job/reviews";
import { PayoutPanel } from "./payout-panel";
import { SentInvoice } from "./sent-invoice";
import { api } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { formatDate, formatPence, phoneDigits, timeAgo } from "@/lib/format";
import { marginPence } from "@/lib/money";
import { restoredStatus, type MoveCheck, type StageId } from "@/lib/stages";
import { LIMITS } from "@/lib/schemas";
import type { AdminJob, AdminQuoteDTO, TradesmanDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { copyText } from "../ui/copy-button";
import { ConfirmDialog } from "../ui/dialog";
import { Switch } from "../ui/switch";
import { AgreementsSection, BillSection, WorkPhotosSection } from "./bill-section";
import { MoneyEditor, saveCharge } from "./charge-editor";
import { AcceptDialog, CustomerPrice } from "./customer-price";
import { costOf, movableOf } from "./moves";

function QuoteCard({
  quote,
  job,
  marginPercent,
  lowest,
  awardedId,
  canAccept,
  now,
  busy,
  refresh,
  onAccept,
  onRemove,
  onProfile,
}: {
  quote: AdminQuoteDTO;
  job: AdminJob;
  marginPercent: number;
  lowest: boolean;
  awardedId: string | null;
  canAccept: boolean;
  now: number;
  busy: boolean;
  refresh: () => unknown;
  onAccept: () => void;
  onRemove: () => void;
  onProfile: (tradesmanId: string) => void;
}) {
  const t = quote.tradesman;
  const accepted = quote.status === "accepted" && quote.id === awardedId;
  const faded = quote.status === "withdrawn" || quote.status === "declined";
  return (
    <motion.li
      layout="position"
      data-testid="quote-card"
      data-quote={quote.id}
      data-status={quote.status}
      className={cn("rounded-2xl p-4 ring-1 ring-inset transition-colors", accepted ? "bg-emerald-50 ring-emerald-200" : "bg-white ring-zinc-200", faded && "opacity-60")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {t ? (
            <button type="button" onClick={() => onProfile(t.id)} title="Their profile and checks" className="block max-w-full truncate text-left text-[14.5px] font-semibold text-zinc-900 underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-900" data-testid="quote-profile">
              {t.businessName || t.name}
            </button>
          ) : (
            <p className="truncate text-[14.5px] font-semibold text-zinc-900">Tradesman removed</p>
          )}
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-zinc-500">
            {t?.businessName && <span>{t.name}</span>}
            {t?.phone && (
              <a href={`tel:${t.phone.replace(/\s/g, "")}`} className="font-medium text-zinc-700 underline-offset-2 hover:underline">
                {t.phone}
              </a>
            )}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn("text-xl font-semibold tabular-nums leading-none tracking-tight", quote.status === "withdrawn" ? "text-zinc-400 line-through" : "text-zinc-900")}>{formatPence(quote.amountPence)}</p>
          <p className="mt-1 text-[11.5px] text-zinc-400">{timeAgo(quote.updatedAt, now)}</p>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {accepted && (
          <Badge tone="green">
            <Trophy className="size-3" />
            Accepted
          </Badge>
        )}
        {quote.status === "declined" && <Badge tone="neutral">Not chosen</Badge>}
        {quote.status === "withdrawn" && <Badge tone="neutral">Withdrawn</Badge>}
        {lowest && quote.status === "submitted" && <Badge tone="brand">Lowest price</Badge>}
        {quote.submittedBy === "admin" && <Badge tone="outline">Entered by you</Badge>}
        {quote.revision > 1 && quote.status !== "withdrawn" && <Badge tone="outline">Revised</Badge>}
      </div>

      <QuoteTerms quote={quote} className="mt-3" />
      <ScopeLists scope={quote.scope} included="Included" excluded="Not included" className="mt-2.5" testId="admin-quote-scope" />
      {quote.stale && <p className="mt-2 text-[12.5px] leading-relaxed text-amber-700">The customer has changed what they want since this was sent. They can&apos;t accept it until it&apos;s been checked and sent again.</p>}
      {quote.note && <p className="mt-2.5 rounded-xl bg-zinc-900/[0.04] px-3 py-2 text-[13px] leading-relaxed text-zinc-700">&ldquo;{quote.note}&rdquo;</p>}
      <CustomerPrice quote={quote} job={job} marginPercent={marginPercent} now={now} refresh={refresh} />

      <div className="mt-3 flex items-center gap-2">
        {canAccept && quote.status === "submitted" && (
          <Button variant="primary" size="sm" onClick={onAccept} loading={busy} data-testid="accept-quote" className="h-9 px-3.5">
            <Check className="size-4" />
            Accept this price
          </Button>
        )}
        <Button variant="danger-ghost" size="sm" onClick={onRemove} disabled={busy} className="ml-auto h-9">
          <Trash2 className="size-3.5" />
          Remove
        </Button>
      </div>
    </motion.li>
  );
}

function Detail({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-zinc-400">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">{label}</p>
        <div className="text-[14px] text-zinc-800">{children}</div>
      </div>
    </div>
  );
}

function Figure({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0" title={hint}>
      <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">{label}</p>
      <div className="flex h-10 items-center">{children}</div>
    </div>
  );
}

/**
 * The money on a job, which only the admin ever sees: what the customer is
 * charged, what the tradesman is paid, the difference, and the tradesman's
 * invoice once the work is done.
 */
function MoneySection({ job, pending, run, refresh, onMove, onOpenTradesmen }: {
  job: AdminJob;
  pending: string | null;
  run: (key: string, change: () => Promise<unknown>, success?: string) => Promise<boolean>;
  refresh: () => unknown;
  onMove: (job: AdminJob, to: StageId) => MoveCheck;
  onOpenTradesmen: () => void;
}) {
  const cost = costOf(job);
  const margin = marginPence(job.customerPricePence, cost);
  const invoice = job.invoice;
  const winner = job.awardedQuoteId ? job.quotes.find((q) => q.id === job.awardedQuoteId) : undefined;

  return (
    <Section title="Money">
      <div className="grid grid-cols-3 gap-3 rounded-2xl bg-zinc-50 px-4 py-3 ring-1 ring-inset ring-zinc-200" data-testid="money">
        <Figure label="You charge" hint="What the customer pays you. Filled in when a price is accepted. A change made here stays with you">
          <MoneyEditor
            size="lg"
            valuePence={job.customerPricePence}
            maxPence={LIMITS.chargeMaxPence}
            label="What you charge the customer"
            emptyLabel="Add"
            testId="charge"
            onSave={async (pence) => {
              await saveCharge(job.id, pence);
              await refresh();
            }}
          />
        </Figure>
        <Figure label="You pay" hint="What the tradesman gets, VAT and all">
          <span className={cn("text-xl font-semibold tabular-nums tracking-tight", cost === null ? "text-zinc-300" : "text-zinc-900")} data-testid="cost">
            {cost === null ? "–" : formatPence(cost)}
          </span>
        </Figure>
        <Figure label="Margin" hint="You charge, less you pay">
          <span className={cn("text-xl font-semibold tabular-nums tracking-tight", margin === null ? "text-zinc-300" : margin >= 0 ? "text-emerald-700" : "text-red-600")} data-testid="margin">
            {margin === null ? "–" : `${margin < 0 ? "−" : ""}${formatPence(Math.abs(margin))}`}
          </span>
        </Figure>
      </div>

      {invoice ? (
        <div className={cn("mt-3 rounded-2xl p-4 ring-1 ring-inset", invoice.status === "paid" ? "bg-teal-50 ring-teal-200" : "bg-white ring-zinc-200")} data-testid="invoice" data-status={invoice.status}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-zinc-900">
                <ReceiptText className="size-4 shrink-0 text-zinc-400" />
                <span className="font-mono tracking-wide">{invoice.number}</span>
                {invoice.supplierRef && <span className="truncate font-normal text-zinc-500">· their ref {invoice.supplierRef}</span>}
              </p>
              <p className="mt-0.5 truncate text-[12.5px] text-zinc-500">
                Owed to {invoice.tradesman?.businessName || invoice.tradesman?.name || winner?.tradesman?.businessName || winner?.tradesman?.name || "the tradesman"}
              </p>
            </div>
            <Badge tone={invoice.status === "paid" ? "teal" : "blue"}>{invoice.status === "paid" ? "Paid" : "To pay"}</Badge>
          </div>

          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              {invoice.status === "due" ? (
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
              ) : (
                <p className="text-xl font-semibold tabular-nums tracking-tight text-zinc-900">{formatPence(invoice.totalPence)}</p>
              )}
              <p className="text-[12px] text-zinc-500">
                {invoice.vatMode === "none" ? VAT_MODES.none.label : invoice.vatMode === "plus" ? `Plus ${formatPence(invoice.vatPence)} VAT: ${formatPence(invoice.totalPence)} in all` : `Includes ${formatPence(invoice.vatPence)} VAT`}
              </p>
            </div>
            {invoice.status === "due" ? (
              <Button variant="primary" size="sm" className="h-9 px-3.5" onClick={() => onMove(job, "paid")} data-testid="record-payment">
                <Banknote className="size-4" />
                Record payment
              </Button>
            ) : (
              <div className="text-right">
                <p className="text-[12.5px] font-medium text-teal-800">
                  Paid {invoice.paidAt ? formatDate(invoice.paidAt) : ""}
                  {invoice.paidRef ? ` · ${invoice.paidRef}` : ""}
                </p>
                <button type="button" onClick={() => onMove(job, "completed")} className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-500 underline-offset-2 hover:text-zinc-900 hover:underline" data-testid="undo-payment">
                  <Undo2 className="size-3" />
                  Undo payment
                </button>
              </div>
            )}
          </div>
          <SentInvoice invoice={invoice} />
          {job.payout && <PayoutPanel job={job} invoice={invoice} payout={job.payout} pending={pending} run={run} />}
          {invoice.status === "due" && invoice.tradesman && !invoice.tradesman.hasBank && (
            <p className="mt-3 text-[12.5px] leading-relaxed text-amber-800">
              No bank details on file for them yet.{" "}
              <button type="button" onClick={onOpenTradesmen} className="font-medium underline underline-offset-2">
                Add them under Tradesmen
              </button>
              .
            </p>
          )}
        </div>
      ) : job.status === "completed" && winner ? (
        <Button variant="secondary" size="sm" className="mt-3 h-9" loading={pending === "invoice"} onClick={() => run("invoice", () => api(`/api/admin/jobs/${job.id}/invoice`, { method: "POST", body: {} }), "Invoice raised")}>
          <ReceiptText className="size-3.5" />
          Raise the invoice
        </Button>
      ) : (
        <p className="mt-2.5 text-[12.5px] leading-relaxed text-zinc-500">
          {job.teamJob || job.internal ? "Internal work. No subcontractor invoice or payout." : winner ? "Their invoice is raised for the agreed price when the job is marked complete." : "These fill in when a price is accepted, by the customer or by you. Nobody else sees your margin."}
        </p>
      )}
    </Section>
  );
}

/**
 * Everything only the admin sees in the job window: the prices that have come
 * in (and the button that picks a winner), the money, who the customer is, and
 * the controls for moving the job on, archiving and deleting it.
 */
export function AdminJobSection({
  job,
  tradesmen,
  marginPercent,
  now,
  refresh,
  onEdit,
  onClose,
  onMove,
  onShowOnMap,
  onOpenTradesmen,
  onProfile,
}: {
  /** Opens a tradesman's profile and checks. */
  onProfile: (tradesmanId: string) => void;
  job: AdminJob;
  tradesmen: TradesmanDTO[];
  /** The usual margin, for saying what a price is following. */
  marginPercent: number;
  now: number;
  refresh: () => unknown;
  onEdit: () => void;
  onClose: () => void;
  /** Moves the job to a stage, asking whatever has to be asked first. */
  onMove: (job: AdminJob, to: StageId) => MoveCheck;
  /** Given when the window is open over the board or the sheet. */
  onShowOnMap?: () => void;
  onOpenTradesmen: () => void;
}) {
  const { pending, run } = useAction(refresh);
  const [adding, setAdding] = useState(false);
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [confirmAccept, setConfirmAccept] = useState<AdminQuoteDTO | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<AdminQuoteDTO | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const live = liveQuotes(job.quotes);
  const lowest = live.filter((q) => q.status === "submitted").reduce<number | null>((min, q) => (min === null || q.amountPence < min ? q.amountPence : min), null);
  const awarded = job.awardedQuoteId ? job.quotes.find((q) => q.id === job.awardedQuoteId) : undefined;
  const canAccept = job.status === "open" || job.status === "paused";
  // Under way or done: say who is doing it, with their price, whether nobody is on it yet (the business did it itself,
  // or it was agreed off the app) or somebody else is. Jordan, 11 December 2026: any tradesman, at any point.
  const assigning = isWonStatus(job.status);
  const nobodyOnIt = assigning && !awarded;
  const canAdd = job.status === "open" || nobodyOnIt;
  // A tradesman can only have one price per job: offer the ones who haven't sent one. Putting somebody on a job, it's anybody.
  const available = tradesmen.filter((t) => t.active && (assigning || !job.quotes.some((q) => q.tradesman?.id === t.id && q.status !== "withdrawn")));

  const setStatus = (status: AdminJob["status"], message: string) => run(`status:${status}`, () => api(`/api/admin/jobs/${job.id}`, { method: "PATCH", body: { status } }), message);

  const copyTracking = async () => {
    let token = job.linkToken;
    if (!token) {
      const ok = await run("tracking", async () => {
        token = (await api<{ token: string }>(`/api/admin/jobs/${job.id}/tracking-link`, { method: "POST", body: {} })).token;
      });
      if (!ok) return;
    }
    const copied = await copyText(`${window.location.origin}/c/${token}`);
    if (copied) toast.success("Tracking link copied. Send it to the customer.");
    else toast.error("Couldn't copy the link.");
  };

  const phone = job.customer.phone;

  return (
    <>
      {job.cancel && (
        <div className="mb-4">
          <AdminCancelCard cancel={job.cancel} url={`/api/admin/jobs/${job.id}/cancel`} refresh={refresh} />
        </div>
      )}
      <Section
        title={`Prices${live.length ? ` · ${live.length}` : ""}`}
        action={
          canAdd &&
          !adding && (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)} disabled={tradesmen.length === 0} data-testid="add-quote">
              <Plus className="size-3.5" />
              {nobodyOnIt ? "Say who's doing it" : "Add a price"}
            </Button>
          )
        }
      >
        {awarded && isWonStatus(job.status) && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-emerald-600 px-4 py-3 text-white" data-testid="winner">
            <div className="min-w-0">
              <p className="text-[12px] font-medium uppercase tracking-wider text-emerald-100">{job.status === "completed" ? "Completed by" : job.status === "in_progress" ? "In progress with" : "Awarded to"}</p>
              <p className="truncate text-[15px] font-semibold">
                {awarded.tradesman?.businessName || awarded.tradesman?.name} · {formatPence(awarded.amountPence)}
              </p>
              <p className="mt-0.5 text-[12.5px] text-emerald-50" data-testid="winner-agreed">
                {awarded.customerPricePence != null ? `${formatPence(awarded.customerPricePence)} to the customer, accepted by ${job.acceptedBy === "customer" ? "them" : "you"}. ` : ""}
                {job.status === "awarded" ? "Waiting for the tradesman to confirm. You can confirm it for them below." : ""}
              </p>
            </div>
            <span className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
              <Button variant="secondary" size="sm" onClick={() => setAdding(true)} disabled={adding} className="bg-white/15 text-white ring-white/30 hover:bg-white/25" data-testid="change-winner">
                <Pencil className="size-3.5" />
                Change
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setStatus("open", "Job reopened. All prices are live again.")} loading={pending === "status:open"} className="bg-white/15 text-white ring-white/30 hover:bg-white/25">
                <RotateCcw className="size-3.5" />
                Choose again
              </Button>
            </span>
          </div>
        )}

        {job.status !== "archived" && (
          <div className="mb-3 flex items-center gap-3 rounded-2xl bg-zinc-50 px-3.5 py-2.5 ring-1 ring-inset ring-zinc-200" data-testid="show-prices-row" data-on={job.showPrices}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium text-zinc-900">{job.showPrices ? "The customer can see prices" : "Prices are hidden from the customer"}</span>
              <span className="block text-[12.5px] leading-snug text-zinc-500">
                {job.showPrices ? "Each with your margin already in it, never the tradesman's own. They can accept one themselves, or you can for them." : "They only see how many are in. You agree the price with them yourself."}
              </span>
            </span>
            <Switch
              checked={job.showPrices}
              disabled={pending === "show-prices"}
              label="Show prices to the customer"
              testId="show-prices"
              onChange={(next) =>
                void run("show-prices", () => api(`/api/admin/jobs/${job.id}`, { method: "PATCH", body: { showPrices: next } }), next ? "The customer can see prices again" : "Prices hidden from the customer")
              }
            />
          </div>
        )}

        <AnimatePresence initial={false}>
          {adding && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
              <div className="mb-3 rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-sm font-semibold text-zinc-900">{assigning ? (awarded ? "Change who is doing this job, or their price" : "Who is doing this job, and their price") : "Enter a price for a tradesman"}</p>
                  <button type="button" aria-label="Cancel" onClick={() => setAdding(false)} className="grid size-7 place-items-center rounded-full text-zinc-500 hover:bg-zinc-200">
                    <X className="size-4" />
                  </button>
                </div>
                {assigning && (
                  <p className="mb-3 text-[12.5px] leading-relaxed text-zinc-600" data-testid="assign-note">
                    {job.customerPricePence != null ? `The customer is still charged ${formatPence(job.customerPricePence)}. ` : "What the customer is charged becomes this price, with your margin on it. "}
                    {awarded
                      ? "The last tradesman's booking, the day agreed and any unpaid invoice go. If the customer can see prices, they're asked to tick the boxes again."
                      : "It's accepted for the customer, and the job stays where it is."}
                  </p>
                )}
                <QuoteForm
                  job={job}
                  now={now}
                  submitLabel={assigning ? "Save and put them on it" : "Save price"}
                  needsScope={false}
                  canSubmit={Boolean(onBehalfOf)}
                  onCancel={() => setAdding(false)}
                  onSubmit={async (input) => {
                    const confirmSubcontract = assigning && (job.internal || job.teamJob) && !tradesmen.find((t) => t.id === onBehalfOf)?.teamMember;
                    if (confirmSubcontract && !window.confirm("Move this internal job to Subcontractors? A finished job will raise an invoice payable to this person."))
                      throw new Error("Assignment unchanged.");
                    await api(`/api/admin/jobs/${job.id}/quotes`, { body: { ...input, tradesmanId: onBehalfOf, confirmSubcontract } });
                    await refresh();
                    setAdding(false);
                    setOnBehalfOf("");
                    toast.success(assigning ? "They're on the job, at that price" : "Price saved");
                  }}
                  before={
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[13px] font-medium text-zinc-800">Tradesman</span>
                      <select
                        value={onBehalfOf}
                        onChange={(event) => setOnBehalfOf(event.target.value)}
                        data-testid="quote-tradesman"
                        className="h-11 w-full rounded-xl bg-white px-3 text-sm text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
                      >
                        <option value="">Choose who the price is from…</option>
                        {available.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.businessName ? `${t.businessName} (${t.name})` : t.name}
                          </option>
                        ))}
                      </select>
                      {available.length === 0 && <span className="text-xs text-zinc-500">Every active tradesman has already priced this job.</span>}
                    </label>
                  }
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {job.quotes.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-zinc-200 px-4 py-6 text-center text-[13.5px] leading-relaxed text-zinc-500">
            {job.status === "paused"
              ? "This job is paused, so tradesmen can't see it yet."
              : nobodyOnIt
                ? "Nobody is down as doing this job. Press Say who's doing it to add them and their price. It's accepted for the customer, and the job stays where it is."
                : "No prices yet. Tradesmen can see this job on their map and send one."}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {job.quotes.map((quote) => (
              <QuoteCard
                key={quote.id}
                quote={quote}
                job={job}
                marginPercent={marginPercent}
                refresh={refresh}
                now={now}
                lowest={live.length > 1 && quote.amountPence === lowest}
                awardedId={job.awardedQuoteId}
                canAccept={canAccept}
                busy={pending === `accept:${quote.id}` || pending === `remove:${quote.id}`}
                onAccept={() => setConfirmAccept(quote)}
                onRemove={() => setConfirmRemove(quote)}
                onProfile={onProfile}
              />
            ))}
          </ul>
        )}
      </Section>

      <MoneySection job={job} pending={pending} run={run} refresh={refresh} onMove={onMove} onOpenTradesmen={onOpenTradesmen} />
      <BillSection job={job} pending={pending} run={run} />
      <AgreementsSection job={job} onCopyLink={() => void copyTracking()} />
      <WorkPhotosSection job={job} />

      <Section
        title="Customer"
        action={
          <span className="flex items-center gap-1.5">
            {job.customerAccountId && (
              <Badge tone="outline">
                <CircleUserRound className="size-3" />
                Has an account
              </Badge>
            )}
            <span title={originWords(job.origin).long} data-testid="job-origin" data-origin={job.origin.how}>
              <Badge tone={originWords(job.origin).customer ? "blue" : "neutral"}>{originWords(job.origin).short}</Badge>
            </span>
          </span>
        }
      >
        <div className="space-y-4">
          <Detail icon={<UserRound className="size-4" />} label="Name">
            {job.customer.name || <span className="text-zinc-400">Not given</span>}
            {job.customer.type && <span className="text-zinc-500"> · {CUSTOMER_TYPES[job.customer.type]}</span>}
          </Detail>
          {phone && (
            <Detail icon={<Phone className="size-4" />} label={`Phone${job.customer.preferredContact ? ` · prefers ${CONTACT_METHODS[job.customer.preferredContact].toLowerCase()}` : ""}`}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium tabular-nums">{phone}</span>
                <a href={`tel:${phone.replace(/\s/g, "")}`} className="inline-flex h-7 items-center gap-1 rounded-full bg-zinc-100 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-200">
                  <Phone className="size-3" />
                  Call
                </a>
                <a
                  href={`https://wa.me/${phoneDigits(phone)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-100 px-2.5 text-xs font-medium text-emerald-800 hover:bg-emerald-200"
                >
                  <MessageCircle className="size-3" />
                  WhatsApp
                </a>
              </span>
            </Detail>
          )}
          {job.customer.email && (
            <Detail icon={<Mail className="size-4" />} label="Email">
              <a href={`mailto:${job.customer.email}`} className="break-all underline-offset-2 hover:underline">
                {job.customer.email}
              </a>
            </Detail>
          )}
          <Detail icon={<MapPin className="size-4" />} label="Address">
            <span>{[job.addressLine, job.postcode].filter(Boolean).join(", ") || job.areaLabel || "Pinned on the map"}</span>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${job.lat},${job.lng}`}
              target="_blank"
              rel="noreferrer"
              className="ml-2 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-700 underline-offset-2 hover:underline"
            >
              Google Maps
              <ExternalLink className="size-3" />
            </a>
            <p className="mt-0.5 text-[12.5px] text-zinc-500">Tradesmen see a pin a few hundred metres away until the job is theirs.</p>
          </Detail>
          {job.accessNotes && (
            <Detail icon={<StickyNote className="size-4" />} label="Access">
              <span className="whitespace-pre-line">{job.accessNotes}</span>
            </Detail>
          )}
          <Button variant="secondary" size="sm" onClick={copyTracking} loading={pending === "tracking"} className="h-9">
            <Link2 className="size-3.5" />
            Copy the customer&apos;s tracking link
          </Button>
        </div>
      </Section>

      {job.reviews.length > 0 && (
        <Section title="Reviews">
          <div className="space-y-2" data-testid="admin-reviews">
            {job.reviews.map((review) => (
              <div key={review.id} className="rounded-2xl bg-white p-3.5 ring-1 ring-inset ring-zinc-200" data-testid="admin-review" data-words={review.commentState}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-zinc-900">{review.by === "customer" ? "Customer rated the tradesman" : "Tradesman rated the customer"}</p>
                  <Stars rating={review.rating} />
                </div>
                <p className="mt-1 text-[12px] text-zinc-500">{Object.entries(review.scores).map(([id, n]) => `${id} ${n}`).join(" · ")}</p>
                {review.comment && (
                  <>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-800">&ldquo;{review.comment}&rdquo;</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-[12px] text-zinc-500">{review.commentState === "waiting" ? "Nobody sees these words until you say." : review.commentState === "shown" ? "Shown to everyone." : "Hidden. The stars still count."}</span>
                      {review.commentState !== "shown" && (
                        <Button size="sm" variant="primary" disabled={pending !== null} onClick={() => void run(`show-${review.id}`, () => api(`/api/admin/reviews/${review.id}`, { body: { show: true } }), "The words are shown")} data-testid="review-show">
                          Show the words
                        </Button>
                      )}
                      {review.commentState !== "hidden" && (
                        <Button size="sm" variant="ghost" disabled={pending !== null} onClick={() => void run(`hide-${review.id}`, () => api(`/api/admin/reviews/${review.id}`, { body: { show: false } }), "The words are hidden")} data-testid="review-hide">
                          Hide them
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {job.adminNotes && (
        <Section title="Your notes">
          <p className="whitespace-pre-line rounded-2xl bg-amber-50 px-4 py-3 text-[13.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70">{job.adminNotes}</p>
        </Section>
      )}

      <Section title="Manage" className="pb-7">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onEdit} className="h-9" data-testid="edit-job">
            <Pencil className="size-3.5" />
            Edit job
          </Button>
          {job.status === "open" && (
            <Button variant="secondary" size="sm" className="h-9" loading={pending === "status:paused"} onClick={() => setStatus("paused", "Paused. Tradesmen can't see this job now.")}>
              <CirclePause className="size-3.5" />
              Pause
            </Button>
          )}
          {job.status === "paused" && (
            <Button variant="secondary" size="sm" className="h-9" loading={pending === "status:open"} onClick={() => setStatus("open", "Live again. Tradesmen can see it.")}>
              <CirclePlay className="size-3.5" />
              Resume
            </Button>
          )}
          {job.status === "awarded" && (
            <Button variant="secondary" size="sm" className="h-9" loading={pending === "status:in_progress"} onClick={() => setStatus("in_progress", "Marked as in progress")} data-testid="mark-in-progress">
              <Hammer className="size-3.5" />
              Mark in progress
            </Button>
          )}
          {(job.status === "awarded" || job.status === "in_progress" || job.status === "open" || job.status === "paused") && (
            <Button variant="secondary" size="sm" className="h-9" loading={pending === "status:completed"} onClick={() => setStatus("completed", "Marked complete")}>
              <Check className="size-3.5" />
              Mark complete
            </Button>
          )}
          {/* Internal (Jordan, 11 December 2026): done by the business, so no tradesman is paid. The same move as dropping the card on the Internal column. */}
          {job.status !== "archived" && !job.internal && job.invoice?.status !== "paid" && (
            <Button variant="secondary" size="sm" className="h-9" onClick={() => onMove(job, "internal")} data-testid="mark-internal">
              <Building2 className="size-3.5" />
              Internal job
            </Button>
          )}
          {job.internal && !job.teamJob && job.status === "completed" && (
            <Button variant="secondary" size="sm" className="h-9" onClick={() => onMove(job, "completed")} data-testid="unmark-internal">
              <Undo2 className="size-3.5" />
              Not internal
            </Button>
          )}
          {onShowOnMap && job.status !== "archived" && (
            <Button variant="secondary" size="sm" className="h-9" onClick={onShowOnMap} data-testid="show-on-map">
              <MapIcon className="size-3.5" />
              Show on the map
            </Button>
          )}
          {job.status !== "archived" ? (
            <Button variant="secondary" size="sm" className="h-9" loading={pending === "status:archived"} onClick={() => setStatus("archived", "Archived. It's off the map.")}>
              <Archive className="size-3.5" />
              Archive
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              className="h-9"
              loading={pending === `status:${restoredStatus(movableOf(job))}`}
              onClick={() => {
                // Back to wherever it was when it was archived.
                const back = restoredStatus(movableOf(job));
                void setStatus(back, back === "open" ? "Restored and live again" : "Restored");
              }}
            >
              <ArchiveRestore className="size-3.5" />
              Restore
            </Button>
          )}
          <Button variant="danger-ghost" size="sm" className="h-9" onClick={() => setConfirmDelete(true)} data-testid="delete-job">
            <Trash2 className="size-3.5" />
            Delete
          </Button>
        </div>
      </Section>

      <AcceptDialog
        job={job}
        quote={confirmAccept}
        busy={Boolean(pending?.startsWith("accept:"))}
        onClose={() => setConfirmAccept(null)}
        onAccept={async (quote, customerPricePence) => {
          const ok = await run(`accept:${quote.id}`, () => api(`/api/admin/jobs/${job.id}/award`, { body: { quoteId: quote.id, customerPricePence } }), "Price accepted. It's with the tradesman to confirm");
          if (ok) setConfirmAccept(null);
        }}
      />
      <ConfirmDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => !open && setConfirmRemove(null)}
        title="Remove this price?"
        body={confirmRemove?.id === job.awardedQuoteId ? "This is the accepted price. Removing it reopens the job." : "It is deleted for good. The tradesman can send a new one while the job is open."}
        confirmLabel="Remove price"
        loading={pending?.startsWith("remove:")}
        onConfirm={async () => {
          const quote = confirmRemove;
          if (!quote) return;
          await run(`remove:${quote.id}`, () => api(`/api/admin/quotes/${quote.id}`, { method: "DELETE" }), "Price removed");
          setConfirmRemove(null);
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${job.ref}?`}
        body="The job, its photos and every price on it are deleted for good. To take it off the map but keep the record, archive it instead."
        confirmLabel="Delete job"
        loading={pending === "delete"}
        onConfirm={async () => {
          const ok = await run("delete", () => api(`/api/admin/jobs/${job.id}`, { method: "DELETE" }), "Job deleted");
          setConfirmDelete(false);
          if (ok) onClose();
        }}
      />
    </>
  );
}
