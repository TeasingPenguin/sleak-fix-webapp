"use client";

import { Camera, Check, ExternalLink, IdCard, ImagePlus, Lock, Pencil, ScanFace, Search, ShieldAlert, ShieldCheck, Star, Trash2, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { FiguresForm } from "@/components/job/figures-form";
import { IdProgress } from "@/components/job/id-progress";
import { InsuranceForm } from "@/components/job/insurance-form";
import { BioBadge, coverWords, Face, hasTrust, IdBadge, InsuredTick, TrustRow } from "@/components/job/trust";
import { BRAND } from "@/lib/brand";
import { LINK_KIND_IDS, LINK_KINDS, LINK_SEARCH, OWN_FIGURES } from "@/lib/categories";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { prepareFace, prepareIdPicture, preparePicture, send } from "@/lib/client/upload";
import { PORTFOLIO_BOX } from "@/lib/terms";
import { cn } from "@/lib/cn";
import { formatDate, formatDay, formatIsoDay } from "@/lib/format";
import { ID_KEEP_DAYS, ID_PART_WORDS, ID_PARTS } from "@/lib/idcheck";
import type { Found, IdPart, LinkKind, ProofWhat, TradeLinkDTO, TradeProfileView } from "@/lib/types";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

const card = "rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200";

/** "★ 4.8 · 127 reviews", or "Incorporated Mon 14 Mar 2016 · 10 years". Null when a link has no figures yet. */
function figures(link: Pick<TradeLinkDTO, "kind" | "rating" | "reviewCount" | "foundedOn" | "years">): string | null {
  if (link.kind === "company") {
    if (!link.foundedOn) return null;
    const years = link.years === null ? "" : ` · ${link.years === 0 ? "under a year" : link.years === 1 ? "1 year" : `${link.years} years`}`;
    return `Incorporated ${formatDate(Date.parse(`${link.foundedOn}T12:00:00Z`))}${years}`;
  }
  const parts = [link.rating === null ? null : `${link.rating.toFixed(1)} stars`, link.reviewCount === null ? null : `${link.reviewCount} ${link.reviewCount === 1 ? "review" : "reviews"}`].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Why the admin said no to something, until it has been done again. */
function DoAgain({ view, what }: { view: TradeProfileView; what: ProofWhat }) {
  const check = view.checks.find((c) => c.what === what);
  if (check?.state !== "no") return null;
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-[12.5px] leading-relaxed text-red-800 ring-1 ring-inset ring-red-200" data-testid="do-again" role="status">
      <X className="mt-0.5 size-4 shrink-0" />
      <span>
        <span className="font-semibold">{view.viewer === "admin" ? "You said no. They were told:" : "Please do this again."}</span> {check.reason}
      </span>
    </p>
  );
}

/* ------------------------------------ photo ------------------------------------ */

function Photo({ view, base, tradesmanId, onChange }: { view: TradeProfileView; base: string; tradesmanId: string; onChange: (next: TradeProfileView) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const admin = view.viewer === "admin";

  const choose = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    try {
      onChange(await send<TradeProfileView>("PUT", `${base}/profile/photo`, await prepareFace(file)));
      toast.success(admin ? "Photo saved" : `Photo saved. ${BRAND.company} will have a look before customers see it`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      onChange(await api<TradeProfileView>(`${base}/profile/photo`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  // A picture can say who somebody is as easily as words can, so the admin looks at it before any customer does.
  const pass = async () => {
    setBusy(true);
    try {
      onChange(await api<TradeProfileView>(`/api/admin/tradesmen/${tradesmanId}/profile`, { body: { action: "photo", checked: true } }));
      toast.success("Customers can now see it");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={card} data-testid="profile-photo" data-checked={view.photoChecked}>
      <div className="flex items-center gap-4">
        <span className="relative">
          <Face url={view.photoUrl} className="size-[72px]" />
          {busy && (
            <span className="absolute inset-0 grid place-items-center rounded-full bg-white/70">
              <Spinner className="size-5 text-zinc-600" />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-zinc-900">{admin ? "Their photo" : "Your photo"}</p>
          <p className="text-[12.5px] leading-relaxed text-zinc-500">A clear photo of {admin ? "their" : "your"} face, with no logo, name or number in it. People choose someone they can see.</p>
          <div className="relative mt-2 flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/*" className="sr-only" data-testid="photo-input" aria-label="Choose a photo" onChange={(event) => void choose(event.target.files?.[0])} />
            <Button variant="secondary" size="sm" className="h-9" disabled={busy} onClick={() => input.current?.click()}>
              <Camera className="size-3.5" />
              {view.photoUrl ? "Change photo" : "Add a photo"}
            </Button>
            {view.photoUrl && (
              <Button variant="ghost" size="sm" className="h-9" disabled={busy} onClick={() => void remove()} data-testid="photo-remove">
                <Trash2 className="size-3.5" />
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
      <DoAgain view={view} what="photo" />
      {view.photoUrl && !view.checks.some((c) => c.what === "photo" && c.state === "no") && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className={cn("flex min-w-0 flex-1 items-start gap-1.5 text-[12.5px] leading-snug", view.photoChecked ? "text-emerald-700" : "text-amber-800")} data-testid="photo-status">
            {view.photoChecked ? <ShieldCheck className="mt-px size-3.5 shrink-0" /> : <ShieldAlert className="mt-px size-3.5 shrink-0" />}
            {view.photoChecked
              ? `Checked. Customers see it blurred, and clearly once they accept ${admin ? "their" : "your"} price.`
              : admin
                ? "They added this themselves. Customers won't see it until you've looked: it should be their face and nothing that says who they are."
                : `Waiting for ${BRAND.company} to have a look. Customers will see it after that.`}
          </p>
          {admin && !view.photoChecked && (
            <Button variant="primary" size="sm" className="h-9 shrink-0" disabled={busy} onClick={() => void pass()} data-testid="photo-check">
              <Check className="size-3.5" />
              It&apos;s fine
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- portfolio ---------------------------------- */

const PORTFOLIO_MAX = 12;
const PORTFOLIO_STATE = { waiting: "Waiting to be checked", yes: "Customers can see it", no: "Not shown" } as const;

/**
 * Photos of their work, which customers see beside their price. Nothing can be
 * chosen until they have ticked the box saying there is nothing personal in
 * the photos, and each one waits for the admin before any customer sees it.
 */
function Portfolio({ view, base, tradesmanId, onChange }: { view: TradeProfileView; base: string; tradesmanId: string; onChange: (next: TradeProfileView) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [saying, setSaying] = useState<{ id: string; reason: string } | null>(null);
  const admin = view.viewer === "admin";
  const room = PORTFOLIO_MAX - view.portfolio.length;

  const choose = async (files: FileList | null) => {
    if (!files || files.length === 0 || busy || !agreed) return;
    const chosen = [...files].slice(0, room);
    setBusy("upload");
    let added = 0;
    try {
      for (const file of chosen) {
        onChange(await send<TradeProfileView>("PUT", `${base}/profile/portfolio?agreed=${encodeURIComponent(PORTFOLIO_BOX.id)}`, await preparePicture(file)));
        added++;
      }
      toast.success(admin ? `${added === 1 ? "Photo" : `${added} photos`} added` : `${added === 1 ? "Photo" : `${added} photos`} added. ${BRAND.company} will check ${added === 1 ? "it" : "them"} before customers see ${added === 1 ? "it" : "them"}`);
      if (files.length > room) toast.error(`Only ${room} would fit. A portfolio holds ${PORTFOLIO_MAX}.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
      // Ticked again for each new lot, so the warning is read each time.
      setAgreed(false);
      if (input.current) input.current.value = "";
    }
  };

  const act = async (id: string, run: () => Promise<TradeProfileView>, done?: string) => {
    setBusy(id);
    try {
      onChange(await run());
      if (done) toast.success(done);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  const remove = (id: string) => act(id, () => api<TradeProfileView>(`${base}/profile/portfolio/${id}`, { method: "DELETE" }));
  const decide = (id: string, yes: boolean, reason = "") => act(id, () => api<TradeProfileView>(`/api/admin/tradesmen/${tradesmanId}/portfolio/${id}`, { body: { yes, reason } }), yes ? "Customers can now see it" : "They'll be told why");

  return (
    <div className={card} data-testid="profile-portfolio">
      <p className="text-[14px] font-semibold text-zinc-900">{admin ? "Their portfolio" : "Your portfolio"}</p>
      <p className="text-[12.5px] leading-relaxed text-zinc-500">Photos of work {admin ? "they've" : "you've"} done. Customers can look through them when choosing a price, without seeing {admin ? "their" : "your"} name. Up to {PORTFOLIO_MAX}.</p>

      {view.portfolio.length > 0 && (
        <ul className="mt-3 grid grid-cols-3 gap-2" data-testid="portfolio-items">
          {view.portfolio.map((item) => (
            <li key={item.id} className="min-w-0" data-testid="portfolio-item" data-state={item.state}>
              <a href={item.url} target="_blank" rel="noreferrer" className="relative block aspect-square overflow-hidden rounded-xl bg-zinc-100">
                {/* eslint-disable-next-line @next/next/no-img-element -- their own photo, behind their own sign-in */}
                <img src={item.url} alt="" className="size-full object-cover" loading="lazy" />
                {busy === item.id && (
                  <span className="absolute inset-0 grid place-items-center bg-white/70">
                    <Spinner className="size-5 text-zinc-600" />
                  </span>
                )}
              </a>
              <p className={cn("mt-1 text-[11.5px] leading-tight", item.state === "yes" ? "text-emerald-700" : item.state === "no" ? "text-red-700" : "text-amber-800")}>{PORTFOLIO_STATE[item.state]}</p>
              {item.state === "no" && item.reason && <p className="text-[11.5px] leading-tight text-zinc-500">{item.reason}</p>}
              <div className="mt-1 flex flex-wrap gap-1">
                {admin && item.state !== "yes" && (
                  <button type="button" disabled={busy !== null} onClick={() => void decide(item.id, true)} className="rounded-md bg-zinc-900 px-1.5 py-0.5 text-[11.5px] font-medium text-white disabled:opacity-50" data-testid="portfolio-yes">
                    Fine
                  </button>
                )}
                {admin && item.state !== "no" && (
                  <button type="button" disabled={busy !== null} onClick={() => setSaying({ id: item.id, reason: "" })} className="rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-red-700 ring-1 ring-inset ring-red-200 disabled:opacity-50" data-testid="portfolio-no">
                    No
                  </button>
                )}
                <button type="button" disabled={busy !== null} onClick={() => void remove(item.id)} className="rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200 disabled:opacity-50" aria-label="Remove this photo" data-testid="portfolio-remove">
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {saying && (
        <form
          className="mt-3 space-y-2 rounded-xl bg-red-50 p-3 ring-1 ring-inset ring-red-200"
          onSubmit={(event) => {
            event.preventDefault();
            void decide(saying.id, false, saying.reason).then(() => setSaying(null));
          }}
        >
          <label className="block text-[12.5px] font-medium text-red-900" htmlFor="portfolio-reason">
            Why not? They&apos;ll be shown this.
          </label>
          <input id="portfolio-reason" value={saying.reason} onChange={(event) => setSaying({ ...saying, reason: event.target.value })} maxLength={300} placeholder="There's a phone number on the van" className="h-9 w-full rounded-lg bg-white px-2.5 text-[13px] ring-1 ring-inset ring-red-200 focus:outline-none focus:ring-2 focus:ring-red-400" data-testid="portfolio-reason" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSaying(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" size="sm" disabled={saying.reason.trim().length < 3 || busy !== null} data-testid="portfolio-no-send">
              Say no
            </Button>
          </div>
        </form>
      )}

      {room > 0 ? (
        <div className="mt-3 space-y-2.5">
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-[12.5px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200" data-testid="portfolio-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p>
              <strong>No personal information.</strong> Customers will see these photos, so they must not show any phone numbers, names, emails, addresses, logos, number plates or faces, {admin ? "theirs" : "yours"} or a customer&apos;s. Every photo is checked by {BRAND.company} before customers see it, and any that break this are removed.
            </p>
          </div>
          <label className="relative flex cursor-pointer items-start gap-2.5 text-[13px] leading-relaxed text-zinc-800">
            <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} className="mt-1 size-4 shrink-0 accent-brand-600" data-testid="portfolio-agree" />
            <span>{PORTFOLIO_BOX.text}</span>
          </label>
          <div className="relative">
            <input ref={input} type="file" accept="image/*" multiple className="sr-only" data-testid="portfolio-input" aria-label="Choose photos for the portfolio" disabled={!agreed} onChange={(event) => void choose(event.target.files)} />
            <Button variant="secondary" size="sm" className="h-9" disabled={!agreed || busy !== null} loading={busy === "upload"} onClick={() => input.current?.click()} data-testid="portfolio-add">
              <ImagePlus className="size-3.5" />
              Add photos
            </Button>
            {!agreed && <span className="ml-2 text-[12px] text-zinc-500">Tick the box first.</span>}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[12.5px] text-zinc-500">That&apos;s {PORTFOLIO_MAX}, the most it holds. Remove one to add another.</p>
      )}
    </div>
  );
}

/* ---------------------------------- the ID tick ---------------------------------- */

/** One of the two pictures: an empty slot asking for it, or a note that it has been sent. It is never shown back. */
function IdSlot({ part, sentAt, busy, onChoose, onRemove }: { part: IdPart; sentAt: number | null; busy: boolean; onChoose: (file: File | undefined) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const words = ID_PART_WORDS[part];
  const sent = sentAt !== null;
  return (
    <div
      className={cn("relative flex flex-col rounded-xl p-3 ring-1 ring-inset transition-colors duration-300", sent ? "bg-emerald-50 ring-emerald-200" : "bg-zinc-50 ring-zinc-200")}
      data-testid={`id-part-${part}`}
      data-sent={sent}
    >
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-900">
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg", sent ? "bg-emerald-600 text-white" : "bg-white text-zinc-500 ring-1 ring-inset ring-zinc-200")}>
          {busy ? <Spinner className="size-3.5" /> : sent ? <Check className="size-4" /> : part === "document" ? <IdCard className="size-4" /> : <ScanFace className="size-4" />}
        </span>
        {words.title}
      </p>
      <p className="mt-1.5 flex-1 text-[12.5px] leading-relaxed text-zinc-600">{sent ? `Sent ${formatDay(sentAt)}. Nobody but ${BRAND.company} can open it.` : words.ask}</p>
      {/* The front camera for the selfie, where the phone has one. The ID can come from the camera or from a saved photo. */}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture={part === "face" ? "user" : undefined}
        className="sr-only"
        data-testid={`id-input-${part}`}
        aria-label={sent ? `Send a different ${words.short.toLowerCase()}` : `Add ${words.short.toLowerCase()}`}
        onChange={(event) => {
          onChoose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant={sent ? "secondary" : "primary"} size="sm" className="h-9" disabled={busy} onClick={() => input.current?.click()}>
          <Camera className="size-3.5" />
          {sent ? "Send a different one" : part === "face" ? "Take a selfie" : "Add a photo"}
        </Button>
        {sent && (
          <Button variant="ghost" size="sm" className="h-9" disabled={busy} onClick={onRemove} data-testid={`id-remove-${part}`}>
            <Trash2 className="size-3.5" />
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The blue tick, and how to get it. A tradesman sends a photo of their ID and
 * a selfie; the admin looks at the two and gives the tick, or sends them back.
 * The admin can also give it straight away for somebody whose ID they have
 * seen with their own eyes.
 */
function IdCheck({ view, base, tradesmanId, onChange, onReviewId }: { view: TradeProfileView; base: string; tradesmanId: string; onChange: (next: TradeProfileView) => void; onReviewId?: () => void }) {
  const [busy, setBusy] = useState<null | IdPart | "tick">(null);
  const admin = view.viewer === "admin";
  const check = view.idCheck;
  const sent = Number(check.document !== null) + Number(check.face !== null);

  const tick = async (verified: boolean) => {
    setBusy("tick");
    try {
      onChange(await api<TradeProfileView>(`/api/admin/tradesmen/${tradesmanId}/profile`, { body: { action: "id", verified } }));
      toast.success(verified ? "Marked as ID verified" : "Tick removed");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const choose = async (part: IdPart, file: File | undefined) => {
    if (!file || busy) return;
    setBusy(part);
    try {
      const next = await send<TradeProfileView>("PUT", `${base}/profile/id/${part}`, await prepareIdPicture(file));
      onChange(next);
      toast.success(next.idCheck.state === "ready" ? `Both sent. ${BRAND.company} will take a look` : "Sent. One more to go");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (part: IdPart) => {
    setBusy(part);
    try {
      onChange(await api<TradeProfileView>(`${base}/profile/id/${part}`, { method: "DELETE" }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={card} data-testid="profile-id" data-state={view.idVerified ? "verified" : check.state}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <IdBadge verified={view.idVerified} className="text-[14px]" />
        </div>
        {!view.idVerified && !admin && <IdProgress count={sent} />}
        {admin && (
          <Button variant={view.idVerified ? "ghost" : "secondary"} size="sm" className="h-9 shrink-0" loading={busy === "tick"} onClick={() => void tick(!view.idVerified)} data-testid="id-toggle">
            {view.idVerified ? "Remove the tick" : "I've seen their ID"}
          </Button>
        )}
      </div>

      {view.idVerified ? (
        <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
          {admin ? "Customers see the blue tick on their prices. Nothing they sent to be checked has been kept." : "Customers see this blue tick next to your prices. The pictures you sent have been deleted."}
        </p>
      ) : admin ? (
        <>
          <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
            {check.state === "ready"
              ? "They have sent a photo of their ID and a selfie. Have a look, then give the tick or send them back."
              : check.state === "part"
                ? "They have sent one of the two pictures so far. You can also tick this yourself once you've seen their passport or driving licence."
                : check.state === "sent_back"
                  ? "You sent what they gave you back. They can send both again from their Profile."
                  : "They can send a photo of their ID and a selfie from their Profile for you to check. Or tick this yourself once you've seen their passport or driving licence."}
          </p>
          {(check.state === "ready" || check.state === "part") && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button variant="primary" size="sm" className="h-9" onClick={onReviewId} data-testid="id-review-open">
                <ScanFace className="size-3.5" />
                {check.state === "ready" ? "Check their ID" : "See what they've sent"}
              </Button>
              <IdProgress count={sent} />
            </div>
          )}
        </>
      ) : (
        <>
          <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
            Send a photo of your passport or driving licence and a selfie, and {BRAND.company} will add the blue tick. Customers see it next to your prices.
          </p>
          {check.state === "sent_back" && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-[12.5px] leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200" data-testid="id-sent-back" role="status">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <span>
                <span className="font-semibold">Please send both again.</span> {check.reason}
              </span>
            </p>
          )}
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {ID_PARTS.map((part) => (
              <IdSlot key={part} part={part} sentAt={check[part]} busy={busy === part} onChoose={(file) => void choose(part, file)} onRemove={() => void remove(part)} />
            ))}
          </div>
          <p className={cn("mt-3 flex items-start gap-1.5 text-[12.5px] leading-snug", check.state === "ready" ? "text-emerald-700" : "text-zinc-500")} data-testid="id-note">
            {check.state === "ready" ? <ShieldCheck className="mt-px size-3.5 shrink-0" /> : <Lock className="mt-px size-3.5 shrink-0" />}
            {check.state === "ready"
              ? `Both sent. Waiting for ${BRAND.company} to check them, usually within a working day. They are deleted as soon as that's done.`
              : `Only staff at ${BRAND.company} see these. Both are deleted as soon as they've been checked${check.keptUntil ? `, and by ${formatDay(check.keptUntil)} whatever happens` : `, and within ${ID_KEEP_DAYS} days whatever happens`}.`}
          </p>
        </>
      )}
    </div>
  );
}

/* ----------------------------------- the finders ----------------------------------- */

/**
 * The purple tick: a biometric ID check on Stripe's own pages, where they photograph their ID and take a live selfie.
 * Only the tradesman can start it. The admin sees where it has got to, and can only take the tick away.
 */
function BioCheck({ view, base, tradesmanId, onChange }: { view: TradeProfileView; base: string; tradesmanId: string; onChange: (next: TradeProfileView) => void }) {
  const [busy, setBusy] = useState(false);
  const admin = view.viewer === "admin";
  const bio = view.bio;
  const verified = bio.state === "verified";

  const start = async () => {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`${base}/profile/biometric`, { body: { action: "start" } });
      window.location.assign(url);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  };
  const clear = async () => {
    setBusy(true);
    try {
      onChange(await api<TradeProfileView>(`/api/admin/tradesmen/${tradesmanId}/profile`, { body: { action: "bio-clear" } }));
      toast.success("Purple tick taken away");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const words = verified
    ? admin
      ? `Stripe matched their ID to a live selfie on ${formatDate(bio.verifiedAt ?? 0)}. Customers see the purple tick on their prices.`
      : "Stripe matched your ID to a live selfie. Customers see this purple tick next to your prices."
    : bio.state === "processing"
      ? "Stripe is checking the photos. This usually takes a minute or two, and this page will update by itself."
      : bio.state === "started"
        ? admin
          ? "They've started a check on Stripe's page and haven't finished it yet."
          : "You started a check and haven't finished it. Start again to get a fresh page."
        : bio.state === "failed"
          ? (bio.reason ?? "The last check didn't pass.")
          : admin
            ? "They can verify themselves from their Profile: a photo of their passport, driving licence or ID card, and a live selfie, on Stripe's own page."
            : "Take a photo of your passport, driving licence or ID card and a live selfie, on Stripe's secure page. It takes about two minutes. Customers then see a purple tick next to your prices.";

  return (
    <div className={card} data-testid="profile-bio" data-state={bio.state}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <BioBadge verified={verified} className="text-[14px]" />
        </div>
        {bio.state === "processing" && <Spinner className="size-4 text-[#7c3aed]" />}
        {admin && verified && (
          <Button variant="ghost" size="sm" className="h-9 shrink-0" loading={busy} onClick={() => void clear()} data-testid="bio-clear">
            Remove the tick
          </Button>
        )}
      </div>
      <p className={cn("mt-1 text-[12.5px] leading-relaxed", bio.state === "failed" ? "text-red-700" : "text-zinc-500")}>{words}</p>
      {!admin && !verified && bio.state !== "processing" && (
        <div className="mt-3">
          {bio.available ? (
            <Button variant="primary" className="!bg-[#7c3aed] hover:!bg-[#6d28d9] !text-white" loading={busy} onClick={() => void start()} data-testid="bio-start">
              <ShieldCheck className="size-4" />
              {bio.state === "none" ? "Verify with Stripe" : "Try again"}
            </Button>
          ) : (
            <p className="text-[12.5px] text-zinc-500">Biometric checks aren&apos;t switched on yet.</p>
          )}
          <p className="mt-2 text-[11.5px] leading-relaxed text-zinc-400">Stripe keeps the photos, not {BRAND.company}. We&apos;re only told whether it passed.</p>
        </div>
      )}
    </div>
  );
}

function Finder({ kind, view, base, tradesmanId, onChange }: { kind: LinkKind; view: TradeProfileView; base: string; tradesmanId: string; onChange: (next: TradeProfileView) => void }) {
  const link = view.links.find((l) => l.kind === kind);
  const searchable = view.canSearch[kind];
  const admin = view.viewer === "admin";
  const [changing, setChanging] = useState(false);
  const [typing, setTyping] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState<null | "find" | "pick" | "check" | "remove">(null);
  const [error, setError] = useState<string | null>(null);

  const done = (next: TradeProfileView) => {
    onChange(next);
    setChanging(false);
    setResults(null);
    setQuery("");
    setError(null);
  };

  const find = async (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 2 || busy) return;
    setBusy("find");
    setError(null);
    try {
      const answer = await api<{ results: Found[] }>(`${base}/profile/find?kind=${kind}&q=${encodeURIComponent(q)}`);
      setResults(answer.results);
    } catch (failure) {
      setResults(null);
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const pick = async (found: Found) => {
    setBusy("pick");
    setError(null);
    try {
      // Only which one it is goes back. Its name and figures are read from the service again by the server.
      // Something typed rather than found goes back as it was typed: its link, or failing that the name.
      done(await api<TradeProfileView>(`${base}/profile/links/${kind}`, { method: "PUT", body: { pick: found.typed ? found.url || found.name : found.id } }));
      toast.success(admin ? "Saved" : found.typed && !found.url ? `Saved. ${BRAND.company} will find it for you` : `Saved. ${BRAND.company} will check it's yours`);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const act = async (what: "check" | "remove") => {
    setBusy(what);
    try {
      if (what === "remove") done(await api<TradeProfileView>(`${base}/profile/links/${kind}`, { method: "DELETE" }));
      else done(await api<TradeProfileView>(`/api/admin/tradesmen/${tradesmanId}/profile`, { body: { action: "check", kind, checked: true } }));
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const stats = link ? figures(link) : null;
  // Never over figures a service gave.
  const ownFigures = OWN_FIGURES.includes(kind) && link?.source === "typed";
  // Being checked isn't enough to be shown: there has to be something to show, and a company has to be trading (`trustOf`).
  const closed = link?.kind === "company" && Boolean(link.status) && link.status !== "active";
  const refused = view.checks.some((c) => c.what === kind && c.state === "no");
  const shown = Boolean(link?.checked && stats && !closed);
  return (
    <div className={card} data-testid={`finder-${kind}`} data-linked={Boolean(link)} data-checked={link?.checked ?? false}>
      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">{LINK_KINDS[kind].label}</p>

      {link && !changing ? (
        <>
          <div className="mt-1.5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[14.5px] font-semibold text-zinc-900" data-testid="link-name">
                {link.name}
              </p>
              <p className="truncate text-[12.5px] text-zinc-500">{link.toFind ? (admin ? "Only a name so far. Find it, then press Change and paste its link." : `${BRAND.company} will find this for you.`) : link.detail}</p>
              {stats ? (
                <p className="mt-1 flex items-center gap-1 text-[13px] font-medium text-zinc-800" data-testid="link-figures">
                  {kind !== "company" && <Star className="size-3.5 fill-amber-400 text-amber-400" />}
                  {stats}
                  {kind === "company" && link.status && link.status !== "active" && <span className="font-normal text-red-600"> · {link.status}</span>}
                </p>
              ) : link.toFind && !admin && !ownFigures ? null : (
                <p className="mt-1 text-[12.5px] text-zinc-500" data-testid="link-figures">
                  {admin ? (link.toFind ? "No figures yet. Find it, have a look, and add them." : "No figures yet. Open it, have a look, and add them.") : kind === "company" ? `${BRAND.company} will add how long it's been going.` : ownFigures ? "Add your stars and reviews below." : `${BRAND.company} will add your reviews.`}
                </p>
              )}
            </div>
            {link.url && (
              <a href={link.url} target="_blank" rel="noreferrer noopener" className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" aria-label={`Open it on ${LINK_KINDS[kind].label}`}>
                <ExternalLink className="size-4" />
              </a>
            )}
            {link.toFind && admin && (
              // Only a name to go on: this opens the search for it, with the name already typed.
              <a
                href={LINK_SEARCH[kind](link.name)}
                target="_blank"
                rel="noreferrer noopener"
                data-testid="link-search"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 text-[12.5px] font-medium text-white hover:bg-zinc-800"
              >
                <Search className="size-3.5" />
                Look it up
              </a>
            )}
          </div>

          <DoAgain view={view} what={kind} />
          <p className={cn("mt-2.5 flex items-center gap-1.5 text-[12.5px]", refused && "hidden", shown ? "text-emerald-700" : "text-amber-800")} data-testid="link-status">
            {shown ? <ShieldCheck className="size-3.5 shrink-0" /> : <ShieldAlert className="size-3.5 shrink-0" />}
            {link.checked
              ? shown
                ? "Checked. Customers can see it."
                : closed
                  ? "Checked, but customers can't see it because the company isn't active."
                  : admin
                    ? "Customers can't see this yet: add the figures."
                    : `Checked. Customers will see it once ${BRAND.company} has added the figures.`
              : link.toFind && !stats
                ? admin
                  ? "They typed the name themselves. Customers see nothing of it until you've found it and added its figures."
                  : `Waiting for ${BRAND.company} to find it and add ${kind === "company" ? "how long it's been going" : "your reviews"}. Customers see nothing of it until then.`
                : admin
                  ? "They added this themselves. Customers won't see it until you've checked it's really theirs."
                  : `Waiting for ${BRAND.company} to check it's yours. Customers will see it after that.`}
          </p>

          {typing && (admin || ownFigures) ? (
            <FiguresForm kind={kind} link={link} base={base} adminFor={admin ? tradesmanId : null} onSaved={onChange} onClose={() => setTyping(false)} />
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {admin && !link.checked && stats && (
                <Button variant="primary" size="sm" className="h-9" loading={busy === "check"} onClick={() => void act("check")} data-testid="link-check">
                  <Check className="size-3.5" />
                  It&apos;s theirs
                </Button>
              )}
              {(admin || ownFigures) && (
                <Button variant="secondary" size="sm" className="h-9" onClick={() => setTyping(true)} data-testid="link-figures-edit">
                  <Pencil className="size-3.5" />
                  {stats ? "Change the figures" : "Add the figures"}
                </Button>
              )}
              <Button variant="secondary" size="sm" className="h-9" onClick={() => setChanging(true)} data-testid="link-change">
                <Search className="size-3.5" />
                Change
              </Button>
              <Button variant="ghost" size="sm" className="h-9" loading={busy === "remove"} onClick={() => void act("remove")} data-testid="link-remove">
                <Trash2 className="size-3.5" />
                Remove
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <form onSubmit={find} noValidate className="mt-2 flex gap-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchable ? LINK_KINDS[kind].ask : LINK_KINDS[kind].typedAsk}
              aria-label={`${searchable ? "Search" : "Add"} ${LINK_KINDS[kind].label}`}
              autoCapitalize="none"
              spellCheck={false}
              className="h-11 min-w-0 flex-1 rounded-xl bg-white px-3.5 text-sm text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
              style={{ fontSize: 16 }}
              data-testid="finder-input"
            />
            <Button type="submit" variant="primary" size="icon" className="size-11 shrink-0" loading={busy === "find"} aria-label="Find" data-testid="finder-find">
              <Search className="size-[18px]" />
            </Button>
            {changing && (
              <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Cancel" onClick={() => setChanging(false)}>
                <X className="size-[18px]" />
              </Button>
            )}
          </form>
          {!searchable && !results && (
            <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-500">
              {kind === "company"
                ? `Type ${admin ? "the" : "your"} company's name, or its number if you know it, then press the magnifying glass.`
                : `Type the name of ${admin ? "the" : "your"} ${kind === "google" ? "business as it's shown on Google" : "Facebook page"}, then press the magnifying glass. If you have its link, paste that instead.`}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-[12.5px] text-red-600" data-testid="finder-error">
              {error}
            </p>
          )}
          <AnimatePresence initial={false}>
            {results && (
              <motion.ul initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="mt-2.5 space-y-1.5" data-testid="finder-results">
                {results.length === 0 && (
                  <li className="rounded-xl bg-zinc-50 px-3.5 py-3 text-[13px] leading-relaxed text-zinc-600">
                    {searchable
                      ? kind === "google"
                        ? "Nothing came up for that. Try the name as it's written on Google, or paste the listing's share link (on Google, press Share, then Copy link)."
                        : "Nothing came up for that. Try the name as it's written there, with the town."
                      : kind === "company"
                        ? "Type the company's name, or its number: eight characters, like 09876543."
                        : `That isn't a ${LINK_KINDS[kind].label} link. Paste the link from ${kind === "google" ? "the listing" : "the page"} itself, or just type the name.`}
                  </li>
                )}
                {results.map((found) => {
                  const line = figures({ kind, rating: found.rating, reviewCount: found.reviewCount, foundedOn: found.foundedOn, years: null });
                  return (
                    <li key={found.id || found.url}>
                      <button
                        type="button"
                        disabled={busy === "pick"}
                        onClick={() => void pick(found)}
                        className="group flex w-full items-center gap-3 rounded-xl bg-white p-3 text-left ring-1 ring-inset ring-zinc-200 transition-shadow hover:shadow-float hover:ring-zinc-300 disabled:opacity-60"
                        data-testid="finder-result"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold text-zinc-900">{found.name}</span>
                          <span className="block truncate text-[12.5px] text-zinc-500">{found.typed && !found.url ? (admin ? "Saved as a name, for you to find." : `${BRAND.company} will find it and add it for you.`) : found.detail}</span>
                          {line && <span className="mt-0.5 block text-[12.5px] font-medium text-zinc-700">{line}</span>}
                          {found.status && found.status !== "active" && <span className="mt-0.5 block text-[12.5px] font-medium capitalize text-red-600">{found.status}</span>}
                        </span>
                        <span className="shrink-0 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-[12.5px] font-medium text-white group-hover:bg-zinc-800">{found.typed ? "Use this" : "That's me"}</span>
                      </button>
                    </li>
                  );
                })}
              </motion.ul>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}

/* ------------------------------ public liability insurance ------------------------------ */

/**
 * Their public liability insurance: who with, how much for, the day it runs
 * out and a photo of the certificate. A customer sees a red tick beside
 * their price once the admin has checked it, and only until it runs out.
 */
function Insurance({ view, base, onChange }: { view: TradeProfileView; base: string; onChange: (next: TradeProfileView) => void }) {
  const cover = view.insurance;
  const check = view.checks.find((c) => c.what === "insurance");
  const state = check?.state ?? "none";
  const admin = view.viewer === "admin";
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const yours = admin ? "their" : "your";

  const remove = async () => {
    setRemoving(true);
    try {
      onChange(await api<TradeProfileView>(`${base}/profile/insurance`, { method: "DELETE" }));
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className={card} data-testid="profile-insurance" data-state={state}>
      <div className="flex items-start gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", state === "yes" ? "bg-red-50" : "bg-zinc-100")}>{state === "yes" ? <InsuredTick className="size-5" /> : <ShieldCheck className="size-5 text-zinc-400" />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-semibold text-zinc-900">Public liability insurance</p>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-500">
            {state === "none"
              ? `Customers see a red tick beside ${yours} price once ${admin ? "you have" : `${BRAND.company} has`} checked ${yours} cover.`
              : [cover.insurer, cover.coverPounds ? coverWords(cover.coverPounds) : null, cover.expiresOn ? `${cover.expired ? "ran out" : "until"} ${formatIsoDay(cover.expiresOn)}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Button variant="secondary" size="sm" className="h-9 shrink-0" onClick={() => setEditing((now) => !now)} data-testid="insurance-edit">
          <Pencil className="size-3.5" />
          {state === "none" ? "Add" : "Change"}
        </Button>
      </div>
      {state === "yes" && (
        <p className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-snug text-emerald-700" data-testid="insurance-note">
          <Check className="mt-0.5 size-3.5 shrink-0" />
          Checked. Customers see the tick{cover.expiresOn ? ` until ${formatIsoDay(cover.expiresOn)}` : ""}.
        </p>
      )}
      {state === "waiting" && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-[12.5px] leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200" data-testid="insurance-note" role="status">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>{check?.reason || (admin ? "Yours to check. Hold it against the certificate, then use the tick or the cross." : `Waiting for ${BRAND.company} to check it. Customers see the tick once they have.`)}</span>
        </p>
      )}
      <DoAgain view={view} what="insurance" />
      {editing && <InsuranceForm base={base} insurance={cover} viewer={view.viewer} onSaved={onChange} onClose={() => setEditing(false)} />}
      {editing && state !== "none" && (
        <button type="button" onClick={() => void remove()} disabled={removing} className="mt-2.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-red-600 underline-offset-2 hover:underline disabled:opacity-60" data-testid="insurance-remove">
          <Trash2 className="size-3" />
          Take {yours} insurance off {admin ? "their" : "your"} profile
        </button>
      )}
    </div>
  );
}

/* ------------------------------------ the panel ------------------------------------ */

/**
 * A tradesman's profile: what a customer weighs one price against another by.
 * A photo, the ID tick, and their Google listing, Facebook page and company,
 * each found with its own search box. The tradesman fills it in from their
 * account; the admin can do the same for them, and alone can confirm a link
 * is really theirs, type figures in, and give the tick.
 */
export function ProfilePanel({
  base,
  tradesmanId,
  onChanged,
  onReviewId,
}: {
  /** The tradesman's API prefix, `/api/t/<key>`. */
  base: string;
  tradesmanId: string;
  onChanged?: () => unknown;
  /** For the admin: opens the two pictures this tradesman has sent to have their ID checked. */
  onReviewId?: () => void;
}) {
  const query = useSWR<TradeProfileView, ApiFailure>(`${base}/profile`, (url: string) => api(url), {
    revalidateOnFocus: false,
    // While Stripe is looking at a biometric check, ask again every few seconds so the tick appears by itself.
    refreshInterval: (data) => (data?.bio.state === "processing" ? 5000 : 0),
  });
  const view = query.data;
  const change = (next: TradeProfileView) => {
    void query.mutate(next, { revalidate: false });
    void onChanged?.();
  };

  if (!view) {
    return query.error ? (
      <p className="rounded-2xl bg-red-50 p-4 text-[13.5px] text-red-700 ring-1 ring-inset ring-red-200">{errorMessage(query.error)}</p>
    ) : (
      <div className="space-y-3" aria-hidden="true">
        <div className="skeleton h-28 rounded-2xl" />
        <div className="skeleton h-24 rounded-2xl" />
        <div className="skeleton h-24 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="profile-panel" data-viewer={view.viewer}>
      <div className="rounded-2xl bg-zinc-900 p-4 text-white" data-testid="profile-shown">
        <p className="text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400">What a customer sees next to {view.viewer === "admin" ? "their" : "your"} price</p>
        <div className="mt-2.5 rounded-xl bg-white p-3">
          <TrustRow trust={view.shown} />
        </div>
        <p className="mt-2.5 text-[12.5px] leading-relaxed text-zinc-300">
          {hasTrust(view.shown)
            ? `While they are choosing, ${view.viewer === "admin" ? "their" : "your"} photo is blurred and only the first letter of ${view.viewer === "admin" ? "their" : "your"} name shows. They see both clearly once they accept ${view.viewer === "admin" ? "the" : "your"} price.`
            : `Nothing yet. Add ${view.viewer === "admin" ? "their" : "your"} photo and reviews below and they show here.`}
        </p>
      </div>
      <Photo view={view} base={base} tradesmanId={tradesmanId} onChange={change} />
      <Portfolio view={view} base={base} tradesmanId={tradesmanId} onChange={change} />
      <BioCheck view={view} base={base} tradesmanId={tradesmanId} onChange={change} />
      <IdCheck view={view} base={base} tradesmanId={tradesmanId} onChange={change} onReviewId={onReviewId} />
      <Insurance view={view} base={base} onChange={change} />
      {LINK_KIND_IDS.map((kind) => (
        <Finder key={kind} kind={kind} view={view} base={base} tradesmanId={tradesmanId} onChange={change} />
      ))}
    </div>
  );
}
