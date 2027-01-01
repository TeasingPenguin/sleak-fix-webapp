"use client";

import { BadgeCheck, Banknote, Check, CircleUserRound, CreditCard, FileUp, Landmark, Pencil, ReceiptText, ShieldAlert, ShieldCheck, Trash2, X, Zap } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { BankForm, PasswordChangeForm, ProfileForm } from "@/components/account/forms";
import { SignInForm, SignUpForm } from "@/components/account/sign-in";
import { BRAND } from "@/lib/brand";
import { VAT_MODES } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { send } from "@/lib/client/upload";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { formatDate, formatPence, plural } from "@/lib/format";
import { TRADE_PAY_WORDS } from "@/lib/terms";
import type { InvoiceDTO, TradeAccountView, TradeFeed } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ConfirmDialog, Dialog } from "../ui/dialog";
import { DropZone } from "../ui/drop-zone";
import { Segmented } from "../ui/segmented";
import { ProfilePanel } from "./profile-panel";

export type AccountTab = "invoices" | "profile" | "bank" | "details" | "signin";

const TITLE: Record<AccountTab, string> = { invoices: "Your invoices", profile: "Your profile", bank: "Bank details", details: "Your details", signin: "Signing in" };
const TAB: Record<AccountTab, string> = { invoices: "Invoices", profile: "Profile", bank: "Bank", details: "Details", signin: "Sign-in" };

/* ----------------------------------- invoices ----------------------------------- */

function YourRef({ invoice, base, refresh }: { invoice: InvoiceDTO; base: string; refresh: () => unknown }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(invoice.supplierRef);
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`${base}/invoices/${invoice.id}`, { method: "PATCH", body: { supplierRef: value.trim() } });
      await refresh();
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(invoice.supplierRef);
          setEditing(true);
        }}
        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-500 underline-offset-2 hover:text-zinc-900 hover:underline"
        data-testid="your-ref"
      >
        <Pencil className="size-3" />
        {invoice.supplierRef ? `Your ref ${invoice.supplierRef}` : "Add your own invoice number"}
      </button>
    );
  }
  return (
    <form onSubmit={save} className="flex items-center gap-1.5">
      <input
        autoFocus
        aria-label="Your own invoice number"
        maxLength={40}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="e.g. HP-0042"
        className="h-8 w-36 rounded-lg bg-white px-2.5 text-[13px] text-zinc-900 shadow-sm outline-none ring-2 ring-brand-500"
        style={{ fontSize: 13 }}
      />
      <Button type="submit" variant="primary" size="sm" loading={busy}>
        Save
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={busy}>
        Cancel
      </Button>
    </form>
  );
}

const NEEDS: Record<"finish" | "photos" | "submit", string> = {
  finish: "Mark the job as finished to send your invoice.",
  photos: "Add your before and after photos or videos to the job to send your invoice.",
  submit: "Press Submit under your photos and videos on the job to send your invoice.",
};

/** Sending the invoice for one job: their own file, or one made from their saved details. */
function SendInvoice({ invoice, base, refresh }: { invoice: InvoiceDTO; base: string; refresh: () => unknown }) {
  const { pending, run } = useAction(refresh);
  const url = `${base}/invoices/${invoice.id}/file`;
  const doc = invoice.doc;
  const canSend = invoice.status === "due" && !invoice.needs;
  if (!doc && invoice.status === "paid") return null;
  return (
    <div className="mt-3 space-y-2.5 border-t border-zinc-100 pt-3" data-testid="send-invoice" data-sent={doc !== null}>
      {doc && (
        <p className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-emerald-800">
          <span className="flex items-center gap-1.5">
            <Check className="size-3.5 shrink-0" />
            Invoice sent {formatDate(doc.at)}
          </span>
          <a href={url} download className="font-medium text-brand-700 underline underline-offset-2" data-testid="invoice-download">
            Download
          </a>
        </p>
      )}
      {doc?.differs && invoice.status === "due" && <p className="text-[12.5px] leading-relaxed text-amber-800">The amount has changed since this was made. Please send a new one.</p>}
      {invoice.status === "due" && invoice.needs && <p className="text-[12.5px] leading-relaxed text-zinc-600">{NEEDS[invoice.needs]}</p>}
      {canSend && (
        <>
          <DropZone accept="application/pdf,image/jpeg,image/png,image/webp,.pdf" disabled={pending !== null} onFiles={([file]) => void run("upload", () => send("POST", url, file), "Invoice sent")} label="Upload your invoice" testId="upload-invoice">
            <FileUp className="size-4 shrink-0 text-zinc-500" />
            <span>{pending === "upload" ? "Sending…" : doc ? "Replace it with your own file" : "Upload your invoice, or drag it here"}</span>
          </DropZone>
          <Button variant="secondary" size="md" className="w-full" loading={pending === "make"} disabled={pending !== null} onClick={() => void run("make", () => api(`${url}?make=1`, { method: "POST" }), "Invoice made and sent")} data-testid="make-invoice">
            <ReceiptText className="size-4" />
            Auto-generate invoice
          </Button>
          <p className="text-[12px] leading-relaxed text-zinc-500">Upload a PDF or a picture. Or we&apos;ll make one for {formatPence(invoice.totalPence)} from your saved details and send it to {BRAND.company}. To use your own invoice number, add it first. You can replace it until you&apos;re paid.</p>
        </>
      )}
    </div>
  );
}

