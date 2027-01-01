"use client";

import { BadgeCheck, Ban, BriefcaseBusiness, CalendarPlus, CircleUserRound, Clock, ExternalLink, Eye, EyeOff, KeyRound, Landmark, Link2, LockOpen, MessageCircle, MoreHorizontal, Percent, Plus, Power, ReceiptText, RotateCcw, ShieldAlert, Star, Trash2, UserRoundPlus, Wrench, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { CategoryIcon } from "@/components/job/category-icon";
import { BioTick, Face, IdTick } from "@/components/job/trust";
import { BRAND } from "@/lib/brand";
import { categoryOf, LINK_KINDS, type CategoryId } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { firstName, formatDay, formatPence, initials, listOf, phoneDigits, plural, slugify, timeAgo, untilLabel } from "@/lib/format";
import { matchPeople, tradesmanPerson } from "@/lib/people";
import { customersFrom, type JobsOf } from "@/lib/person-jobs";
import { LINK_EXPIRY_CHOICES } from "@/lib/schemas";
import type { AdminJob, CustomerLinkDTO, LinkStatus, TradesmanDTO } from "@/lib/types";
import { TradesDialog, TradeToggles } from "../trade/trades-dialog";
import { Badge, type BadgeTone } from "../ui/badge";
import { Button } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { ConfirmDialog, Dialog } from "../ui/dialog";
import { ChoiceChips, TextField } from "../ui/field";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";
import { Segmented } from "../ui/segmented";
import { AccountsTab } from "./accounts-tab";
import { CustomersTab } from "./customers-tab";
import { FindBar, useFind } from "./find-bar";
import { InvoicesTab } from "./invoices-tab";
import { PaymentDetailsDialog } from "./payment-details";
import { PersonJobsDialog } from "./person-jobs";
import { TradeMarginDialog } from "./customer-price";
import { ProfileDialog } from "./profile-dialog";
import { formatPercent } from "@/lib/money";
import { TradeChecks, waitingOn } from "./trade-checks";

export type DrawerTab = "links" | "tradesmen" | "customers" | "invoices" | "accounts";
type Tab = DrawerTab;

const TAB_TITLE: Record<Tab, string> = { links: "Customer links", tradesmen: "Tradesmen", customers: "Customers", invoices: "Invoices", accounts: "Accounts" };

const origin = () => (typeof window === "undefined" ? "" : window.location.origin);
export const customerUrl = (token: string) => `${origin()}/c/${token}`;
export const tradesmanUrl = (urlKey: string) => `${origin()}/t/${urlKey}`;

function customerMessage(link: CustomerLinkDTO): string {
  const hello = link.customerName ? `Hi ${firstName(link.customerName)}, ` : "Hi, ";
  return `${hello}it's ${BRAND.company}. Tap this link to tell us about your job and add a few photos or a video: ${customerUrl(link.token)}\n\nIt works until ${formatDay(link.expiresAt)}.`;
}

function tradesmanMessage(t: TradesmanDTO): string {
  return `Hi ${firstName(t.name)}, here's your personal ${BRAND.name} link to see local jobs and send your prices: ${tradesmanUrl(t.urlKey)}\n\nYour PIN is ${t.pin}. Keep it to yourself: it's what stops anyone else pricing as you.`;
}

function WhatsAppButton({ phone, message, className }: { phone: string; message: string; className?: string }) {
  const to = phone ? phoneDigits(phone) : "";
  return (
    <Button asChild variant="secondary" size="sm" className={cn("h-9 text-emerald-700", className)}>
      <a href={`https://wa.me/${to}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
        <MessageCircle className="size-3.5" />
        WhatsApp
      </a>
    </Button>
  );
}

function Card({ children, highlight, className, ...rest }: { children: ReactNode; highlight?: boolean; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2 }}
      className={cn("rounded-2xl bg-white p-4 ring-1 ring-inset transition-shadow", highlight ? "shadow-float ring-brand-300" : "ring-zinc-200", className)}
      {...rest}
    >
      {children}
    </motion.li>
  );
}

/* --------------------------------- customer links --------------------------------- */

const LINK_TONE: Record<LinkStatus, BadgeTone> = { active: "green", used: "blue", expired: "neutral", revoked: "red" };

function linkStatusText(link: CustomerLinkDTO, now: number): string {
  if (link.status === "active") return `Active · expires ${untilLabel(link.expiresAt, now)}`;
  if (link.status === "used") return link.job ? `Used · ${link.job.ref}` : "Used";
  if (link.status === "expired") return untilLabel(link.expiresAt, now).replace(/^e/, "E");
  return "Revoked";
}

function NewLinkForm({ onCreated, onCancel }: { onCreated: (link: CustomerLinkDTO) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [hours, setHours] = useState("168");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const made = await api<{ link: CustomerLinkDTO }>("/api/admin/links", { body: { customerName: name, customerPhone: phone, customerEmail: "", note, expiresInHours: Number(hours) } });
      onCreated(made.link);
    } catch (error) {
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3.5 rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200" data-testid="link-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Customer's name" optional name="linkName" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} error={errors.customerName} />
        <TextField label="Their mobile" optional name="linkPhone" type="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.customerPhone} hint="For the WhatsApp button" />
      </div>
      <TextField label="Note to self" optional name="linkNote" autoComplete="off" maxLength={300} placeholder="e.g. Rang about a leaking roof" value={note} onChange={(e) => setNote(e.target.value)} />
      <ChoiceChips label="Link works for" size="sm" value={hours} onChange={(v) => v && setHours(v)} options={LINK_EXPIRY_CHOICES.map((c) => ({ value: String(c.hours), label: c.label }))} />
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="create-link">
          Create link
        </Button>
      </div>
    </form>
  );
}

function LinkCard({ link, now, fresh, onViewJob, refresh }: { link: CustomerLinkDTO; now: number; fresh: boolean; onViewJob: (jobId: string) => void; refresh: () => unknown }) {
  const { pending, run } = useAction(refresh);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const usable = link.status === "active";
  const patch = (action: "revoke" | "restore" | "extend", message: string, hours?: number) =>
    run(action, () => api(`/api/admin/links/${link.id}`, { method: "PATCH", body: { action, hours } }), message);

  return (
    <Card highlight={fresh} data-testid="link-card" data-status={link.status} data-token={link.token}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14.5px] font-semibold text-zinc-900">{link.customerName || "Unnamed customer"}</p>
          {link.note && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-zinc-500">{link.note}</p>}
        </div>
        <Menu
          trigger={
            <button type="button" aria-label="More actions" className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" data-testid="link-menu">
              <MoreHorizontal className="size-4" />
            </button>
          }
        >
          <MenuItem icon={<ExternalLink className="size-4" />} onSelect={() => window.open(customerUrl(link.token), "_blank", "noopener")}>
            Open the link
          </MenuItem>
          {!link.job && link.status !== "revoked" && (
            <MenuItem icon={<CalendarPlus className="size-4" />} hint="From now" onSelect={() => void patch("extend", "Link extended by 7 days", 168)} testId="link-extend">
              {link.status === "expired" ? "Reactivate for 7 days" : "Give it 7 more days"}
            </MenuItem>
          )}
          {link.status === "revoked" ? (
            <MenuItem icon={<RotateCcw className="size-4" />} onSelect={() => void patch("restore", "Link restored")}>
              Restore
            </MenuItem>
          ) : (
            <MenuItem icon={<Ban className="size-4" />} hint={link.job ? "Stops the customer following their job" : "Stops it working straight away"} onSelect={() => void patch("revoke", "Link revoked")} testId="link-revoke">
              Revoke
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem tone="danger" icon={<Trash2 className="size-4" />} onSelect={() => setConfirmDelete(true)}>
            Delete
          </MenuItem>
        </Menu>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <Badge tone={LINK_TONE[link.status]}>
          {link.status === "active" && <Clock className="size-3" />}
          {linkStatusText(link, now)}
        </Badge>
        <span className="text-[12px] text-zinc-500">{link.openCount === 0 ? "Not opened yet" : `Opened ${link.openCount === 1 ? "once" : `${link.openCount} times`}${link.lastOpenedAt ? `, last ${timeAgo(link.lastOpenedAt, now)}` : ""}`}</span>
      </div>

      {link.status !== "revoked" && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-zinc-50 py-1.5 pl-3 pr-1.5 ring-1 ring-inset ring-zinc-200">
          <Link2 className="size-3.5 shrink-0 text-zinc-400" />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-600" data-testid="link-url">
            {customerUrl(link.token).replace(/^https?:\/\//, "")}
          </span>
          <CopyButton text={() => customerUrl(link.token)} variant="primary" size="sm" className="h-8" toastMessage="Link copied" data-testid="copy-link">
            Copy
          </CopyButton>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {usable && (
          <>
            <CopyButton text={() => customerMessage(link)} variant="secondary" size="sm" className="h-9" copiedLabel="Message copied">
              Copy message
            </CopyButton>
            <WhatsAppButton phone={link.customerPhone} message={customerMessage(link)} />
          </>
        )}
        {link.job && (
          <Button variant="secondary" size="sm" className="h-9" onClick={() => onViewJob(link.job?.id ?? "")}>
            View {link.job.ref} on the map
          </Button>
        )}
        {link.status === "expired" && (
          <Button variant="secondary" size="sm" className="h-9" loading={pending === "extend"} onClick={() => void patch("extend", "Link reactivated for 7 days", 168)}>
            <CalendarPlus className="size-3.5" />
            Reactivate for 7 days
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this link?"
        body={link.job ? `The customer will no longer be able to follow ${link.job.ref}. The job itself stays.` : "It stops working straight away and can't be brought back."}
        confirmLabel="Delete link"
        loading={pending === "delete"}
        onConfirm={async () => {
          await run("delete", () => api(`/api/admin/links/${link.id}`, { method: "DELETE" }), "Link deleted");
          setConfirmDelete(false);
        }}
      />
    </Card>
  );
}

/* ----------------------------------- tradesmen ----------------------------------- */

function NewTradesmanForm({ onCreated, onCancel }: { onCreated: (tradesman: TradesmanDTO) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [phone, setPhone] = useState("");
  const [postcode, setPostcode] = useState("");
  const [trades, setTrades] = useState<CategoryId[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // The link follows the business name until the admin types their own.
  const shownSlug = slug ?? slugify(business || name);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const made = await api<{ tradesman: TradesmanDTO }>("/api/admin/tradesmen", {
        body: { name, businessName: business, phone, email: "", trades, basePostcode: postcode, notes: "", slug: slugify(shownSlug) },
      });
      onCreated(made.tradesman);
    } catch (error) {
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3.5 rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200" data-testid="tradesman-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Their name" name="tradeName" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <TextField label="Business name" optional name="tradeBusiness" autoComplete="off" value={business} onChange={(e) => setBusiness(e.target.value)} error={errors.businessName} />
        <TextField label="Mobile" optional name="tradePhone" type="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.phone} />
        <TextField
          label="Based at"
          optional
          name="tradePostcode"
          autoComplete="off"
          placeholder="Postcode"
          value={postcode}
          onChange={(e) => setPostcode(e.target.value.toUpperCase())}
          error={errors.basePostcode}
          hint="Shows them how far each job is"
        />
      </div>

      <div>
        <p className="mb-1.5 text-[13px] font-medium text-zinc-800">Trades</p>
        <TradeToggles value={trades} onChange={setTrades} />
      </div>

      <div>
        <label htmlFor="tradeSlug" className="mb-1.5 block text-[13px] font-medium text-zinc-800">
          Their personal link
        </label>
        <div className="flex h-11 items-center overflow-hidden rounded-xl bg-white font-mono text-[12.5px] shadow-sm ring-1 ring-inset ring-zinc-200 focus-within:ring-2 focus-within:ring-brand-500">
          <span className="shrink-0 pl-3 text-zinc-400">/t/</span>
          <input
            id="tradeSlug"
            value={shownSlug}
            onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40))}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={Boolean(errors.slug)}
            className="h-full min-w-0 flex-1 bg-transparent px-0.5 text-zinc-900 outline-none"
            style={{ fontSize: "12.5px" }}
          />
          <span className="shrink-0 pr-3 text-zinc-400">-x7k2mq</span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">A random ending is added so the link can&apos;t be guessed from their name. A 4-digit PIN is created too.</p>
        {errors.slug && (
          <p role="alert" className="text-xs text-red-600">
            {errors.slug}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="create-tradesman">
          Add tradesman
        </Button>
      </div>
    </form>
  );
}

function TradesmanCard({
  tradesman: t,
  now,
  fresh,
  onJobs,
  onPreview,
  onPayment,
  onProfile,
  onReviewId,
  usualMargin,
  refresh,
}: {
  tradesman: TradesmanDTO;
  now: number;
  usualMargin: number;
  fresh: boolean;
  onJobs: () => void;
  onPreview: () => void;
  onPayment: () => void;
  onProfile: () => void;
  onReviewId: (tradesmanId: string, start?: "look" | "send_back") => void;
  refresh: () => unknown;
}) {
  const [editingTrades, setEditingTrades] = useState(false);
  const [editingMargin, setEditingMargin] = useState(false);
  const { pending, run } = useAction(refresh);
  const [showPin, setShowPin] = useState(fresh);
  const [confirm, setConfirm] = useState<null | "pin" | "delete">(null);
  // Open to start with when something is waiting on the admin, and then left how they leave it.
  const [checking, setChecking] = useState(waitingOn(t) > 0);
  const locked = t.lockedUntil !== null && t.lockedUntil > now;
  // What they added themselves that a customer won't be shown until the admin has looked: a photo, and any of their three links.
  // Their ID comes first: somebody who has sent both pictures is waiting on the admin for a tick.
  const toCheck = [...(t.idStage === "ready" ? ["ID"] : []), ...(t.checks.some((c) => c.what === "photo" && c.state === "waiting") ? ["Photo"] : []), ...t.links.filter((link) => !link.checked && !t.checks.some((c) => c.what === link.kind && c.state === "no")).map((link) => LINK_KINDS[link.kind].short)];
  const checked = t.links.filter((link) => link.checked);

  return (
    <Card highlight={fresh} className={cn(!t.active && "bg-zinc-50")} data-testid="tradesman-card" data-key={t.urlKey} data-pin={t.pin}>
      <div className="flex items-start gap-3">
        {t.photoUrl ? (
          <Face url={t.photoUrl} className={cn(!t.active && "opacity-60")} />
        ) : (
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-semibold", t.active ? "bg-zinc-900 text-white" : "bg-zinc-200 text-zinc-500")}>{initials(t.name)}</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[14.5px] font-semibold text-zinc-900">
            <span className="truncate">{t.businessName || t.name}</span>
            {t.idVerified && <IdTick verified />}
            {t.bioVerified && <BioTick verified />}
          </p>
          <p className="truncate text-[12.5px] text-zinc-500">
            {t.businessName ? `${t.name} · ` : ""}
            {t.phone || "No number"}
          </p>
        </div>
        <Menu
          trigger={
            <button type="button" aria-label="More actions" className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" data-testid="tradesman-menu">
              <MoreHorizontal className="size-4" />
            </button>
          }
        >
          <MenuItem icon={<Eye className="size-4" />} hint="See the map exactly as they do" onSelect={onPreview} testId="preview-tradesman">
            Preview their view
          </MenuItem>
          <MenuItem icon={<ExternalLink className="size-4" />} onSelect={() => window.open(tradesmanUrl(t.urlKey), "_blank", "noopener")}>
            Open their link
          </MenuItem>
          <MenuItem icon={<BadgeCheck className="size-4" />} hint="Their photo, ID tick, reviews and company" onSelect={onProfile} testId="profile-item">
            Profile and ID
          </MenuItem>
          <MenuItem icon={<Wrench className="size-4" />} hint="What they can do" onSelect={() => setEditingTrades(true)} testId="edit-trades-item">
            Edit trades
          </MenuItem>
          <MenuItem icon={<Landmark className="size-4" />} hint="Bank details, VAT number, what they're owed" onSelect={onPayment} testId="payment-details-item">
            Payment details
          </MenuItem>
          <MenuItem icon={<Percent className="size-4" />} hint={t.marginPercent == null ? `Usual, ${formatPercent(usualMargin)}` : `Their own, ${formatPercent(t.marginPercent)}`} onSelect={() => setEditingMargin(true)} testId="trade-margin-item">
            Team and margin on their prices
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<KeyRound className="size-4" />} hint="The old PIN stops working" onSelect={() => setConfirm("pin")} testId="new-pin">
            Issue a new PIN
          </MenuItem>
          {locked && (
            <MenuItem icon={<LockOpen className="size-4" />} onSelect={() => void run("unlock", () => api(`/api/admin/tradesmen/${t.id}/unlock`, { method: "POST", body: {} }), "Link unlocked")}>
              Unlock now
            </MenuItem>
          )}
          <MenuItem
            icon={<Power className="size-4" />}
            hint={t.active ? "They can't sign in or send prices" : "Lets them back in"}
            onSelect={() => void run("active", () => api(`/api/admin/tradesmen/${t.id}`, { method: "PATCH", body: { active: !t.active } }), t.active ? "Switched off" : "Switched back on")}
            testId="toggle-active"
          >
            {t.active ? "Switch off" : "Switch back on"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" icon={<Trash2 className="size-4" />} onSelect={() => setConfirm("delete")}>
            Delete
          </MenuItem>
        </Menu>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {!t.active && <Badge tone="neutral">Switched off</Badge>}
        {t.teamMember && <Badge tone="neutral">Internal team</Badge>}
        {t.marginPercent != null && <Badge tone="neutral">Margin {formatPercent(t.marginPercent)}</Badge>}
        {locked && (
          <Badge tone="red">Locked · {untilLabel(t.lockedUntil as number, now).replace("in ", "")} left</Badge>
        )}
        <button type="button" onClick={() => setEditingTrades(true)} title="Edit trades" data-testid="edit-trades" className="-m-1 flex flex-wrap items-center gap-1.5 rounded-xl p-1 text-left transition-colors hover:bg-zinc-100">
          {t.trades.map((id) => {
            const c = categoryOf(id);
            return (
              <span key={id} className="inline-flex h-[22px] items-center gap-1 rounded-full px-2 text-[11.5px] font-medium" style={{ backgroundColor: c.tint, color: c.color }}>
                <CategoryIcon category={id} className="size-3" />
                {c.short}
              </span>
            );
          })}
          <span className="inline-flex h-[22px] items-center gap-1 px-1 text-[11.5px] font-medium text-zinc-600">
            <Wrench className="size-3" />
            {t.trades.length === 0 ? "Add trades" : "Edit"}
          </span>
        </button>
        <TradesDialog open={editingTrades} onClose={() => setEditingTrades(false)} url={`/api/t/${t.urlKey}/trades`} trades={t.trades} own={false} onSaved={refresh} />
        <TradeMarginDialog open={editingMargin} tradesman={{ id: t.id, name: t.businessName || t.name, marginPercent: t.marginPercent, teamMember: t.teamMember }} usual={usualMargin} onClose={() => setEditingMargin(false)} onSaved={refresh} />
      </div>

      <p className="mt-2 text-[12px] text-zinc-500">
        {[t.baseLabel, plural(t.quoteCount, "price"), t.wonCount > 0 ? `${t.wonCount} won` : null, t.lastSeenAt ? `seen ${timeAgo(t.lastSeenAt, now)}` : "not signed in yet"].filter(Boolean).join(" · ")}
      </p>

      {/* Where they stand on the optional extras: an account, bank details, and anything owed. */}
      <button
        type="button"
        onClick={onPayment}
        data-testid="payment-details"
        className="mt-2.5 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-zinc-50 px-3 py-2 text-left text-[12px] ring-1 ring-inset ring-zinc-200 transition-colors hover:bg-zinc-100"
      >
        <span className={cn("inline-flex items-center gap-1", t.account ? "text-zinc-700" : "text-zinc-400")} data-testid="has-account" data-value={t.account ? "yes" : "no"}>
          <CircleUserRound className="size-3.5" />
          {t.account ? (t.account.active ? "Has an account" : "Account switched off") : "No account"}
        </span>
        <span className={cn("inline-flex items-center gap-1", !t.bank ? "text-zinc-400" : t.bank.checked ? "text-emerald-700" : "text-amber-700")} data-testid="bank-status" data-value={!t.bank ? "none" : t.bank.checked ? "checked" : "unchecked"}>
          <Landmark className="size-3.5" />
          {!t.bank ? "No bank details" : t.bank.checked ? "Bank details checked" : "Bank details to check"}
        </span>
        {t.invoiceCount > 0 && (
          <span className={cn("inline-flex items-center gap-1", t.duePence > 0 ? "font-medium text-sky-700" : "text-zinc-500")} data-testid="owed">
            <ReceiptText className="size-3.5" />
            {t.duePence > 0 ? `${formatPence(t.duePence)} to pay` : `${formatPence(t.paidPence)} paid`}
          </span>
        )}
      </button>

      {/* What a customer is shown next to their prices: the ID tick, and the reviews and company once you've checked them. */}
      <button
        type="button"
        onClick={onProfile}
        data-testid="profile-details"
        className={cn(
          "mt-2 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-left text-[12px] ring-1 ring-inset transition-colors",
          toCheck.length > 0 ? "bg-amber-50 ring-amber-200 hover:bg-amber-100/70" : "bg-zinc-50 ring-zinc-200 hover:bg-zinc-100",
        )}
      >
        <span className={cn("inline-flex items-center gap-1", t.idVerified ? "font-medium text-[#1565d8]" : "text-zinc-400")} data-testid="id-status" data-value={t.idVerified ? "yes" : "no"}>
          <IdTick verified={t.idVerified} className="size-3.5" />
          {t.idVerified ? "ID verified" : "ID not verified"}
        </span>
        <span className={cn("inline-flex items-center gap-1", t.bioVerified ? "font-medium text-[#6d28d9]" : "text-[#7c3aed]/60")} data-testid="bio-status" data-value={t.bioVerified ? "yes" : "no"}>
          <BioTick verified={t.bioVerified} className="size-3.5" />
          {t.bioVerified ? "Biometric" : "No biometric"}
        </span>
        {toCheck.length > 0 && (
          <span className="inline-flex items-center gap-1 font-medium text-amber-800" data-testid="links-to-check">
            <ShieldAlert className="size-3.5" />
            {listOf(toCheck)} to check
          </span>
        )}
        <span className={cn("inline-flex items-center gap-1", checked.length > 0 ? "text-emerald-700" : "text-zinc-400")} data-testid="links-status" data-value={String(checked.length)}>
          <Star className="size-3.5" />
          {checked.length > 0 ? `${checked.map((link) => LINK_KINDS[link.kind].short).join(", ")} shown` : toCheck.length > 0 ? "Nothing shown yet" : "No reviews or company"}
        </span>
      </button>

      <button type="button" aria-expanded={checking} onClick={() => setChecking((v) => !v)} className="mt-2 text-[12.5px] font-medium text-zinc-700 underline-offset-2 hover:underline" data-testid="checks-toggle">
        {checking ? "Hide checks" : "Show checks"}
      </button>
      {checking && <TradeChecks tradesman={t} refresh={refresh} onReviewId={onReviewId} className="mt-2" />}

      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <div className="flex min-w-0 items-center gap-2 rounded-xl bg-zinc-50 py-1.5 pl-3 pr-1.5 ring-1 ring-inset ring-zinc-200">
          <Link2 className="size-3.5 shrink-0 text-zinc-400" />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-600" data-testid="tradesman-url">
            /t/{t.urlKey}
          </span>
          <CopyButton text={() => tradesmanUrl(t.urlKey)} variant="ghost" size="icon-sm" toastMessage="Link copied" aria-label="Copy link" />
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-zinc-50 py-1.5 pl-3 pr-1.5 ring-1 ring-inset ring-zinc-200">
          <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">PIN</span>
          <span className="w-[46px] text-center font-mono text-[14px] font-semibold tabular-nums tracking-[0.12em] text-zinc-900" data-testid="tradesman-pin">
            {showPin ? t.pin : "••••"}
          </span>
          <button type="button" aria-label={showPin ? "Hide PIN" : "Show PIN"} onClick={() => setShowPin((v) => !v)} className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900" data-testid="toggle-pin">
            {showPin ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </div>

      <Button variant="secondary" size="sm" className="mt-3 h-10 w-full" onClick={onJobs} data-testid="person-jobs">
        <BriefcaseBusiness className="size-4" />
        See jobs
      </Button>

      {t.active && (
        <div className="mt-2 flex flex-wrap gap-2">
          <CopyButton text={() => tradesmanMessage(t)} variant="primary" size="sm" className="h-9" copiedLabel="Invite copied" data-testid="copy-invite">
            Copy invite
          </CopyButton>
          <WhatsAppButton phone={t.phone} message={tradesmanMessage(t)} />
          <Button variant="secondary" size="sm" className="h-9" onClick={onPreview}>
            <Eye className="size-3.5" />
            Preview
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirm === "pin"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Issue ${firstName(t.name)} a new PIN?`}
        body="Their current PIN stops working and they're signed out on every device. You'll need to send them the new one."
        confirmLabel="Issue new PIN"
        tone="primary"
        loading={pending === "pin"}
        onConfirm={async () => {
          const ok = await run("pin", () => api(`/api/admin/tradesmen/${t.id}/pin`, { method: "POST", body: {} }), "New PIN issued");
          if (ok) setShowPin(true);
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Delete ${t.businessName || t.name}?`}
        body={
          t.quoteCount > 0
            ? `Their link stops working and their ${plural(t.quoteCount, "price")} are deleted with them. To keep the history, switch them off instead.`
            : "Their link stops working straight away."
        }
        confirmLabel="Delete tradesman"
        loading={pending === "delete"}
        onConfirm={async () => {
          await run("delete", () => api(`/api/admin/tradesmen/${t.id}`, { method: "DELETE" }), "Tradesman deleted");
          setConfirm(null);
        }}
      />
    </Card>
  );
}

/* ------------------------------------- drawer ------------------------------------- */

/**
 * Where the admin hands out access: expiring links for customers to post a
 * job, and personal PIN-protected links for tradesmen to price them.
 */
export function LinksDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  tradesmen,
  jobs,
  now,
  usualMargin,
  refresh,
  onViewJob,
  onShowJobs,
  onOpenJob,
  onPreviewTradesman,
  onReviewId,
}: {
  open: boolean;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  onClose: () => void;
  tradesmen: TradesmanDTO[];
  jobs: AdminJob[];
  now: number;
  usualMargin: number;
  refresh: () => unknown;
  onViewJob: (jobId: string) => void;
  /** Puts just these jobs on the map, with the list beside it. */
  onShowJobs: (title: string, ids: string[]) => void;
  /** Opens a job's window, wherever the admin is. */
  onOpenJob: (jobId: string) => void;
  onPreviewTradesman: (id: string) => void;
  /** Opens the two pictures a tradesman has sent to have their ID checked. */
  onReviewId: (tradesmanId: string, start?: "look" | "send_back") => void;
}) {
  const links = useSWR<{ links: CustomerLinkDTO[] }, ApiFailure>(open ? "/api/admin/links" : null, (url: string) => api(url), { refreshInterval: 6000 });
  const [creating, setCreating] = useState<Tab | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [paymentFor, setPaymentFor] = useState<string | null>(null);
  const [profileFor, setProfileFor] = useState<string | null>(null);

  const [jobsOf, setJobsOf] = useState<JobsOf | null>(null);
  const customers = useMemo(() => customersFrom(jobs), [jobs]);
  const tradePeople = useMemo(() => tradesmen.map(tradesmanPerson), [tradesmen]);
  const findTrade = useFind(tradePeople, "tradesman");
  // With nothing to narrow by, they stay in the order they came in, which is the newest first.
  const tradesShown = useMemo(() => {
    if (!findTrade.narrowed) return tradesmen;
    const keys = new Set(matchPeople(tradePeople, findTrade.filter).map((person) => person.id));
    return tradesmen.filter((t) => keys.has(t.id));
  }, [findTrade.narrowed, findTrade.filter, tradesmen, tradePeople]);

  const refreshAll = () => Promise.all([links.mutate(), refresh()]);
  const list = links.data?.links ?? [];
  // Five sections leave no room on a phone for a number on each, so the one that is open says its own.
  const tabCount = tab === "links" ? (links.data ? list.length : undefined) : tab === "tradesmen" ? tradesmen.length : tab === "customers" ? customers.length : undefined;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Links, tradesmen, customers, invoices and accounts" description="Customer links, tradesman access, customers, invoices and accounts" variant="drawer" hideClose>
      <div className="flex min-h-0 flex-1 flex-col bg-zinc-50/60" data-testid="links-drawer">
        <header className="shrink-0 space-y-3 border-b border-zinc-100 bg-white px-3 pb-4 pt-5 sm:px-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-900">
              {TAB_TITLE[tab]}
              {tabCount !== undefined && <span className="ml-1.5 font-normal text-zinc-400">{tabCount}</span>}
            </h2>
            <button type="button" aria-label="Close" onClick={onClose} className="grid size-9 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
              <X className="size-[18px]" />
            </button>
          </div>
          <Segmented<Tab>
            label="Section"
            value={tab}
            onChange={(next) => {
              onTabChange(next);
              setCreating(null);
            }}
            size="sm"
            className="flex w-full"
            itemClassName="px-1 text-[12px] min-[400px]:px-1.5 sm:text-[12.5px]"
            options={[
              { value: "links", label: <span data-testid="tab-links">Links</span> },
              { value: "tradesmen", label: <span data-testid="tab-tradesmen">Tradesmen</span> },
              { value: "customers", label: <span data-testid="tab-customers">Customers</span> },
              { value: "invoices", label: <span data-testid="tab-invoices">Invoices</span> },
              { value: "accounts", label: <span data-testid="tab-accounts">Accounts</span> },
            ]}
          />
        </header>

        <div className="scroll-slim min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 pb-safe">
          {tab === "links" ? (
            <>
              <p className="px-1 text-[13px] leading-relaxed text-zinc-600">
                Send a customer a link and they can describe their job and add photos themselves, no account needed. It lands on your map the moment they send it. Each link takes one job and stops working when it expires.
              </p>
              <AnimatePresence initial={false} mode="wait">
                {creating === "links" ? (
                  <motion.div key="form" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    <NewLinkForm
                      onCancel={() => setCreating(null)}
                      onCreated={async (link) => {
                        setCreating(null);
                        setFreshId(link.id);
                        await refreshAll();
                        toast.success("Link ready to send");
                      }}
                    />
                  </motion.div>
                ) : (
                  <motion.div key="button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <Button variant="brand" className="w-full" onClick={() => setCreating("links")} data-testid="new-link">
                      <Plus className="size-4" />
                      New customer link
                    </Button>
                  </motion.div>
                )}
              </AnimatePresence>
              {links.isLoading ? (
                <div className="space-y-3" aria-hidden="true">
                  <div className="skeleton h-32 rounded-2xl" />
                  <div className="skeleton h-32 rounded-2xl" />
                </div>
              ) : list.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-[13.5px] text-zinc-500">No links yet. Create one above and send it to a customer.</p>
              ) : (
                <ul className="space-y-3">
                  <AnimatePresence initial={false}>
                    {list.map((link) => (
                      <LinkCard key={link.id} link={link} now={now} fresh={link.id === freshId} onViewJob={onViewJob} refresh={refreshAll} />
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </>
          ) : tab === "customers" ? (
            <CustomersTab customers={customers} now={now} onJobs={setJobsOf} />
          ) : tab === "invoices" ? (
            <InvoicesTab open={open} refresh={refresh} onOpenJob={onOpenJob} />
          ) : tab === "accounts" ? (
            <AccountsTab open={open} now={now} refresh={refresh} onPreviewTradesman={onPreviewTradesman} />
          ) : (
            <>
              <p className="px-1 text-[13px] leading-relaxed text-zinc-600">
                Each tradesman gets a personal link and a 4-digit PIN. The link shows them the jobs; the PIN proves it&apos;s them before they can send a price. Five wrong PINs locks the link for a while. Their photo, ID tick and reviews are what a customer sees next to their price.
              </p>
              <AnimatePresence initial={false} mode="wait">
                {creating === "tradesmen" ? (
                  <motion.div key="form" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    <NewTradesmanForm
                      onCancel={() => setCreating(null)}
                      onCreated={async (tradesman) => {
                        setCreating(null);
                        setFreshId(tradesman.id);
                        // A search left on could hide the one just added.
                        findTrade.clear();
                        await refreshAll();
                        toast.success(`${firstName(tradesman.name)}'s link and PIN are ready`);
                      }}
                    />
                  </motion.div>
                ) : (
                  <motion.div key="button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <Button variant="brand" className="w-full" onClick={() => setCreating("tradesmen")} data-testid="new-tradesman">
                      <UserRoundPlus className="size-4" />
                      Add a tradesman
                    </Button>
                  </motion.div>
                )}
              </AnimatePresence>
              {tradesmen.length > 0 && <FindBar find={findTrade} label="Search tradesmen" placeholder="Name, trade, number or postcode" count={tradesShown.length} />}
              {tradesmen.length > 0 && tradesShown.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-[13.5px] text-zinc-500">No tradesmen match. Try fewer letters or another area.</p>
              ) : tradesmen.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-[13.5px] text-zinc-500">No tradesmen yet. Add one above to give them a link and a PIN.</p>
              ) : (
                <ul className="space-y-3">
                  <AnimatePresence initial={false}>
                    {tradesShown.map((t) => (
                      <TradesmanCard key={t.id} tradesman={t} now={now} usualMargin={usualMargin} fresh={t.id === freshId} onJobs={() => setJobsOf({ kind: "tradesman", id: t.id })} onPreview={() => onPreviewTradesman(t.id)} onPayment={() => setPaymentFor(t.id)} onProfile={() => setProfileFor(t.id)} onReviewId={onReviewId} refresh={refreshAll} />
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </>
          )}
        </div>
      </div>
      <PersonJobsDialog
        of={jobsOf}
        tradesmen={tradesmen}
        customers={customers}
        jobs={jobs}
        now={now}
        onClose={() => setJobsOf(null)}
        onOpenJob={(id) => {
          setJobsOf(null);
          onOpenJob(id);
        }}
        onShowJobs={(title, ids) => {
          setJobsOf(null);
          onShowJobs(title, ids);
        }}
      />
      <PaymentDetailsDialog tradesman={tradesmen.find((t) => t.id === paymentFor) ?? null} onClose={() => setPaymentFor(null)} refresh={refreshAll} />
      <ProfileDialog tradesman={tradesmen.find((t) => t.id === profileFor) ?? null} onClose={() => setProfileFor(null)} refresh={refreshAll} onReviewId={onReviewId} />
    </Dialog>
  );
}
