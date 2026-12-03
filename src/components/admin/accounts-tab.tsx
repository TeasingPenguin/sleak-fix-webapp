"use client";

import { CircleCheck, CircleUserRound, Clock, Eye, HardHat, KeyRound, Mail, MessageCircle, MessageSquareText, MoreHorizontal, Power, ShieldAlert, ShieldCheck, Trash2, UserRound, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { firstName, formatDateTime, formatDay, initials, phoneDigits, plural, timeAgo, ukMobile, untilLabel } from "@/lib/format";
import type { AccountDTO, PendingSignupDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { ConfirmDialog } from "../ui/dialog";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";

type Reset = { url: string; expiresAt: number };

function resetMessage(account: AccountDTO, reset: Reset): string {
  return `Hi ${firstName(account.tradesman?.name || account.name) || "there"}, here's a link to choose a new ${BRAND.name} password: ${reset.url}\n\nIt works once, until ${formatDay(reset.expiresAt)}.`;
}

function AccountCard({ account, now, refresh, onPreviewTradesman }: { account: AccountDTO; now: number; refresh: () => unknown; onPreviewTradesman: (id: string) => void }) {
  const { pending, run } = useAction(refresh);
  const [reset, setReset] = useState<Reset | null>(null);
  const [confirm, setConfirm] = useState(false);
  const isTrade = account.kind === "tradesman";

  const makeReset = async () => {
    try {
      const made = await api<{ path: string; expiresAt: number }>(`/api/admin/accounts/${account.id}/reset`, { method: "POST", body: {} });
      setReset({ url: `${window.location.origin}${made.path}`, expiresAt: made.expiresAt });
      void refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2 }}
      data-testid="account-card"
      data-kind={account.kind}
      data-email={account.email}
      className={cn("rounded-2xl p-4 ring-1 ring-inset ring-zinc-200", account.active ? "bg-white" : "bg-zinc-50")}
    >
      <div className="flex items-start gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-semibold", account.active ? (isTrade ? "bg-zinc-900 text-white" : "bg-brand-100 text-brand-900") : "bg-zinc-200 text-zinc-500")}>{initials(account.name || account.email)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold text-zinc-900">{account.name || "No name"}</p>
          <p className="truncate text-[12.5px] text-zinc-500">{account.email}</p>
        </div>
        <Menu
          trigger={
            <button type="button" aria-label="More actions" className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" data-testid="account-menu">
              <MoreHorizontal className="size-4" />
            </button>
          }
        >
          {account.tradesman && (
            <MenuItem icon={<Eye className="size-4" />} onSelect={() => onPreviewTradesman(account.tradesman?.id ?? "")}>
              Preview their view
            </MenuItem>
          )}
          <MenuItem icon={<KeyRound className="size-4" />} hint="For a forgotten password. Works once, for a day" onSelect={() => void makeReset()} testId="account-reset">
            Make a password reset link
          </MenuItem>
          <MenuItem
            icon={<Power className="size-4" />}
            hint={account.active ? "Signs them out. Their link still works" : "Lets them sign in again"}
            onSelect={() => void run("active", () => api(`/api/admin/accounts/${account.id}`, { method: "PATCH", body: { active: !account.active } }), account.active ? "Account switched off" : "Account switched back on")}
            testId="account-toggle"
          >
            {account.active ? "Switch off" : "Switch back on"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" icon={<Trash2 className="size-4" />} onSelect={() => setConfirm(true)} testId="account-delete">
            Remove the account
          </MenuItem>
        </Menu>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Badge tone={isTrade ? "dark" : "brand"}>
          {isTrade ? <HardHat className="size-3" /> : <UserRound className="size-3" />}
          {isTrade ? "Tradesman" : "Customer"}
        </Badge>
        {account.verified && (
          <Badge tone="green">
            <ShieldCheck className="size-3" />
            Email and mobile confirmed
          </Badge>
        )}
        {!account.active && <Badge tone="neutral">Switched off</Badge>}
        {account.lockedUntil && <Badge tone="red">Paused · {untilLabel(account.lockedUntil, now).replace("in ", "")} left</Badge>}
        {account.resetExpiresAt && !reset && <Badge tone="amber">Reset link waiting</Badge>}
      </div>

      <p className="mt-2 text-[12px] text-zinc-500">
        {[!isTrade ? plural(account.jobCount, "job") : null, account.lastLoginAt ? `signed in ${timeAgo(account.lastLoginAt, now)}` : "never signed in", `made ${timeAgo(account.createdAt, now)}`].filter(Boolean).join(" · ")}
      </p>

      <AnimatePresence initial={false}>
        {reset && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
            <div className="mt-3 rounded-2xl bg-amber-50 p-3.5 ring-1 ring-inset ring-amber-200/70" data-testid="reset-link">
              <p className="text-[13px] font-semibold text-amber-950">Reset link ready</p>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-amber-900">Send this to them yourself. It works once and stops on {formatDay(reset.expiresAt)}. It isn&apos;t shown again.</p>
              <p className="mt-2 truncate rounded-lg bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-zinc-600 ring-1 ring-inset ring-amber-200" data-testid="reset-url">
                {reset.url}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <CopyButton text={reset.url} variant="primary" size="sm" className="h-9" toastMessage="Link copied" data-testid="copy-reset">
                  Copy link
                </CopyButton>
                <CopyButton text={() => resetMessage(account, reset)} variant="secondary" size="sm" className="h-9" copiedLabel="Message copied">
                  Copy message
                </CopyButton>
                {account.phone && (
                  <Button asChild variant="secondary" size="sm" className="h-9 text-emerald-700">
                    <a href={`https://wa.me/${phoneDigits(account.phone)}?text=${encodeURIComponent(resetMessage(account, reset))}`} target="_blank" rel="noreferrer">
                      <MessageCircle className="size-3.5" />
                      WhatsApp
                    </a>
                  </Button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Remove ${account.name || account.email}'s account?`}
        body={
          isTrade
            ? "Only the email and password go. Their link and PIN keep working, and their prices, invoices and bank details all stay. They can make a new account from their link."
            : "Only the email and password go. Their jobs stay, and any link you've sent them keeps working."
        }
        confirmLabel="Remove account"
        loading={pending === "delete"}
        onConfirm={async () => {
          await run("delete", () => api(`/api/admin/accounts/${account.id}`, { method: "DELETE" }), "Account removed");
          setConfirm(false);
        }}
      />
    </motion.li>
  );
}

/* ------------------------------ part-way through signing up ------------------------------ */

const codeMessage = (code: string, expiresAt: number) =>
  `Your ${BRAND.name} code is ${code}. Open the link you made your account from and type it in to finish. It works until ${formatDateTime(expiresAt)}. Don't share it with anyone.`;

/** One of the two codes somebody is waiting for: confirmed, on its way from a service, or the admin's to pass on. */
function CodeRow({ channel, to, verified, delivery, code, expiresAt }: { channel: "email" | "sms"; to: string; verified: boolean; delivery: "sent" | "manual"; code: string | null; expiresAt: number }) {
  const Icon = channel === "email" ? Mail : MessageSquareText;
  const message = code ? codeMessage(code, expiresAt) : "";
  return (
    <div className="flex items-start gap-2.5" data-testid={`signup-${channel}`} data-state={verified ? "confirmed" : code ? "pass-on" : "sent"}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", verified ? "text-emerald-600" : "text-zinc-400")} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] text-zinc-800">{channel === "email" ? to : ukMobile(to)}</p>
        {verified ? (
          <p className="flex items-center gap-1 text-[12.5px] font-medium text-emerald-700">
            <CircleCheck className="size-3.5" />
            Confirmed
          </p>
        ) : code ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-white px-2.5 py-1 font-mono text-[17px] font-semibold tabular-nums tracking-[0.14em] text-zinc-900 ring-1 ring-inset ring-amber-300" data-testid={`signup-${channel}-code`}>
              {code}
            </span>
            <CopyButton text={code} variant="secondary" size="sm" className="h-8" toastMessage="Code copied">
              Copy
            </CopyButton>
            {/* Each button sends to the address they typed, which is what makes the code prove anything. */}
            {channel === "email" ? (
              <Button asChild variant="primary" size="sm" className="h-8">
                <a href={`mailto:${to}?subject=${encodeURIComponent(`Your ${BRAND.name} code`)}&body=${encodeURIComponent(message)}`}>
                  <Mail className="size-3.5" />
                  Email it
                </a>
              </Button>
            ) : (
              <>
                <Button asChild variant="primary" size="sm" className="h-8">
                  <a href={`sms:+${phoneDigits(to)}?&body=${encodeURIComponent(message)}`}>
                    <MessageSquareText className="size-3.5" />
                    Text it
                  </a>
                </Button>
                <Button asChild variant="secondary" size="sm" className="h-8 text-emerald-700">
                  <a href={`https://wa.me/${phoneDigits(to)}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                    <MessageCircle className="size-3.5" />
                    WhatsApp
                  </a>
                </Button>
              </>
            )}
          </div>
        ) : (
          <p className="text-[12.5px] text-zinc-500">{delivery === "sent" ? (channel === "email" ? "Emailed to them. Waiting for them to type it in." : "Texted to them. Waiting for them to type it in.") : "Waiting for a new code."}</p>
        )}
      </div>
    </div>
  );
}

function SignupCard({ signup, now, refresh }: { signup: PendingSignupDTO; now: number; refresh: () => unknown }) {
  const { pending, run } = useAction(refresh);
  const yours = Boolean(signup.emailCode || signup.smsCode);
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.2 }}
      data-testid="signup-card"
      data-email={signup.email}
      data-kind={signup.kind}
      className={cn("rounded-2xl p-4 ring-1 ring-inset", yours ? "bg-amber-50 ring-amber-200" : "bg-white ring-zinc-200")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[14.5px] font-semibold text-zinc-900">{signup.name || "No name"}</p>
          {/* Whose link it came through, as you know them: what was typed above is only what somebody typed. */}
          {signup.linkName && (
            <p className="truncate text-[12.5px] text-zinc-600" data-testid="signup-link-name">
              From {signup.linkName}&apos;s link
            </p>
          )}
          <p className="flex items-center gap-1 text-[12px] text-zinc-500">
            <Clock className="size-3" />
            Started {timeAgo(signup.createdAt, now)} · runs out {untilLabel(signup.expiresAt, now)}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          <Badge tone={signup.kind === "tradesman" ? "dark" : "brand"}>
            {signup.kind === "tradesman" ? <HardHat className="size-3" /> : <UserRound className="size-3" />}
            {signup.kind === "tradesman" ? "Tradesman" : "Customer"}
          </Badge>
          {/* Nobody you know, or somebody who gave up: it would otherwise sit here until its time ran out. */}
          <button
            type="button"
            aria-label="Remove this sign-up"
            title="Remove. They can start again from their link"
            disabled={pending !== null}
            onClick={() => void run("dismiss", () => api(`/api/admin/signups/${signup.id}`, { method: "DELETE" }), "Removed. They can start again from their link")}
            className="-mr-1 grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-900/5 hover:text-zinc-900 disabled:opacity-50"
            data-testid="signup-dismiss"
          >
            <X className="size-4" />
          </button>
        </span>
      </div>
      {/*
        A text only ever goes out by itself to a mobile that was already on file. So a mobile here that isn't on file was typed by
        whoever holds the link (and PIN), which is all it takes to ask. Say so before a code goes anywhere.
      */}
      {!signup.phoneMatches && !signup.smsVerified && (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-white px-3 py-2 text-[12.5px] leading-snug text-red-700 ring-1 ring-inset ring-red-200" data-testid="signup-phone-differs" data-on-file={signup.phoneOnFile ? "other" : "none"}>
          <ShieldAlert className="mt-px size-3.5 shrink-0" />
          <span>
            {signup.phoneOnFile
              ? `This isn't the number you have for them (${ukMobile(signup.phoneOnFile)}). Ring them on that one and ask before you send anything.`
              : "You have no mobile on file for them, so they typed this one. Make sure it's really theirs before you send anything."}
          </span>
        </p>
      )}
      <div className="mt-3 space-y-3">
        <CodeRow channel="email" to={signup.email} verified={signup.emailVerified} delivery={signup.emailDelivery} code={signup.emailCode} expiresAt={signup.expiresAt} />
        <CodeRow channel="sms" to={signup.phone} verified={signup.smsVerified} delivery={signup.smsDelivery} code={signup.smsCode} expiresAt={signup.expiresAt} />
      </div>
    </motion.li>
  );
}

/** Who has made an account. Nobody has to: this is the list of those who chose to. */
export function AccountsTab({ open, now, refresh, onPreviewTradesman }: { open: boolean; now: number; refresh: () => unknown; onPreviewTradesman: (id: string) => void }) {
  // Somebody may be sitting waiting for a code, so this is looked at often.
  const query = useSWR<{ accounts: AccountDTO[]; signups: PendingSignupDTO[] }, ApiFailure>(open ? "/api/admin/accounts" : null, (url: string) => api(url), { refreshInterval: 4000 });
  const refreshAll = () => Promise.all([query.mutate(), refresh()]);
  const accounts = query.data?.accounts ?? [];
  const signups = query.data?.signups ?? [];
  const toPassOn = signups.some((s) => s.emailCode || s.smsCode);

  return (
    <>
      <p className="px-1 text-[13px] leading-relaxed text-zinc-600">
        Accounts are optional. A tradesman can make one from their link once their PIN is in, to see their invoices and tell you where to pay them. A customer can make one after sending a job, to post another without a new link. Each is only made once a code sent to their email and another to their mobile have both been typed in. You never see or set anybody&apos;s password.
      </p>
      {signups.length > 0 && (
        <section data-testid="signups" className="space-y-2.5">
          <div className="px-1">
            <h3 className="text-[13px] font-semibold uppercase tracking-wider text-zinc-500">Waiting for their codes</h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-600">
              {toPassOn
                ? "These codes are yours to pass on. Use the buttons, so each one goes to the email or mobile they typed: that is what proves it's theirs. Never read one out to somebody who rings."
                : "Their codes have been sent. They show here until both are typed in or the time runs out."}
            </p>
          </div>
          <ul className="space-y-3">
            <AnimatePresence initial={false}>
              {signups.map((signup) => (
                <SignupCard key={signup.id} signup={signup} now={now} refresh={refreshAll} />
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}
      {query.isLoading ? (
        <div className="space-y-3" aria-hidden="true">
          <div className="skeleton h-28 rounded-2xl" />
          <div className="skeleton h-28 rounded-2xl" />
        </div>
      ) : accounts.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-zinc-300 px-4 py-10 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-zinc-900/5 text-zinc-500">
            <CircleUserRound className="size-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-zinc-900">Nobody has made an account yet</p>
          <p className="mt-1 max-w-[36ch] text-[13px] leading-relaxed text-zinc-500">Everything still works without one. They&apos;ll appear here as people choose to.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false}>
            {accounts.map((account) => (
              <AccountCard key={account.id} account={account} now={now} refresh={refreshAll} onPreviewTradesman={onPreviewTradesman} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </>
  );
}
