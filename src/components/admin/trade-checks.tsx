"use client";

import { Check, ExternalLink, FileCheck2, Pencil, ScanFace, Search, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { mutate } from "swr";
import { FiguresForm } from "@/components/job/figures-form";
import { InsuranceForm } from "@/components/job/insurance-form";
import { coverWords, Face } from "@/components/job/trust";
import { LINK_KINDS, LINK_SEARCH, OWN_FIGURES } from "@/lib/categories";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatIsoDay } from "@/lib/format";
import type { LinkKind, ProofCheck, ProofWhat, TradeProfileView, TradesmanDTO } from "@/lib/types";

const nameOf = (what: ProofWhat) => (what === "id" ? "ID" : what === "photo" ? "Photo" : what === "insurance" ? "Public liability" : LINK_KINDS[what].label);
/** The ones that are a listing somewhere: everything but the ID, the photo and the insurance. */
const linkOf = (what: ProofWhat): LinkKind | null => (what === "id" || what === "photo" || what === "insurance" ? null : what);

export const waitingOn = (tradesman: TradesmanDTO) => tradesman.checks.filter((check) => check.state === "waiting").length;

/** What there is to go on: enough to decide without opening anything else. */
function detailOf(t: TradesmanDTO, check: ProofCheck): string {
  if (check.what === "id") {
    if (check.state === "yes") return "Verified";
    if (check.state === "no") return "Asked to send it";
    return t.idStage === "ready" ? "Both pictures are in" : t.idStage === "part" ? "One of two pictures is in" : "Nothing sent. Tick if you've seen it in person";
  }
  if (check.state === "none") return "Not added yet";
  if (check.state === "no") return "Asked to do it again";
  if (check.what === "photo") return check.state === "yes" ? "Customers can see it" : "Just their face, no name or logo?";
  if (check.what === "insurance") {
    const cover = t.insurance;
    const until = cover.expiresOn ? `${cover.expired ? "ran out" : "until"} ${formatIsoDay(cover.expiresOn)}` : "no end date yet";
    return [cover.insurer || "Insurer not said", cover.coverPounds ? coverWords(cover.coverPounds) : null, until, cover.hasDoc ? null : "no certificate photo"].filter(Boolean).join(" · ");
  }
  const link = t.links.find((l) => l.kind === check.what);
  if (!link) return "";
  const figures =
    link.kind === "company"
      ? [link.status, link.foundedOn && `since ${link.foundedOn.slice(0, 4)}`]
      : [link.rating !== null && `${link.rating.toFixed(1)} stars`, link.reviewCount !== null && `${link.reviewCount} reviews`];
  return [link.name, ...(figures.some(Boolean) ? figures : ["add the figures first"])].filter(Boolean).join(" · ");
}

/**
 * Yes or no to each thing a customer is asked to trust about a tradesman. The
 * same rows wherever the admin has somebody open, all reading from the one
 * list of tradesmen, so a tick given in one place shows in the others.
 *
 * A filled tick is yes, a filled cross is no, and both hollow is undecided;
 * pressing the filled one goes back to undecided. Where ID pictures are
 * waiting, either button opens them, because they are decided on in front of
 * whoever decides and deleted as they are.
 */
