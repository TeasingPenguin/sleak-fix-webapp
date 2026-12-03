"use client";

import { Link2, MessageCircle, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMiles, plural } from "@/lib/format";
import type { AdminJob, OutreachDTO, TradesmanDTO } from "@/lib/types";
import { CATEGORIES } from "@/lib/categories";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";
import { Segmented } from "../ui/segmented";

type State = { ready: boolean; message: string; ownMessage: string; own: number; direct: { text: boolean; whatsapp: boolean }; whatsappMessage: string; smsMessage: string; requests: OutreachDTO[] };
type Direct = { status: "sent" | "failed" | "opted_out" | "unsure" | "whatsapp"; name: string; whatsapp: string | null };

const STATUS: Record<OutreachDTO["status"], string> = {
  requested: "Claude is finding trades",
  sending: "Sending the texts",
  done: "Finished",
  failed: "T3 couldn't be reached. Nobody was texted",
  expired: "Stopped or ran out. Nobody was texted",
};
const TEXT: Record<OutreachDTO["texts"][number]["status"], string> = { sending: "Sending", sent: "Accepted for sending", failed: "Not sent", opted_out: "Opted out, not sent", unsure: "May have gone. Check GoHighLevel", whatsapp: "WhatsApp opened for you" };

/** Why nobody can be texted about a job, or null when they can. The button is always there, and this is what it says. */
export function cantAlert(job: AdminJob): string | null {
  if (job.isDemo) return "This is a demo job, so it can't be sent to real tradesmen. Try it on one of your own.";
  if (job.status !== "open") return "Only open jobs can be sent to tradesmen. This one isn't open.";
  return null;
}

/** The button itself, the same wherever it is. */
export function AlertButton({ onPress, className }: { onPress: () => void; className?: string }) {
  return (
    <button type="button" onClick={onPress} data-testid="text-trades-open" className={cn("flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-brand-500 px-2 text-[13px] font-medium leading-tight text-brand-950 shadow-sm hover:bg-brand-400 active:scale-[0.99]", className)}>
      <Send className="size-4 shrink-0" />
      Alert Local Tradesman
    </button>
  );
}

