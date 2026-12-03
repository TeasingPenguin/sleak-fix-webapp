"use client";

import { ChevronRight, MessageCircle, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { CategoryChip, StatusChip } from "@/components/job/job-meta";
import { JobPhoto } from "@/components/job/job-photo";
import { BRAND } from "@/lib/brand";
import { formatBudget, phoneDigits } from "@/lib/format";
import type { CustomerJob } from "@/lib/types";
import { hasPrices, PriceOptions } from "./price-options";
import { Timeline } from "./timeline";

/** Ways for a customer to reach the business, shown only when a number has been configured. */
export function ContactButtons({ className }: { className?: string }) {
  if (!BRAND.phone) return null;
  return (
    <div className={className}>
      <p className="text-[13px] leading-relaxed text-zinc-500">Need to change something or add a detail? Get in touch.</p>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <a href={`tel:${BRAND.phone.replace(/\s/g, "")}`} className="flex h-11 items-center justify-center gap-2 rounded-2xl bg-white text-sm font-medium text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50">
          <Phone className="size-4" />
          Call us
        </a>
        <a
          href={`https://wa.me/${phoneDigits(BRAND.phone)}`}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-sm font-medium text-white shadow-sm hover:bg-emerald-500"
        >
          <MessageCircle className="size-4" />
          WhatsApp
        </a>
      </div>
    </div>
  );
}

/**
 * The customer's side panel: their job at a glance, the prices on it and how
 * far along it is. `extra` sits under the job, above the prices. `acceptUrl`
 * is where accepting a price is sent, and `refresh` reloads the job afterwards.
 */
export function TrackerPanel({ job, onOpen, extra, acceptUrl, refresh, preview = false }: { job: CustomerJob | undefined; onOpen: (id: string) => void; extra?: ReactNode; acceptUrl: string; refresh: () => unknown; /** Set when it is the admin looking as this customer. */ preview?: boolean }) {
  if (!job) {
    return (
      <div className="space-y-3 p-5" aria-hidden="true">
        <div className="skeleton h-24 rounded-2xl" />
        <div className="skeleton h-5 w-2/3 rounded-md" />
        <div className="skeleton h-5 w-1/2 rounded-md" />
      </div>
    );
  }
  return (
    <div className="scroll-slim flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain" data-testid="tracker">
      <div className="px-5 pt-5">
        <p className="text-[12px] font-medium uppercase tracking-wider text-zinc-400">Your job</p>
        <button type="button" onClick={() => onOpen(job.id)} className="group mt-2 flex w-full items-center gap-3 rounded-2xl bg-white p-2.5 text-left shadow-sm ring-1 ring-inset ring-zinc-200 transition-colors hover:ring-zinc-300" data-testid="tracker-open">
          <JobPhoto job={job} className="size-16 shrink-0 rounded-xl" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <CategoryChip job={job} short className="h-5 px-1.5 text-[11px]" />
              <StatusChip status={job.status} />
            </span>
            <span className="mt-1 block truncate text-[14.5px] font-semibold tracking-tight text-zinc-900">{job.title}</span>
            <span className="block truncate text-[12.5px] text-zinc-500">
              {job.areaLabel} · {formatBudget(job.budgetMin, job.budgetMax)}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
        </button>
        {extra && <div className="mt-2.5">{extra}</div>}
      </div>
      {hasPrices(job) && (
        <div className="px-5 pt-5">
          <p className="mb-2.5 text-[12px] font-medium uppercase tracking-wider text-zinc-400">{job.agreed || job.bill ? "Your price" : job.options.length === 1 ? "Your price so far" : "Your prices so far"}</p>
          <PriceOptions job={job} acceptUrl={acceptUrl} refresh={refresh} preview={preview} />
        </div>
      )}
      <div className="px-5 py-5">
        <p className="mb-3.5 text-[12px] font-medium uppercase tracking-wider text-zinc-400">Progress</p>
        <Timeline job={job} />
      </div>
      <ContactButtons className="mt-auto border-t border-zinc-900/5 px-5 py-4" />
    </div>
  );
}