export function TradeChecks({ tradesman: t, refresh, onReviewId, without, className }: {
  tradesman: TradesmanDTO;
  refresh: () => unknown;
  onReviewId?: (tradesmanId: string, start?: "look" | "send_back") => void;
  /** One to leave out, where the window around it already decides it. */
  without?: ProofWhat;
  className?: string;
}) {
  const [busy, setBusy] = useState<ProofWhat | null>(null);
  const [typing, setTyping] = useState<ProofWhat | null>(null);

  const decide = async (check: ProofCheck, decision: "yes" | "no" | "clear", undoing = false) => {
    setBusy(check.what);
    try {
      const view = await api<TradeProfileView>(`/api/admin/tradesmen/${t.id}/profile`, { body: { action: "decide", what: check.what, decision, seen: check.seen } });
      void mutate(`/api/t/${t.urlKey}/profile`, view, { revalidate: false });
      await refresh();
      const before = check.state === "yes" || check.state === "no" ? check.state : "clear";
      const name = nameOf(check.what);
      const words = decision === "yes" ? `${name} approved` : decision === "no" ? `${name} rejected. They've been asked to do it again` : `${name} is undecided again`;
      const after = view.checks.find((c) => c.what === check.what);
      toast.success(words, undoing || !after ? undefined : { action: { label: "Undo", onClick: () => void decide(after, before, true) } });
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className={cn("divide-y divide-zinc-100 rounded-xl bg-white ring-1 ring-inset ring-zinc-200", className)} data-testid="trade-checks">
      {t.checks
        .filter((check) => check.what !== without)
        .map((check) => {
          const name = nameOf(check.what);
          const pictures = check.what === "id" && check.state === "waiting";
          const kind = linkOf(check.what);
          const insurance = check.what === "insurance";
          const link = t.links.find((l) => l.kind === kind);
          const url = link?.url;
          // Figures a service gave look after themselves. Google and a company are found with their search, so only figures are typed here.
          // Insurance is always typed, and the admin can add it for somebody who hasn't.
          const editable = insurance || (kind !== null && (link ? link.source === "typed" : OWN_FIGURES.includes(kind)));
          const off = busy !== null || (check.state === "none" && check.what !== "id") || (pictures && !onReviewId);
          const press = (answer: "yes" | "no") => {
            if (pictures) onReviewId?.(t.id, answer === "no" ? "send_back" : "look");
            else void decide(check, check.state === answer ? "clear" : answer);
          };
          return (
            <li key={check.what} className="px-3 py-2" data-testid={`check-${check.what}`} data-state={check.state}>
              <div className="flex items-center gap-2">
              {check.what === "photo" && t.photoUrl && <Face url={t.photoUrl} className="size-9" />}
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-zinc-900">{name}</p>
                <p className={cn("truncate text-[12px]", check.state === "waiting" ? "text-amber-800" : "text-zinc-500")} title={check.reason || detailOf(t, check)}>
                  {detailOf(t, check)}
                </p>
              </div>
              {url && (
                <a href={url} target="_blank" rel="noreferrer noopener" aria-label={`Open their ${name}`} className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                  <ExternalLink className="size-4" />
                </a>
              )}
              {insurance && t.insurance.docUrl && (
                <a href={t.insurance.docUrl} target="_blank" rel="noreferrer noopener" aria-label="Open their insurance certificate" title="Open the certificate" data-testid="check-certificate" className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                  <FileCheck2 className="size-4" />
                </a>
              )}
              {kind && link?.toFind && (
                <a href={LINK_SEARCH[kind](link.name)} target="_blank" rel="noreferrer noopener" aria-label={`Look for them on ${name}`} className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                  <Search className="size-4" />
                </a>
              )}
              {editable && (
                <button
                  type="button"
                  aria-label={`${link || (insurance && check.state !== "none") ? "Edit" : "Add"} their ${name}`}
                  title={insurance ? "Add or edit their insurance" : link ? "Edit the figures" : `Add their ${name}`}
                  aria-expanded={typing === check.what}
                  onClick={() => setTyping((now) => (now === check.what ? null : check.what))}
                  data-testid="check-edit"
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                >
                  <Pencil className="size-4" />
                </button>
              )}
              {pictures && onReviewId && (
                <button type="button" aria-label="Look at their ID" onClick={() => onReviewId(t.id)} className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                  <ScanFace className="size-4" />
                </button>
              )}
              {(["yes", "no"] as const).map((answer) => {
                const on = check.state === answer;
                const Icon = answer === "yes" ? Check : X;
                return (
                  <button
                    key={answer}
                    type="button"
                    disabled={off}
                    aria-pressed={on}
                    aria-label={`${name}: ${answer}`}
                    title={on ? "Press to undo" : answer === "yes" ? "Yes, approve it" : "No, ask them to do it again"}
                    data-testid={`check-${answer}`}
                    onClick={() => press(answer)}
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-full ring-[1.5px] ring-inset transition-colors disabled:cursor-not-allowed",
                      !on && "disabled:opacity-35",
                      answer === "yes"
                        ? on ? "bg-emerald-600 text-white ring-emerald-600" : "text-emerald-600 ring-emerald-500 enabled:hover:bg-emerald-50"
                        : on ? "bg-red-600 text-white ring-red-600" : "text-red-600 ring-red-400 enabled:hover:bg-red-50",
                    )}
                  >
                    <Icon className="size-[18px]" strokeWidth={2.5} />
                  </button>
                );
              })}
              </div>
              {insurance && typing === check.what && (
                <InsuranceForm
                  base={`/api/t/${t.urlKey}`}
                  insurance={t.insurance}
                  viewer="admin"
                  onSaved={async (view) => {
                    void mutate(`/api/t/${t.urlKey}/profile`, view, { revalidate: false });
                    await refresh();
                  }}
                  onClose={() => setTyping(null)}
                />
              )}
              {kind && editable && typing === check.what && (
                <FiguresForm
                  kind={kind}
                  link={link}
                  base={`/api/t/${t.urlKey}`}
                  adminFor={t.id}
                  askPage={OWN_FIGURES.includes(kind)}
                  onSaved={async (view) => {
                    void mutate(`/api/t/${t.urlKey}/profile`, view, { revalidate: false });
                    await refresh();
                  }}
                  onClose={() => setTyping(null)}
                />
              )}
            </li>
          );
        })}
    </ul>
  );
}
