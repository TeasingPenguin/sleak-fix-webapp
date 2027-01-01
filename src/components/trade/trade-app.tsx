"use client";
import { PhotoQueue } from "./photo-queue";
import { Inbox } from "@/components/inbox";

import { SETUP_ITEMS } from "@/lib/setup";
import { ChevronRight, CircleUserRound, LockKeyhole, LogOut, MapPin, ReceiptText, Wrench } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MapStage } from "@/components/shell/map-stage";
import { CATEGORIES } from "@/lib/categories";
import { api } from "@/lib/client/api";
import { useNow } from "@/lib/client/hooks";
import { useFeed } from "@/lib/client/use-feed";
import { forgetTradeFilter } from "@/lib/client/use-trade-filter";
import { firstName, initials } from "@/lib/format";
import type { JobDTO, TradeFeed } from "@/lib/types";
import { Logo, LogoMark } from "../ui/logo";
import { Tooltip } from "../ui/tooltip";
import { AccountDrawer, type AccountTab } from "./account-drawer";
import { TRADE_TABS } from "./tabs";
import { TradeJobSection } from "./trade-job-section";
import { TradesDialog } from "./trades-dialog";
import { TrustNudgeCard } from "./trust-nudge";

/** A tradesman's map: every open job at its rough location, and somewhere to send a price. */
export function TradeApp({ urlKey, initialFeed, openJobId = null }: { urlKey: string; initialFeed: TradeFeed; /** The job a link was sent about, opened straight away. */ openJobId?: string | null }) {
  const router = useRouter();
  const base = `/api/t/${urlKey}`;
  const { feed, error, refresh } = useFeed<TradeFeed>(base, initialFeed);
  const clock = useNow();
  const me = feed?.me ?? initialFeed.me;
  const [account, setAccount] = useState<AccountTab | null>(null);
  // Back from Stripe's ID check: open their profile, where the result shows (read from Stripe, never from this address).
  // Back from linking Stripe (payouts.ts): open Bank, which asks Stripe where it has got to.
  useEffect(() => {
    const url = new URL(window.location.href);
    const back = url.searchParams.get("bio") === "1" ? "profile" : url.searchParams.get("stripe") === "1" ? "bank" : null;
    if (!back) return;
    url.searchParams.delete("bio");
    url.searchParams.delete("stripe");
    window.history.replaceState(null, "", url.pathname + url.search);
    // Not cleared on unmount: React runs this twice in development, and the second run finds the address already tidied.
    setTimeout(() => setAccount(back), 0);
  }, []);
  const [editingTrades, setEditingTrades] = useState(false);
  const signedIn = me.access === "account";

  // A new PIN was issued, or access was switched off: back to the PIN screen.
  const signedOut = error?.status === 401 || error?.status === 403 || error?.status === 404;
  useEffect(() => {
    if (signedOut) router.refresh();
  }, [signedOut, router]);

  /** Locks this device: the PIN is asked for next time. Signed in to an account, it signs out of that too. */
  const lock = async () => {
    if (signedIn) await api("/api/account/signout", { method: "POST", body: {} }).catch(() => undefined);
    await api(`${base}/lock`, { method: "POST", body: {} }).catch(() => undefined);
    router.refresh();
  };

  // The way in to the account, at the foot of the job list. What it says depends on how far they've got.
  const accountEntry = (
    <button
      type="button"
      onClick={() => setAccount("invoices")}
      data-testid="account-entry"
      className="group flex w-full items-center gap-3 rounded-2xl bg-white p-2.5 text-left shadow-sm ring-1 ring-inset ring-zinc-200 transition-colors hover:ring-zinc-300"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-800">{signedIn ? <ReceiptText className="size-5" /> : <CircleUserRound className="size-5" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold text-zinc-900">{signedIn ? "Invoices and bank details" : me.hasAccount ? "Sign in to your account" : "Create an account"}</span>
        <span className="block truncate text-[12px] text-zinc-500">{signedIn ? "What you're owed and where we pay you" : me.hasAccount ? "For your invoices and bank details" : "See your invoices and get paid faster. It's optional"}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
    </button>
  );

  // What they can do, which a PIN is enough to change.
  const tradesEntry = (
    <button
      type="button"
      onClick={() => setEditingTrades(true)}
      data-testid="trades-entry"
      className="group flex w-full items-center gap-3 rounded-2xl bg-white p-2.5 text-left shadow-sm ring-1 ring-inset ring-zinc-200 transition-colors hover:ring-zinc-300"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-800">
        <Wrench className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold text-zinc-900">Your trades</span>
        <span className="block truncate text-[12px] text-zinc-500">{me.trades.length === 0 ? "Choose the work you can do" : me.trades.map((id) => CATEGORIES[id].short).join(", ")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
    </button>
  );

  return (
    <>
      <TradesDialog
        open={editingTrades}
        onClose={() => setEditingTrades(false)}
        url={`${base}/trades`}
        trades={me.trades}
        own
        onSaved={async () => {
          await refresh();
          forgetTradeFilter(`t:${me.id}`);
        }}
      />
      <PhotoQueue base={base} refresh={refresh} />
      <MapStage
        initialOpenId={openJobId && initialFeed.jobs.some((j) => j.id === openJobId) ? openJobId : null}
        jobs={feed?.jobs as JobDTO[] | undefined}
        now={Math.max(clock, feed?.now ?? 0)}
        failed={Boolean(error) && !feed}
        frameKey={`t:${me.id}`}
        tabs={TRADE_TABS}
        listTitle="Jobs"
        listFooter={
          <div className="space-y-2">
            {tradesEntry}
            {accountEntry}
          </div>
        }
        banner={
          me.setup && !me.setup.done ? (
            <button
              type="button"
              onClick={() => setAccount("profile")}
              className="block w-full rounded-xl bg-amber-500 px-3 py-2 text-left text-[12.5px] text-amber-950 shadow-sm"
              data-testid="setup-banner"
              data-have={me.setup.have.length}
            >
              <span className="block font-semibold">
                Add {me.setup.needed - me.setup.have.length === 1 ? "one more thing" : `${me.setup.needed - me.setup.have.length} things`} to your profile to see jobs
              </span>
              <span className="mt-0.5 block leading-snug">{SETUP_ITEMS.map((item) => `${me.setup?.have.includes(item.id) ? "✓ " : ""}${item.label}`).join(" · ")}</span>
              <span className="mt-1 block font-semibold underline underline-offset-2">Open my profile</span>
            </button>
          ) : me.redo > 0 ? (
            <button
              type="button"
              onClick={() => setAccount("profile")}
              className="flex h-9 w-full items-center gap-2 rounded-xl bg-red-600 px-3 text-left text-[12.5px] font-medium text-white shadow-sm"
              data-testid="redo-banner"
            >
              <span className="min-w-0 truncate">{me.redo === 1 ? "Your profile: 1 thing to redo" : `Your profile: ${me.redo} things to redo`}</span>
              <span className="ml-auto shrink-0 underline underline-offset-2">{signedIn ? "See what" : me.hasAccount ? "Sign in" : "Make an account"}</span>
            </button>
          ) : me.profileToAdd.length > 0 ? (
            <TrustNudgeCard tradesmanId={me.id} missing={me.profileToAdd} onOpen={() => setAccount("profile")} />
          ) : undefined
        }
        myTrades={me.trades}
        rememberAs={`t:${me.id}`}
        showLocate
        topBar={
          <>
            <span className="hidden sm:block">
              <Logo />
            </span>
            <LogoMark className="sm:hidden" />
            <span className="ml-auto flex min-w-0 items-center gap-2.5">
              {signedIn && <Inbox role="trade" base={base} />}
              <span className="min-w-0 text-right leading-tight">
                <span className="block truncate text-[13.5px] font-semibold text-zinc-900" data-testid="trade-name">
                  {me.businessName || me.name}
                </span>
                <span className="flex items-center justify-end gap-1 truncate text-[11.5px] text-zinc-500">
                  {me.baseLabel ? (
                    <>
                      <MapPin className="size-3 shrink-0" />
                      <span className="truncate">{me.baseLabel}</span>
                    </>
                  ) : (
                    `Signed in as ${firstName(me.name)}`
                  )}
                </span>
              </span>
              <Tooltip label={signedIn ? "Your account" : me.hasAccount ? "Sign in to your account" : "Create an account"}>
                <button
                  type="button"
                  aria-label="Your account"
                  data-testid="trade-account"
                  data-access={me.access}
                  onClick={() => setAccount(me.redo > 0 ? "profile" : "invoices")}
                  className="relative grid size-9 shrink-0 place-items-center rounded-full bg-zinc-900 text-[12.5px] font-semibold text-white transition-transform hover:scale-105 active:scale-95"
                >
                  {initials(me.name)}
                  {me.redo > 0 && (
                    <span
                      className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-red-600 text-[10px] font-bold text-white ring-2 ring-white"
                      data-testid="redo-count"
                    >
                      {me.redo}
                    </span>
                  )}
                  {signedIn && <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-emerald-500 ring-2 ring-white" aria-hidden="true" />}
                </button>
              </Tooltip>
              <Tooltip label={signedIn ? "Sign out" : "Lock (asks for your PIN next time)"}>
                <button
                  type="button"
                  aria-label={signedIn ? "Sign out" : "Lock"}
                  data-testid="trade-lock"
                  onClick={() => void lock()}
                  className="grid size-9 shrink-0 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-900/5 hover:text-zinc-900"
                >
                  {signedIn ? <LogOut className="size-[18px]" /> : <LockKeyhole className="size-[18px]" />}
                </button>
              </Tooltip>
            </span>
          </>
        }
        detail={(job) =>
          job.role === "tradesman"
            ? {
                body: (
                  <TradeJobSection
                    draftOwner={me.id}
                    chat={signedIn}
                    job={job}
                    api={base}
                    now={Math.max(clock, feed?.now ?? 0)}
                    refresh={refresh}
                    onOpenAccount={() => setAccount("invoices")}
                  />
                ),
              }
            : { body: null }
        }
      />
      <AccountDrawer
        open={account !== null}
        onClose={() => setAccount(null)}
        base={base}
        me={me}
        tab={account ?? "invoices"}
        onTabChange={setAccount}
        onSignedIn={async () => {
          // The feed says how this device got in; the page itself is re-rendered so a reload shows the same.
          await refresh();
          router.refresh();
        }}
      />
    </>
  );
}