function Invoices({ view, base, refresh }: { view: TradeAccountView; base: string; refresh: () => unknown }) {
  const due = view.invoices.filter((i) => i.status === "due");
  return (
    <div className="space-y-3" data-testid="account-invoices">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">To be paid</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-zinc-900" data-testid="owed-to-me">
            {formatPence(view.duePence)}
          </p>
          <p className="text-[12px] text-zinc-500">{plural(due.length, "invoice")}</p>
        </div>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
          <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Paid so far</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-teal-700" data-testid="paid-to-me">
            {formatPence(view.paidPence)}
          </p>
          <p className="text-[12px] text-zinc-500">{plural(view.invoices.length - due.length, "invoice")}</p>
        </div>
      </div>

      {due.length > 0 && <p className="px-1 text-[12.5px] leading-relaxed text-zinc-600">{TRADE_PAY_WORDS}</p>}

      {due.length > 0 && !view.bank && (
        <p className="flex gap-2.5 rounded-2xl bg-amber-50 p-3.5 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200/70">
          <Landmark className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>We don&apos;t have your bank details yet. Add them under Bank so we can pay you without having to ask.</span>
        </p>
      )}

      {view.invoices.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-zinc-300 px-4 py-10 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">
            <ReceiptText className="size-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-zinc-900">No invoices yet</p>
          <p className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-zinc-500">
            When you finish a job, the price you agreed shows up here. You can then upload your invoice or have one made for you.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false}>
            {view.invoices.map((invoice) => (
              <motion.li
                key={invoice.id}
                layout="position"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                data-testid="my-invoice"
                data-status={invoice.status}
                className={cn("rounded-2xl p-4 ring-1 ring-inset", invoice.status === "paid" ? "bg-teal-50/60 ring-teal-200/80" : "bg-white ring-zinc-200")}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[14.5px] font-semibold text-zinc-900">{invoice.jobTitle || "Job"}</p>
                    <p className="mt-0.5 truncate text-[12.5px] text-zinc-500">
                      <span className="font-mono tracking-wide">{invoice.number}</span> · {invoice.jobRef}
                      {invoice.jobArea ? ` · ${invoice.jobArea}` : ""}
                    </p>
                  </div>
                  <Badge tone={invoice.status === "paid" ? "teal" : "blue"}>
                    {invoice.status === "paid" && <Check className="size-3" />}
                    {invoice.status === "paid" ? "Paid" : "To be paid"}
                  </Badge>
                </div>
                <div className="mt-3 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-2xl font-semibold tabular-nums leading-none tracking-tight text-zinc-900">{formatPence(invoice.totalPence)}</p>
                    <p className="mt-1 text-[12px] text-zinc-500">
                      {invoice.vatMode === "none"
                        ? VAT_MODES.none.label
                        : invoice.vatMode === "plus"
                          ? `${formatPence(invoice.netPence)} plus ${formatPence(invoice.vatPence)} VAT`
                          : `Includes ${formatPence(invoice.vatPence)} VAT`}
                    </p>
                  </div>
                  <p className="text-right text-[12px] leading-snug text-zinc-500">
                    {invoice.status === "paid" ? (
                      <>
                        Paid {invoice.paidAt ? formatDate(invoice.paidAt) : ""}
                        {invoice.paidRef && <span className="block">Ref {invoice.paidRef}</span>}
                      </>
                    ) : (
                      <>
                        Raised {formatDate(invoice.createdAt)}
                        <span className="block">
                          {invoice.evidenceAt && <>Evidence submitted {formatDate(invoice.evidenceAt)} · </>}
                          {invoice.processing ? "Payment being arranged." : "We aim to pay in 1–7 days."}{" "}
                          {invoice.deadline ? "Payment due by " + formatDate(invoice.deadline) + "." : "We pay within 14 days of completion."}{" "}
                          {invoice.needs ? "Check the evidence checklist below." : invoice.doc ? "Invoice received." : "Evidence received. You can send your invoice."}
                        </span>
                      </>
                    )}
                  </p>
                </div>
                {invoice.note && <p className="mt-2.5 rounded-xl bg-zinc-900/[0.04] px-3 py-2 text-[12.5px] leading-relaxed text-zinc-700">{invoice.note}</p>}
                <div className="mt-2.5">
                  <YourRef invoice={invoice} base={base} refresh={refresh} />
                </div>
                <SendInvoice invoice={invoice} base={base} refresh={refresh} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}

/* ----------------------------------- bank ----------------------------------- */

function Bank({ view, base, onSaved }: { view: TradeAccountView; base: string; onSaved: (next: TradeAccountView) => void }) {
  return (
    <div className="space-y-4">
      {view.stripe.available && <StripeLink view={view} base={base} onSaved={onSaved} />}
      <BankDetails view={view} base={base} onSaved={onSaved} />
    </div>
  );
}

/**
 * Getting paid through Stripe (payouts.ts; Jordan, 11 December 2026). They link an account of their own on
 * Stripe's page, which asks for their bank details and checks their ID there: none of it comes here. Coming
 * back (`?stripe=1`) only opens this tab; whether it's linked is asked of Stripe (`check`), never taken from the address.
 * Nothing here mentions the customer's payment: they are paid within 14 days whatever the customer does.
 */
function StripeLink({ view, base, onSaved }: { view: TradeAccountView; base: string; onSaved: (next: TradeAccountView) => void }) {
  const { pending, run } = useAction(() => undefined);
  const state = view.stripe.state;
  const asked = useRef(false);
  // Back from Stripe, or simply looking while it's unfinished: ask Stripe once where it has got to.
  useEffect(() => {
    if (state !== "started" || asked.current) return;
    asked.current = true;
    void api<TradeAccountView>(`${base}/account/stripe`, { method: "POST", body: { action: "check" } })
      .then(onSaved)
      .catch(() => undefined);
  }, [state, base, onSaved]);
  const start = () =>
    run("stripe", async () => {
      const { url } = await api<{ url: string }>(`${base}/account/stripe`, { method: "POST", body: { action: "start" } });
      window.location.assign(url);
    });

  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200" data-testid="stripe-link" data-state={state}>
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700">
          <CreditCard className="size-5" />
        </span>
        {state === "ready" ? (
          <Badge tone="green">
            <Check className="size-3" />
            Linked
          </Badge>
        ) : state === "started" ? (
          <Badge tone="amber">Not finished</Badge>
        ) : null}
      </div>
      <p className="mt-3 text-[15px] font-semibold text-zinc-900">{state === "ready" ? "Paid through Stripe" : "Get paid through Stripe"}</p>
      <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">
        {state === "ready"
          ? `${BRAND.company} can pay you straight into your Stripe account. You're still paid within 14 days of finishing the work, and usually sooner.`
          : state === "started"
            ? "Stripe still needs something from you before we can pay you this way. Carry on where you left off."
            : `Link your bank through Stripe once and ${BRAND.company} can pay you straight into it when a job is done. Stripe asks for your bank details and checks your ID on its own page. We never see them.`}
      </p>
      {state !== "ready" &&
        (view.viewer === "admin" ? (
          <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-500">Only they can link it, from their own account: Stripe asks for their bank details and ID.</p>
        ) : (
          <Button variant="primary" size="sm" className="mt-3 h-9" loading={pending === "stripe"} onClick={() => void start()} data-testid="stripe-link-start">
            {state === "started" ? "Carry on with Stripe" : "Link Stripe"}
          </Button>
        ))}
    </div>
  );
}

function BankDetails({ view, base, onSaved }: { view: TradeAccountView; base: string; onSaved: (next: TradeAccountView) => void }) {
  const [editing, setEditing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const { pending, run } = useAction(() => undefined);
  const bank = view.bank;

  if (bank && !editing) {
    return (
      <div className="space-y-3" data-testid="account-bank" data-checked={bank.checked}>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
          <div className="flex items-start justify-between gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-600">
              <Landmark className="size-5" />
            </span>
            <Badge tone={bank.checked ? "green" : "amber"}>
              {bank.checked ? <ShieldCheck className="size-3" /> : <ShieldAlert className="size-3" />}
              {bank.checked ? "Confirmed" : "To be confirmed"}
            </Badge>
          </div>
          <p className="mt-3 text-[15px] font-semibold text-zinc-900">{bank.accountName}</p>
          <p className="mt-0.5 font-mono text-[14px] tabular-nums tracking-wide text-zinc-600" data-testid="masked-account">
            {bank.sortCode} · {bank.accountNumberMasked}
          </p>
          <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-500">
            {bank.checked
              ? `Saved ${formatDate(bank.updatedAt)}. This is where ${BRAND.company} pays you.`
              : `Saved ${formatDate(bank.updatedAt)}. ${BRAND.company} will ring to confirm these with you before the first payment. That's to keep your money safe, not a problem with the details.`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" className="h-9" onClick={() => setEditing(true)} data-testid="change-bank">
            <Pencil className="size-3.5" />
            Change
          </Button>
          <Button variant="danger-ghost" size="sm" className="h-9" onClick={() => setConfirmClear(true)}>
            <Trash2 className="size-3.5" />
            Remove
          </Button>
        </div>
        <ConfirmDialog
          open={confirmClear}
          onOpenChange={setConfirmClear}
          title="Remove your bank details?"
          body="We'll have to ask you for them again before we can pay you."
          confirmLabel="Remove"
          loading={pending === "clear"}
          onConfirm={async () => {
            await run(
              "clear",
              async () => {
                onSaved(await api<TradeAccountView>(`${base}/account/bank`, { method: "DELETE" }));
              },
              "Bank details removed",
            );
            setConfirmClear(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3.5" data-testid="account-bank">
      {!bank && (
        <div className="flex gap-3 rounded-2xl bg-brand-50 p-4 ring-1 ring-inset ring-brand-200/70">
          <Zap className="mt-0.5 size-5 shrink-0 text-brand-600" />
          <div>
            <p className="text-[14px] font-semibold text-brand-950">Get paid faster</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-brand-900">Tell us where to send your money once, and we won&apos;t need to ask after each job.</p>
          </div>
        </div>
      )}
      <BankForm
        base={base}
        viewer={view.viewer}
        replacing={bank !== null}
        onCancel={bank ? () => setEditing(false) : undefined}
        onSaved={(next) => {
          setEditing(false);
          onSaved(next);
        }}
      />
    </div>
  );
}

/* ---------------------------------- the drawer ---------------------------------- */

function Perk({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white text-zinc-700 shadow-sm ring-1 ring-inset ring-zinc-900/5">{icon}</span>
      <span>
        <span className="block text-[13.5px] font-semibold text-zinc-900">{title}</span>
        <span className="block text-[12.5px] leading-relaxed text-zinc-600">{children}</span>
      </span>
    </li>
  );
}

/**
 * A tradesman's account, sliding in over their map: invoices, where to pay
 * them, the details they keep on file, and their sign-in.
 *
 * Getting here with only a PIN shows the way in instead: a form to create the
 * account, filled in from what the admin already has, or a sign-in if they
 * made one before. The admin, previewing, sees the account and can fill it in
 * for them.
 */
export function AccountDrawer({
  open,
  onClose,
  base,
  me,
  tab,
  onTabChange,
  onSignedIn,
}: {
  open: boolean;
  onClose: () => void;
  /** The tradesman's API prefix, `/api/t/<key>`. */
  base: string;
  me: TradeFeed["me"];
  tab: AccountTab;
  onTabChange: (tab: AccountTab) => void;
  /** Called once an account session exists on this device, so the app can reload what it shows. */
  onSignedIn: () => unknown;
}) {
  const inside = me.access !== "pin";
  const query = useSWR<TradeAccountView, ApiFailure>(open && inside ? `${base}/account` : null, (url: string) => api(url), { refreshInterval: 15_000 });
  const view = query.data;
  // The sign-in tab only makes sense to the person who signs in.
  const tabs: AccountTab[] = me.access === "account" ? ["invoices", "profile", "bank", "details", "signin"] : ["invoices", "profile", "bank", "details"];
  const current = tabs.includes(tab) ? tab : "invoices";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Your account" description="Invoices, bank details and saved details" variant="drawer" hideClose>
      <div className="flex min-h-0 flex-1 flex-col bg-zinc-50/60" data-testid="account-drawer" data-access={me.access}>
        <header className="shrink-0 space-y-3 border-b border-zinc-100 bg-white px-5 pb-4 pt-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold tracking-tight text-zinc-900">{inside ? TITLE[current] : me.hasAccount ? "Sign in to your account" : "Create your account"}</h2>
              <p className="truncate text-[12.5px] text-zinc-500">{me.businessName || me.name}</p>
            </div>
            <button type="button" aria-label="Close" onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
              <X className="size-[18px]" />
            </button>
          </div>
          {inside && (
            <Segmented<AccountTab>
              label="Section"
              value={current}
              onChange={onTabChange}
              size="sm"
              className="flex w-full"
              options={tabs.map((id) => ({
                value: id,
                label: <span data-testid={`account-tab-${id}`}>{TAB[id]}</span>,
                count: id === "invoices" && view ? view.invoices.filter((i) => i.status === "due").length || undefined : undefined,
              }))}
            />
          )}
        </header>

        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-safe">
          {!inside ? (
            me.hasAccount ? (
              <div className="space-y-4">
                <p className="px-1 text-[13.5px] leading-relaxed text-zinc-600">Your PIN gets you to the jobs. Your invoices and bank details sit behind your password, because that&apos;s where the money goes.</p>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
                  <SignInForm email={me.email} kind="tradesman" onSignedIn={() => void onSignedIn()} />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <ul className="space-y-3 rounded-2xl bg-brand-50 p-4 ring-1 ring-inset ring-brand-200/70">
                  <Perk icon={<ReceiptText className="size-4" />} title="See every invoice">
                    What you&apos;re owed and what&apos;s been paid, job by job.
                  </Perk>
                  <Perk icon={<Banknote className="size-4" />} title="Get paid faster">
                    Save your bank details once. No texting them over after every job.
                  </Perk>
                  <Perk icon={<BadgeCheck className="size-4" />} title="Stand out to customers">
                    Add your photo, your Google and Facebook reviews and your company. Customers see them next to your price.
                  </Perk>
                  <Perk icon={<CircleUserRound className="size-4" />} title="Sign in anywhere">
                    Use your email on any phone. Your link and PIN carry on working too.
                  </Perk>
                </ul>
                <p className="px-1 text-[12.5px] leading-relaxed text-zinc-500">It&apos;s optional. You can keep pricing and doing jobs with just your link and PIN.</p>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
                  <SignUpForm kind="tradesman" url={`${base}/account`} prefill={{ name: me.name, businessName: me.businessName, phone: me.phone, email: me.email }} onCreated={() => void onSignedIn()} />
                </div>
              </div>
            )
          ) : !view ? (
            query.error ? (
              <p className="rounded-2xl bg-red-50 p-4 text-[13.5px] text-red-700 ring-1 ring-inset ring-red-200">{errorMessage(query.error)}</p>
            ) : (
              <div className="space-y-3" aria-hidden="true">
                <div className="skeleton h-24 rounded-2xl" />
                <div className="skeleton h-32 rounded-2xl" />
              </div>
            )
          ) : (
            <div className="space-y-3">
              {view.viewer === "admin" && (
                <p className="rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-white" data-testid="account-as-admin">
                  You&apos;re looking at this as the admin. {view.account ? `They sign in as ${view.account.email}.` : "They haven't made an account, so only you can see this."} Anything you save is saved for them.
                </p>
              )}
              {current === "invoices" && <Invoices view={view} base={base} refresh={() => query.mutate()} />}
              {current === "profile" && <ProfilePanel base={base} tradesmanId={me.id} />}
              {current === "bank" && <Bank view={view} base={base} onSaved={(next) => void query.mutate(next, { revalidate: false })} />}
              {current === "details" && (
                <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
                  <p className="mb-3.5 text-[13px] leading-relaxed text-zinc-600">Kept on file so nobody has to ask again. {view.viewer === "tradesman" ? `Only ${BRAND.company} sees these.` : ""}</p>
                  <ProfileForm
                    key={JSON.stringify(view.profile)}
                    base={base}
                    viewer={view.viewer}
                    profile={view.profile}
                    onSaved={(next) => {
                      void query.mutate(next, { revalidate: false });
                      void onSignedIn();
                    }}
                  />
                </div>
              )}
              {current === "signin" && view.account && (
                <div className="space-y-3">
                  <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
                    <p className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">You sign in with</p>
                    <p className="mt-0.5 break-all text-[15px] font-semibold text-zinc-900" data-testid="account-email">
                      {view.account.email}
                    </p>
                    <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-500">
                      Since {formatDate(view.account.createdAt)}. To change the email, ask {BRAND.company}. Your link and PIN still work as well.
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
                    <p className="mb-3.5 text-[14px] font-semibold text-zinc-900">Change your password</p>
                    <PasswordChangeForm />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
