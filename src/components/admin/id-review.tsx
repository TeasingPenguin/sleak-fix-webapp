"use client";

import { Check, IdCard, ImageOff, Maximize2, Phone, ScanFace, Trash2, Undo2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { IdProgress } from "@/components/job/id-progress";
import { Face, IdBadge } from "@/components/job/trust";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDate, formatDay } from "@/lib/format";
import { ID_PART_WORDS, SEND_BACK, SEND_BACK_IDS, type SendBackId } from "@/lib/idcheck";
import type { IdCheckDTO, IdPart, TradesmanDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TradeChecks } from "./trade-checks";

/** One of the two pictures, in a frame. Press it to see it as big as the screen allows. */
function Picture({ part, url, onZoom }: { part: IdPart; url: string | null; onZoom: () => void }) {
  const [failed, setFailed] = useState(false);
  const words = ID_PART_WORDS[part];
  return (
    <figure className="flex min-w-0 flex-col" data-testid={`review-${part}`} data-there={Boolean(url) && !failed}>
      <figcaption className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-zinc-700">
        {part === "document" ? <IdCard className="size-4 text-zinc-500" /> : <ScanFace className="size-4 text-zinc-500" />}
        {part === "document" ? "Their ID" : "Their selfie"}
      </figcaption>
      {url && !failed ? (
        <button
          type="button"
          onClick={onZoom}
          aria-label={`${words.short}. Make it bigger`}
          className="group relative block aspect-[4/3] w-full overflow-hidden rounded-2xl bg-zinc-900 ring-1 ring-inset ring-zinc-900/10"
        >
          {/* All of it, whatever its shape: a tall selfie gets dark either side rather than losing its chin. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- fetched fresh each time, kept nowhere: nothing here is for an image optimiser to hold on to */}
          <img src={url} alt={words.short} className="absolute inset-0 size-full object-contain" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
          <span className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-white/90 text-zinc-700 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
            <Maximize2 className="size-4" />
          </span>
        </button>
      ) : (
        <div className="grid aspect-[4/3] w-full place-items-center rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 text-center text-[12.5px] text-zinc-500">
          <span className="flex flex-col items-center gap-1.5 px-4">
            <ImageOff className="size-5 text-zinc-400" />
            {url ? "That picture isn't there any more." : "Not sent yet"}
          </span>
        </div>
      )}
    </figure>
  );
}

const CHECKS = ["document", "face", "name"] as const;
type CheckId = (typeof CHECKS)[number];