/** Asks before texting local trades about a job, shows exactly what they'd get, and then what became of it. */
export function TextTradesDialog({ job, onClose }: { job: AdminJob | null; onClose: () => void }) {
  const url = job ? `/api/admin/jobs/${job.id}/outreach` : null;
  const { data, error, mutate } = useSWR<State>(url, (path: string) => api<State>(path), { refreshInterval: 4000 });
  const [busy, setBusy] = useState(false);
  const working = data?.requests.some((r) => r.status === "requested" || r.status === "sending") ?? false;

  const act = async (method: "POST" | "DELETE", done: string) => {
    if (!url || busy) return;
    setBusy(true);
    try {
      await mutate(api<State>(url, { method }), { revalidate: false });
      toast.success(done);
    } catch (problem) {
      toast.error(errorMessage(problem));
      await mutate();
    }
    setBusy(false);
  };

  return (
    <Dialog open={job !== null} onOpenChange={(open) => !open && onClose()} title="Alert Local Tradesman" className="h-auto sm:max-w-md">
      {job && (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="text-trades">
          <DialogHeader title="Alert Local Tradesman" subtitle={job.ref} />
          <div className="scroll-slim relative min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:px-6">
            {data && <OnePerson job={job} state={data} onSent={(next) => void mutate(next, { revalidate: false })} />}
            <p className="pt-1 text-[13px] font-semibold uppercase tracking-wider text-zinc-400">Or let Claude find up to 10</p>
            <p className="text-sm leading-relaxed text-zinc-600">This texts up to 10 tradesmen who do this kind of work within 20 miles. Your own on Sleak Fix come first ({data?.own ?? 0} for this job). Claude finds the rest on Google and adds anyone new to GoHighLevel. It starts as soon as you press the button, and you can follow it in T3.</p>
            {cantAlert(job) && (
              <p className="rounded-xl bg-zinc-900 px-3.5 py-2.5 text-[13px] leading-relaxed text-white" data-testid="cant-alert">
                {cantAlert(job)}
              </p>
            )}
            {error && !data && <p className="text-sm text-red-700">{errorMessage(error)}</p>}
            {data && (
              <div>
                <p className="text-[13px] font-medium text-zinc-900">Anyone found on Google gets:</p>
                <p className="mt-1.5 whitespace-pre-line break-words rounded-xl bg-zinc-100 p-3 text-[13.5px] leading-relaxed text-zinc-800" data-testid="trades-message">
                  {data.message}
                </p>
                {data.own > 0 && (
                  <>
                    <p className="mt-3 text-[13px] font-medium text-zinc-900">Your own tradesmen get this, with their own link:</p>
                    <p className="mt-1.5 whitespace-pre-line break-words rounded-xl bg-zinc-100 p-3 text-[13.5px] leading-relaxed text-zinc-800" data-testid="own-message">
                      {data.ownMessage}
                    </p>
                  </>
                )}
              </div>
            )}
            <div className="rounded-xl bg-amber-50 p-3 text-[13px] leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-200">
              <p>
                Anyone with the link can see the kind of work, a rough area and{" "}
                <strong>{job.media.length === 0 ? "no photos or videos, because this job has none" : job.media.length === 1 ? "this job's photo or video" : `all ${job.media.length} of this job's photos and videos`}</strong>. They don&apos;t need a PIN or an account.
              </p>
              {job.media.length > 0 && <p className="mt-1.5">Check them first for faces, door numbers, number plates or paperwork.</p>}
              <p className="mt-1.5">The link stops after 14 days, or while the job isn&apos;t open.</p>
            </div>
            {data && !data.ready && <p className="text-sm text-red-700">Claude&apos;s search isn&apos;t set up yet. You can still send it to one person below.</p>}
            {data?.requests.map((request) => (
              <div key={request.id} className="rounded-xl p-3 ring-1 ring-inset ring-zinc-200" data-testid="trades-request" data-status={request.status}>
                <p className="text-[13px] font-medium text-zinc-900">
                  {request.byAdmin ? (request.texts.length === 0 ? "Link made by you to copy" : "Sent by you") : STATUS[request.status]}
                  {request.texts.length > 0 ? `: ${plural(request.texts.length, "trade")} chosen` : ""}
                </p>
                <p className="text-[12px] text-zinc-500">{formatDateTime(request.createdAt)}</p>
                <ul className="mt-1.5 space-y-1 text-[12.5px] text-zinc-600">
                  {request.texts.map((text, index) => (
                    <li key={index} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate">
                        {text.name} · {formatMiles(text.miles)}
                      </span>
                      <span className="shrink-0">{TEXT[text.status]}</span>
                    </li>
                  ))}
                </ul>
                {request.path && (
                  <a href={request.path} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[13px] font-medium text-brand-700 underline underline-offset-2" data-testid="trades-page">
                    See what they see
                  </a>
                )}
              </div>
            ))}
            {data?.requests.some((r) => r.path) && (
              <Button variant="danger-ghost" size="sm" disabled={busy} onClick={() => void act("DELETE", "Links turned off")} data-testid="trades-stop">
                Stop, and turn the links off
              </Button>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-100 px-5 py-3.5 pb-safe sm:px-6">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button variant="primary" loading={busy} disabled={!data?.ready || working || cantAlert(job) !== null} onClick={() => void act("POST", "Claude is on it")} data-testid="trades-send">
              <Send className="size-4" />
              Alert up to 10
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Sending a job to one person: one of the admin's own tradesmen, whatever their
 * trade or distance, by text or WhatsApp, or any number by WhatsApp. Only who
 * goes to the server; the words are fixed there. A WhatsApp opens on this
 * device with the message written, and the admin presses send in WhatsApp.
 */
function OnePerson({ job, state, onSent }: { job: AdminJob; state: State; onSent: (state: State) => void }) {
  const { data } = useSWR<{ tradesmen: TradesmanDTO[] }>("/api/admin/tradesmen", (path: string) => api<{ tradesmen: TradesmanDTO[] }>(path));
  const [mode, setMode] = useState<"tradesman" | "number">("tradesman");
  const [chosen, setChosen] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [opened, setOpened] = useState<Direct | null>(null);
  const blocked = cantAlert(job) !== null;
  const [link, setLink] = useState<string | null>(null);

  const copyLink = async () => {
    if (busy) return;
    setBusy("link");
    try {
      const { url, state: next } = await api<{ url: string; state: State }>(`/api/admin/jobs/${job.id}/outreach/direct`, { method: "PUT", body: {} });
      onSent(next);
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      } catch {
        toast.success("Here's the link. Copy it from below.");
      }
    } catch (problem) {
      toast.error(errorMessage(problem));
    }
    setBusy(null);
  };

  // Those who do this kind of work first, then everybody else on the books, by name.
  const tradesmen = useMemo(() => {
    const name = (t: TradesmanDTO) => t.businessName || t.name;
    return (data?.tradesmen ?? []).filter((t) => t.active && !t.isDemo).sort((a, b) => Number(b.trades.includes(job.category)) - Number(a.trades.includes(job.category)) || name(a).localeCompare(name(b)));
  }, [data, job.category]);
  const picked = tradesmen.find((t) => t.id === chosen) ?? null;

  const send = async (key: string, body: object) => {
    if (busy) return;
    setBusy(key);
    setOpened(null);
    // Opened now, while the press still counts as a press, or the browser would block it once the answer is back.
    const whatsapp = key === "whatsapp" || key === "number-whatsapp" ? window.open("", "_blank") : null;
    try {
      const { result, state: next } = await api<{ result: Direct; state: State }>(`/api/admin/jobs/${job.id}/outreach/direct`, { method: "POST", body });
      onSent(next);
      if (result.whatsapp) {
        if (whatsapp) {
          whatsapp.opener = null;
          whatsapp.location.href = result.whatsapp;
        }
        setOpened(result);
        toast.success(`WhatsApp is ready for ${result.name}. Press send there.`);
      } else if (result.status === "sent") toast.success(`${result.name} has been texted`);
      else if (result.status === "opted_out") toast.error(`${result.name} has opted out of texts. Try WhatsApp.`);
      else if (result.status === "unsure") toast.error(`The text to ${result.name} may have gone. Check GoHighLevel before sending again.`);
      else toast.error(`The text to ${result.name} didn't go. Try WhatsApp.`);
      if (key.startsWith("number")) {
        setPhone("");
        setName("");
      }
    } catch (problem) {
      whatsapp?.close();
      toast.error(errorMessage(problem));
    }
    setBusy(null);
  };

  return (
    <div className="space-y-3 rounded-xl p-3 ring-1 ring-inset ring-zinc-200" data-testid="one-person">
      <div>
        <p className="text-[14px] font-semibold text-zinc-900">Send it to one person</p>
        <p className="text-[12.5px] leading-relaxed text-zinc-500">Choose one of your tradesmen, or type any mobile number, then send an SMS or a WhatsApp.</p>
      </div>
      <Segmented
        label="Who to send it to"
        size="sm"
        value={mode}
        onChange={setMode}
        options={[
          { value: "tradesman", label: "Your tradesman" },
          { value: "number", label: "A number" },
        ]}
      />
      {mode === "tradesman" ? (
        <div className="space-y-2">
          <select value={chosen} onChange={(event) => setChosen(event.target.value)} aria-label="Tradesman" className="h-10 w-full rounded-xl bg-white px-3 text-sm text-zinc-900 ring-1 ring-inset ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-brand-500" data-testid="one-tradesman">
            <option value="">Choose a tradesman…</option>
            {tradesmen.map((t) => (
              <option key={t.id} value={t.id}>
                {t.businessName || t.name}
                {t.trades.includes(job.category) ? "" : ` (doesn't do ${CATEGORIES[job.category].label.toLowerCase()})`}
              </option>
            ))}
          </select>
          {picked && <p className="whitespace-pre-line break-words rounded-xl bg-zinc-100 p-3 text-[13px] leading-relaxed text-zinc-800">{state.ownMessage}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="md" disabled={!picked || blocked || !state.direct.text || busy !== null} loading={busy === "text"} onClick={() => void send("text", { to: "tradesman", tradesmanId: chosen, via: "text" })} data-testid="one-text">
              <Send className="size-4" />
              Text
            </Button>
            <Button variant="brand" size="md" disabled={!picked || blocked || !state.direct.whatsapp || busy !== null} loading={busy === "whatsapp"} onClick={() => void send("whatsapp", { to: "tradesman", tradesmanId: chosen, via: "whatsapp" })} data-testid="one-whatsapp">
              <MessageCircle className="size-4" />
              WhatsApp
            </Button>
          </div>
          {!state.direct.text && <p className="text-[12px] text-zinc-500">Texting isn&apos;t set up, so it&apos;s WhatsApp only.</p>}
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(event) => event.preventDefault()}
        >
          <TextField label="Their mobile" type="tel" inputMode="tel" autoComplete="off" placeholder="07700 900123" value={phone} onChange={(event) => setPhone(event.target.value)} data-testid="one-number" />
          <TextField label="Their name or business" optional autoComplete="off" placeholder="So you know who it was" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} data-testid="one-name" />
          <p className="whitespace-pre-line break-words rounded-xl bg-zinc-100 p-3 text-[13px] leading-relaxed text-zinc-800">{state.whatsappMessage}</p>
          <p className="text-[12px] text-zinc-500">The SMS says &ldquo;Reply to this text&rdquo; instead, and ends with how to opt out.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" size="md" onClick={() => void send("number-text", { to: "number", phone, via: "text", name: name.trim() || undefined })} disabled={phone.trim().length < 7 || blocked || !state.direct.text || busy !== null} loading={busy === "number-text"} data-testid="one-number-sms">
              <Send className="size-4" />
              Send SMS
            </Button>
            <Button type="button" variant="brand" size="md" onClick={() => void send("number-whatsapp", { to: "number", phone, via: "whatsapp", name: name.trim() || undefined })} disabled={phone.trim().length < 7 || blocked || !state.direct.whatsapp || busy !== null} loading={busy === "number-whatsapp"} data-testid="one-number-send">
              <MessageCircle className="size-4" />
              Send WhatsApp
            </Button>
          </div>
          {!state.direct.text && <p className="text-[12px] text-zinc-500">Texting isn&apos;t set up, so it&apos;s WhatsApp only.</p>}
        </form>
      )}
      <div className="border-t border-zinc-100 pt-3">
        <Button variant="secondary" size="md" className="w-full" disabled={blocked || !state.direct.whatsapp || busy !== null} loading={busy === "link"} onClick={() => void copyLink()} data-testid="one-copy-link">
          <Link2 className="size-4" />
          Copy job link
        </Button>
        {link && (
          <p className="mt-2 break-all rounded-lg bg-zinc-100 px-2.5 py-2 text-[12.5px] text-zinc-700 select-all" data-testid="one-link">
            {link}
          </p>
        )}
        <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">For anybody without an account. Paste it anywhere: it opens the same page as above, with no PIN.</p>
      </div>
      {opened?.whatsapp && (
        <a href={opened.whatsapp} target="_blank" rel="noreferrer" className="block text-[13px] font-medium text-brand-700 underline underline-offset-2" data-testid="one-whatsapp-link">
          WhatsApp didn&apos;t open? Open it for {opened.name}
        </a>
      )}
    </div>
  );
}
