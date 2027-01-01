"use client";

import { ChevronRight, CircleUserRound, KeyRound, MapPin, PartyPopper, Tag, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Section } from "@/components/job/job-detail";
import { MapStage, type StageHandle, type StageTab } from "@/components/shell/map-stage";
import { Inbox } from "@/components/inbox";
import { SignUpForm } from "@/components/account/sign-in";
import { BRAND } from "@/lib/brand";
import { leaveFor } from "@/lib/client/navigate";
import { useIsDesktop, useNow } from "@/lib/client/hooks";
import { useFeed } from "@/lib/client/use-feed";
import { formatPence } from "@/lib/format";
import type { CustomerFeed, CustomerJob, JobDTO, LinkAccountState } from "@/lib/types";
import { Dialog, DialogHeader } from "../ui/dialog";
import { Logo } from "../ui/logo";
import { beside } from "./agree";
import { ScopeEditor } from "./scope-editor";
import { hasPrices, lowestPrice, PriceOptions, PricesFooter } from "./price-options";
import { Timeline } from "./timeline";
import { TrackerPanel } from "./tracker-panel";

const TABS: StageTab[] = [{ id: "all", label: "Your job", filter: () => true, empty: { title: "Nothing here yet", body: "Your job will appear once it has been sent." } }];

/**
 * What a customer sees under the brief in their job's window: the prices on
 * it, how far along it is, and their own details so they can check what they sent.
 */
export function CustomerJobSection({ job, acceptUrl, refresh, preview = false }: { job: CustomerJob; acceptUrl: string; refresh: () => unknown; /** Set when it is the admin looking as this customer. */ preview?: boolean }) {
  return (
    <>
      {hasPrices(job) && (
        <div id="your-prices" className="scroll-mt-2">
          <Section title={job.agreed || job.bill ? "Your price" : job.options.length === 1 ? "Your price so far" : `Your prices so far · ${job.options.length}`}>
            <PriceOptions job={job} acceptUrl={acceptUrl} refresh={refresh} preview={preview} />
          </Section>
        </div>
      )}
      {job.status === "open" && !preview && (
        <Section title="What's included">
          <p className="text-[13px] leading-relaxed text-zinc-600">Check your lists against each price. If something isn&apos;t right, change yours before you accept.</p>
          <ScopeEditor job={job} url={beside(acceptUrl, "scope")} refresh={refresh} preview={preview} />
        </Section>
      )}
      <Section title="Progress">
        <Timeline job={job} />
      </Section>
      <Section title="What you told us" className="pb-7">
        <dl className="space-y-3.5 text-[14px]">
          <div className="flex gap-3">
            <MapPin className="mt-0.5 size-4 shrink-0 text-zinc-400" />
            <div>
              <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Address</dt>
              <dd className="text-zinc-800">{[job.addressLine, job.postcode].filter(Boolean).join(", ") || job.areaLabel}</dd>
              <dd className="mt-0.5 text-[12.5px] text-zinc-500">Tradesmen only see the rough area until one is chosen.</dd>
            </div>
          </div>
          {job.accessNotes && (
            <div className="flex gap-3">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <div>
                <dt className="text-[11.5px] font-medium uppercase tracking-wider text-zinc-400">Access</dt>
                <dd className="whitespace-pre-line text-zinc-800">{job.accessNotes}</dd>
              </div>
            </div>
          )}
        </dl>
      </Section>
    </>
  );
}

/**
 * The offer of an account, on a customer's tracking page. It is never needed:
 * the link carries on working. What it adds is being able to post the next
 * job without waiting to be sent another link.
 */