/** The three things to be sure of before the tick is given. Each has to be ticked, by whoever is looking. */
function Checklist({ name, ticked, onToggle }: { name: string; ticked: Record<CheckId, boolean>; onToggle: (id: CheckId) => void }) {
  const lines: Record<CheckId, ReactNode> = {
    document: "It's a passport or a photocard driving licence, and it hasn't run out.",
    face: "The face on it is the face in the selfie.",
    name: (
      <>
        The name on it is <span className="font-semibold text-zinc-900">{name}</span>.
      </>
    ),
  };
  return (
    <fieldset className="rounded-2xl bg-white p-3.5 ring-1 ring-inset ring-zinc-200" data-testid="review-checklist">
      <legend className="sr-only">Before you give the tick</legend>
      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-zinc-400" aria-hidden="true">
        Before you give the tick
      </p>
      <ul className="mt-2 space-y-1">
        {CHECKS.map((id) => (
          <li key={id}>
            <label className="relative flex cursor-pointer items-start gap-2.5 rounded-xl px-1.5 py-1.5 text-[13.5px] leading-snug text-zinc-700 hover:bg-zinc-50" data-testid={`review-check-${id}`} data-checked={ticked[id]}>
              <input type="checkbox" checked={ticked[id]} onChange={() => onToggle(id)} className="peer sr-only" />
              <span className={cn("mt-px grid size-5 shrink-0 place-items-center rounded-md ring-1 ring-inset transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500", ticked[id] ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-transparent ring-zinc-300")}>
                <Check className="size-3.5" strokeWidth={3} />
              </span>
              <span>{lines[id]}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** Saying why it's going back. The reason is what the tradesman is told. */
function SendBack({ busy, onCancel, onSend }: { busy: boolean; onCancel: () => void; onSend: (reason: SendBackId, note: string) => void }) {
  const [reason, setReason] = useState<SendBackId | null>(null);
  const [note, setNote] = useState("");
  const form = useRef<HTMLFormElement>(null);
  // It opens below the two pictures, which can be off the bottom of the window: bring it up into view.
  useEffect(() => {
    form.current?.scrollIntoView({ block: "nearest" });
  }, [reason]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason) onSend(reason, note);
  };
  return (
    <form ref={form} onSubmit={submit} noValidate className="rounded-2xl bg-white p-3.5 ring-1 ring-inset ring-zinc-200" data-testid="review-send-back">
      <p className="text-[14px] font-semibold text-zinc-900">Why is it going back?</p>
      <p className="mt-0.5 text-[12.5px] text-zinc-500">They are told this, and asked to send both pictures again.</p>
      <div className="mt-2.5 space-y-0.5" role="radiogroup" aria-label="Why it's going back">
        {SEND_BACK_IDS.map((id) => (
          <label
            key={id}
            data-testid={`review-reason-${id}`}
            data-checked={reason === id}
            className={cn("relative flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-[13.5px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500", reason === id ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-50")}
          >
            <input type="radio" name="reason" value={id} checked={reason === id} onChange={() => setReason(id)} className="sr-only" />
            <span className={cn("grid size-4 shrink-0 place-items-center rounded-full ring-1 ring-inset", reason === id ? "bg-white ring-white" : "bg-white ring-zinc-300")}>{reason === id && <span className="size-2 rounded-full bg-zinc-900" />}</span>
            {SEND_BACK[id].label}
          </label>
        ))}
      </div>
      <label className="mt-2.5 flex flex-col gap-1 text-[12.5px] font-medium text-zinc-700">
        Anything to add? (optional)
        <input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={240}
          placeholder="For example: use the photo page of your passport"
          className="h-10 w-full rounded-xl bg-white px-3 text-sm font-normal text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
          style={{ fontSize: 16 }}
          data-testid="review-note"
        />
      </label>
      {reason && (
        <p className="mt-2.5 rounded-xl bg-amber-50 p-2.5 text-[12.5px] leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200" data-testid="review-told">
          <span className="font-semibold">They will read:</span> {[SEND_BACK[reason].told, note.trim()].filter(Boolean).join(" ")}
        </p>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="h-9" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" size="sm" className="h-9" disabled={!reason} loading={busy} data-testid="review-send-back-confirm">
          <Undo2 className="size-3.5" />
          Send it back
        </Button>
      </div>
    </form>
  );
}

/**
 * The admin looking at what one tradesman has sent to have their ID checked:
 * their passport or licence beside their selfie, with three things to be sure
 * of. Giving the tick or sending it back both delete the two pictures
 * straight away, and the screen says so before either is pressed.
 */
export function IdReview({
  tradesmanId,
  tradesman,
  start = "look",
  onClose,
  onDecided,
  refresh,
}: {
  /** The same person in the list of tradesmen, for the rest of what there is to check about them. */
  tradesman: TradesmanDTO | null;
  refresh: () => unknown;
  /** Whose check to open. Null keeps it shut. */
  tradesmanId: string | null;
  /** Open straight on the reasons for sending it back (when a card was dragged there). */
  start?: "look" | "send_back";
  onClose: () => void;
  onDecided: () => unknown;
}) {
  return (
    <Dialog open={tradesmanId !== null} onOpenChange={(open) => !open && onClose()} title="Check their ID" className="sm:max-w-3xl">
      {tradesmanId && <Review key={`${tradesmanId}:${start}`} tradesmanId={tradesmanId} tradesman={tradesman} refresh={refresh} start={start} onClose={onClose} onDecided={onDecided} />}
    </Dialog>
  );
}

function Review({ tradesmanId, tradesman, refresh, start, onClose, onDecided }: { tradesmanId: string; tradesman: TradesmanDTO | null; refresh: () => unknown; start: "look" | "send_back"; onClose: () => void; onDecided: () => unknown }) {
  const query = useSWR<{ check: IdCheckDTO | null }, ApiFailure>(`/api/admin/id-checks/${tradesmanId}`, (url: string) => api(url), { revalidateOnFocus: false });
  const check = query.data?.check ?? null;
  const [ticked, setTicked] = useState<Record<CheckId, boolean>>({ document: false, face: false, name: false });
  const [sendingBack, setSendingBack] = useState(start === "send_back");
  const [busy, setBusy] = useState<null | "verify" | "send_back" | "untick">(null);
  const [zoomed, setZoomed] = useState<IdPart | null>(null);

  const decide = async (body: { decision: "verify" } | { decision: "send_back"; reason: SendBackId; note: string }) => {
    setBusy(body.decision);
    try {
      await api(`/api/admin/id-checks/${tradesmanId}`, { body });
      toast.success(body.decision === "verify" ? "ID verified. Both pictures have been deleted" : "Sent back. What they sent has been deleted");
      await onDecided();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
      void query.mutate();
    } finally {
      setBusy(null);
    }
  };

  const untick = async () => {
    setBusy("untick");
    try {
      await api(`/api/admin/tradesmen/${tradesmanId}/profile`, { body: { action: "id", verified: false } });
      toast.success("Tick removed");
      await onDecided();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  if (!query.data) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="id-review">
        <DialogHeader title="Check their ID" />
        <div className="p-5">
          {query.error ? (
            <p className="rounded-2xl bg-red-50 p-4 text-[13.5px] text-red-700 ring-1 ring-inset ring-red-200">{errorMessage(query.error)}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
              <div className="skeleton aspect-[4/3] rounded-2xl" />
              <div className="skeleton aspect-[4/3] rounded-2xl" />
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!check) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="id-review" data-stage="none">
        <DialogHeader title="Check their ID" />
        <p className="p-6 text-[14px] leading-relaxed text-zinc-600">There is nothing of theirs here to check. They may have taken it back, or it has already been dealt with.</p>
      </div>
    );
  }

  const who = check.businessName || check.name;
  const sent = Number(Boolean(check.documentUrl)) + Number(Boolean(check.faceUrl));
  const allTicked = CHECKS.every((id) => ticked[id]);
  const zoomUrl = zoomed === "document" ? check.documentUrl : zoomed === "face" ? check.faceUrl : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-testid="id-review" data-stage={check.stage}>
      <DialogHeader
        title={who}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            {check.businessName && <span>{check.name}</span>}
            {check.town && <span>{check.town}</span>}
            {check.phone && (
              <a href={`tel:${check.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                <Phone className="size-3.5" />
                {check.phone}
              </a>
            )}
          </span>
        }
      />

      <div className="scroll-slim min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-zinc-50/60 p-4 sm:p-5">
        {check.stage === "verified" ? (
          <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
            <IdBadge verified className="text-[14px]" />
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">Ticked on {formatDate(check.since)}. Nothing they sent has been kept, so there are no pictures to show.</p>
          </div>
        ) : check.stage === "sent_back" ? (
          <div className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200">
            <p className="text-[14px] font-semibold text-zinc-900">Sent back on {formatDay(check.since)}</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-600">They were told: {check.reason}</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-zinc-600">What they sent was deleted. They can send both again from their Profile.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-zinc-600">{sent === 2 ? "Both pictures are in. Press one to see it bigger." : "They have only sent one of the two so far."}</p>
              <IdProgress count={sent} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Picture part="document" url={check.documentUrl} onZoom={() => setZoomed("document")} />
              <Picture part="face" url={check.faceUrl} onZoom={() => setZoomed("face")} />
            </div>
            {check.photoUrl && (
              <p className="flex items-center gap-2.5 text-[12.5px] text-zinc-500">
                <Face url={check.photoUrl} className="size-9" />
                The photo on their profile, for comparison.
              </p>
            )}
            {sendingBack ? (
              <SendBack busy={busy === "send_back"} onCancel={() => setSendingBack(false)} onSend={(reason, note) => void decide({ decision: "send_back", reason, note })} />
            ) : (
              sent === 2 && <Checklist name={check.name} ticked={ticked} onToggle={(id) => setTicked((now) => ({ ...now, [id]: !now[id] }))} />
            )}
          </>
        )}
        {tradesman && (
          <div>
            <p className="mb-2 text-[13px] font-semibold text-zinc-900">Everything else about them</p>
            <TradeChecks tradesman={tradesman} refresh={refresh} without="id" />
          </div>
        )}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-zinc-100 px-4 py-3 pb-safe sm:px-5">
        {check.stage === "verified" ? (
          <>
            <span className="text-[12.5px] text-zinc-500">Customers see the blue tick on their prices.</span>
            <Button variant="ghost" size="sm" className="h-9" loading={busy === "untick"} onClick={() => void untick()} data-testid="review-untick">
              Remove the tick
            </Button>
          </>
        ) : check.stage === "sent_back" ? (
          <>
            <span className="text-[12.5px] text-zinc-500">Nothing to decide until they send again.</span>
            <Button variant="secondary" size="sm" className="h-9" onClick={onClose}>
              Close
            </Button>
          </>
        ) : (
          <>
            <p className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px] leading-snug text-zinc-500" data-testid="review-delete-note">
              <Trash2 className="size-3.5 shrink-0" />
              Both pictures are deleted the moment you choose, either way.
            </p>
            {!sendingBack && (
              <span className="flex shrink-0 gap-2">
                <Button variant="secondary" size="md" className="h-10" disabled={busy !== null} onClick={() => setSendingBack(true)} data-testid="review-send-back-open">
                  <Undo2 className="size-4" />
                  Send back
                </Button>
                {sent === 2 && (
                  <Button variant="primary" size="md" className="h-10" disabled={!allTicked} loading={busy === "verify"} onClick={() => void decide({ decision: "verify" })} data-testid="review-verify" title={allTicked ? undefined : "Tick the three lines above first"}>
                    <Check className="size-4" />
                    Verify
                  </Button>
                )}
              </span>
            )}
          </>
        )}
      </footer>

      <AnimatePresence>
        {zoomed && zoomUrl && (
          <motion.div
            key={zoomed}
            // Its own use for Escape: the first press puts the picture away, and only the next closes the window.
            // (The window is told to leave Escape alone in here, so this has to listen for it itself.)
            data-own-escape
            onKeyDown={(event) => {
              if (event.key === "Escape") setZoomed(null);
            }}
            data-testid="review-zoom"
            className="absolute inset-0 z-30 grid place-items-center bg-zinc-950/95 p-3"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setZoomed(null)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
            <img src={zoomUrl} alt={ID_PART_WORDS[zoomed].short} className="max-h-full max-w-full rounded-lg object-contain" draggable={false} referrerPolicy="no-referrer" />
            <button type="button" aria-label="Make it smaller again" autoFocus onClick={() => setZoomed(null)} className="absolute right-3 top-3 grid size-10 place-items-center rounded-full bg-white/95 text-zinc-800 shadow-sm">
              <X className="size-5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
