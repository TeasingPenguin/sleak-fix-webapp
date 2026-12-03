"use client";

import { Building2, CreditCard, HardDrive, Mail, MessageSquareText, Search } from "lucide-react";
import type { ReactNode } from "react";
import useSWR from "swr";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import type { ConnectionsDTO, StorageDTO } from "@/lib/types";
import { Badge } from "../ui/badge";
import { Dialog, DialogHeader } from "../ui/dialog";

function Row({ icon, title, on, children, testId }: { icon: ReactNode; title: string; on: boolean; children: ReactNode; testId: string }) {
  return (
    <li className="flex items-start gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-inset ring-zinc-200" data-testid={testId} data-on={on}>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", on ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-500")}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-semibold text-zinc-900">
          {title}
          <Badge tone={on ? "green" : "neutral"}>{on ? "Connected" : "Not connected"}</Badge>
        </p>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-600">{children}</p>
      </div>
    </li>
  );
}

/**
 * Which outside services the app can use, and what happens without each one.
 * Nothing here is needed for the app to work: every one has a by-hand way.
 */
export function ConnectionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const query = useSWR<{ connections: ConnectionsDTO; storage: StorageDTO }, ApiFailure>(open ? "/api/admin/settings" : null, (url: string) => api(url), { revalidateOnFocus: false });
  const c = query.data?.connections;
  const storage = query.data?.storage;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} title="Connections" className="sm:max-w-lg">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="connections-dialog">
        <DialogHeader title="Connections" subtitle="What sends the codes, looks things up and takes payments" />
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-50/60 p-4 pb-safe sm:p-5">
          {!c ? (
            query.error ? (
              <p className="rounded-2xl bg-red-50 p-4 text-[13.5px] text-red-700 ring-1 ring-inset ring-red-200">{errorMessage(query.error)}</p>
            ) : (
              <div className="space-y-3" aria-hidden="true">
                <div className="skeleton h-20 rounded-2xl" />
                <div className="skeleton h-20 rounded-2xl" />
                <div className="skeleton h-20 rounded-2xl" />
              </div>
            )
          ) : (
            <>
              <ul className="space-y-2.5">
                <Row icon={<MessageSquareText className="size-[18px]" />} title="Text messages" on={c.sms !== null} testId="connection-sms">
                  {c.sms
                    ? c.knownOnly.sms
                      ? `Codes are texted through ${c.sms}, to people who are already in your contacts there. Anybody else's shows under Accounts for you to text or WhatsApp yourself.`
                      : `Codes are texted through ${c.sms}.`
                    : "Each code shows under Accounts for you to text or WhatsApp yourself."}
                </Row>
                <Row icon={<Mail className="size-[18px]" />} title="Email" on={c.email !== null} testId="connection-email">
                  {c.email
                    ? c.knownOnly.email
                      ? `Codes are emailed through ${c.email}, to people whose email is already in your contacts there. Anybody else's shows under Accounts for you to email yourself.`
                      : `Codes are emailed through ${c.email}.`
                    : "Each code shows under Accounts for you to email yourself."}
                </Row>
                <Row icon={<Search className="size-[18px]" />} title="Google reviews" on={c.google} testId="connection-google">
                  {c.google ? "A tradesman searches for their listing and picks it. Its stars, and where it is, are read from Google and kept up to date." : "A tradesman types the name of their business. You find the listing and add the stars."}
                </Row>
                <Row icon={<Search className="size-[18px]" />} title="Facebook reviews" on={c.facebook} testId="connection-facebook">
                  {c.facebook ? "A tradesman searches for their page and picks it. Its reviews are read from Facebook." : "A tradesman types the name of their page. You find it and add the reviews."}
                </Row>
                <Row icon={<CreditCard className="size-[18px]" />} title="Card payments" on={c.card} testId="connection-card">
                  {c.card
                    ? "When a job is finished the customer's page has a button to pay by card. They pay on Stripe's own page, and the job shows as paid here by itself."
                    : "A finished job's page asks the customer to get in touch to pay. You record what they paid by hand."}
                </Row>
                <Row icon={<HardDrive className="size-[18px]" />} title="Video storage and backup" on={storage?.on === true} testId="connection-storage">
                  {!storage?.on
                    ? "Videos are kept on this server and aren't backed up."
                    : storage.stuck > 0
                      ? `${storage.stuck === 1 ? "1 file has" : `${storage.stuck} files have`} been waiting over an hour to be backed up. Something needs looking at.`
                      : storage.waiting > 0
                        ? `Videos are kept in Cloudflare R2, with a backup. ${storage.waiting === 1 ? "1 file is" : `${storage.waiting} files are`} waiting to be backed up.`
                        : "Videos are kept in Cloudflare R2, with a backup. Every video and every before and after photo is backed up."}
                </Row>
                <Row icon={<Building2 className="size-[18px]" />} title="Companies House" on={c.company} testId="connection-company">
                  {c.company ? "A tradesman searches for their company and picks it. The day it was incorporated is read from Companies House." : "A tradesman types their company's name. You look it up and add the date."}
                </Row>
              </ul>
              <p className="mt-4 px-1 text-[12.5px] leading-relaxed text-zinc-500">
                Each one is switched on by adding its key to the app&apos;s settings on the server. The README lists them. Whatever is found or typed, a customer only sees a tradesman&apos;s reviews and company once you&apos;ve checked they are really theirs.
              </p>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