function AccountOffer({ token, state, prefill }: { token: string; state: LinkAccountState; prefill: { name: string; phone: string; email: string } }) {
  const [open, setOpen] = useState(false);
  const row = "group flex w-full items-center gap-3 rounded-2xl bg-white p-2.5 text-left shadow-sm ring-1 ring-inset ring-zinc-200 transition-colors hover:ring-zinc-300";
  const icon = (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-800">
      <CircleUserRound className="size-5" />
    </span>
  );
  const arrow = <ChevronRight className="size-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />;

  if (state !== "none") {
    return (
      <a href="/account" className={row} data-testid="account-offer" data-state={state}>
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-zinc-900">{state === "signed_in" ? "See all your jobs" : "Sign in to your account"}</span>
          <span className="block truncate text-[12px] text-zinc-500">{state === "signed_in" ? "And post another without a new link" : "This job is on it, with any others"}</span>
        </span>
        {arrow}
      </a>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={row} data-testid="account-offer" data-state="none">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-zinc-900">Save your details</span>
          <span className="block truncate text-[12px] text-zinc-500">Post your next job without a new link. Optional</span>
        </span>
        {arrow}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title="Create an account" className="sm:max-w-md">
        <DialogHeader title="Create an account" subtitle="So next time you can post a job straight away, and see all your jobs in one place." />
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto p-5 pb-safe">
          <SignUpForm kind="customer" url={`/api/c/${token}/account`} prefill={prefill} onCreated={(me) => leaveFor(me.home)} />
          <p className="mt-3 text-center text-[12px] leading-relaxed text-zinc-500">You don&apos;t have to. This link keeps working either way.</p>
        </div>
      </Dialog>
    </>
  );
}

/**
 * Where a customer lands once their job is in: their pin on the map and a
 * plain account of what happens next. The same link brings them back here.
 */
export function CustomerTracker({
  token,
  initialJob,
  celebrate,
  account,
  prefill,
}: {
  token: string;
  initialJob: CustomerJob;
  celebrate: boolean;
  account: LinkAccountState;
  prefill: { name: string; phone: string; email: string };
}) {
  const { feed, error, refresh } = useFeed<CustomerFeed>(`/api/c/${token}`, { role: "customer", jobs: [initialJob], now: 0 });
  const clock = useNow();
  const isDesktop = useIsDesktop();
  const stage = useRef<StageHandle>(null);
  const [banner, setBanner] = useState(celebrate);
  const job = feed?.jobs[0];
  const acceptUrl = `/api/c/${token}/accept`;
  // On a phone the panel is tucked away at the foot of the map, so prices that are waiting get a strip of their own.
  const waiting = !isDesktop && job ? lowestPrice(job) : null;

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(false), 9000);
    return () => clearTimeout(timer);
  }, [banner]);

  // The link was revoked, or the job removed, while this page was open.
  const gone = error?.status === 404 || error?.status === 410 || (feed !== undefined && feed.jobs.length === 0);
  useEffect(() => {
    if (gone) window.location.reload();
  }, [gone]);

  return (
    <MapStage
      ref={stage}
      jobs={feed?.jobs as JobDTO[] | undefined}
      now={Math.max(clock, feed?.now ?? 0)}
      frameKey={`c:${token}`}
      tabs={TABS}
      listTitle="Your job"
      topBar={
        <>
          <Logo />
          {account === "signed_in" && <Inbox role="customer" base="/api/my" />}
          <span className="ml-auto truncate pr-1 text-[12.5px] text-zinc-500">{job ? `Reference ${job.ref}` : ""}</span>
        </>
      }
      banner={
        <AnimatePresence>
          {banner && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              className="flex items-center gap-3 rounded-2xl bg-emerald-600 py-2.5 pl-4 pr-2 text-white shadow-float"
              role="status"
              data-testid="sent-banner"
            >
              <PartyPopper className="size-5 shrink-0" />
              <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
                <span className="font-semibold">That&apos;s sent.</span> Your job is on the {BRAND.name} map. Keep this link to follow it.
              </span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setBanner(false)}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </motion.div>
          )}
          {!banner && job && waiting != null && (
            <motion.button
              key="prices"
              type="button"
              onClick={() => stage.current?.open(job.id)}
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              className="flex w-full items-center gap-3 rounded-2xl bg-zinc-900 py-2.5 pl-4 pr-3 text-left text-white shadow-float"
              data-testid="prices-banner"
            >
              <Tag className="size-[18px] shrink-0 text-brand-400" />
              <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
                <span className="font-semibold">{job.options.length === 1 ? "A price is in" : `${job.options.length} prices are in`}</span>
                {job.options.length === 1 ? `: ${formatPence(waiting)}.` : `, from ${formatPence(waiting)}.`} Tap to see {job.options.length === 1 ? "it" : "them"}.
              </span>
              <ChevronRight className="size-4 shrink-0 text-white/70" />
            </motion.button>
          )}
        </AnimatePresence>
      }
      panel={({ job: first, open }) => (
        <TrackerPanel
          job={first?.role === "customer" ? first : undefined}
          onOpen={open}
          acceptUrl={acceptUrl}
          refresh={refresh}
          extra={<AccountOffer token={token} state={account} prefill={prefill} />}
        />
      )}
      detail={(opened) =>
        opened.role === "customer"
          ? { body: <CustomerJobSection job={opened} acceptUrl={acceptUrl} refresh={refresh} />, footer: opened.options.length > 0 ? <PricesFooter job={opened} /> : undefined }
          : { body: null }
      }
    />
  );
}
