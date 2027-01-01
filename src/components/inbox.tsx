"use client";
import { PushControl } from "./push-control";
import { useEffect, useRef, useState } from "react";
import { Bell, ChevronLeft, MessageCircle, Send, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { journeys, type Room, type ChatRole } from "@/lib/inbox";
import { api, errorMessage } from "@/lib/client/api";
import { formatPence, parsePounds } from "@/lib/format";
import { Resolution } from "./resolution";
import { penalties } from "@/lib/resolution";
import { Support } from "./support";
import { Dialog } from "./ui/dialog";

const actions = {
  warning: [penalties.warning, "Explain the warning to the person."],
  week: [penalties.week, "Record the evidence and both responses. Your reasons will be visible to this person."],
  investigate: [penalties.investigate, "Explain why the account is under review. Existing jobs and payments stay available."],
  remove: [penalties.remove, "Only after documented evidence and hearing both sides. Explain the final decision."],
  flag: ["Report message", "Tell Sleak Fix about a request for private contact or payment. Only support can read this."],
  followup: ["Follow-up", "For the admin only"],
  report: ["Report a problem", "What went wrong? Collection pauses for review."],
  resolve: ["Resolve case", "Tell the customer how you resolved this."],
  offer: ["Propose extra", "What extra work is needed? The customer must approve the new total."],
  refund: ["Log refund", "Reference of a refund already sent. Recording it here moves no money."],
  costs: ["Job costs", "Only admins can see these direct costs."],
  restrict: ["Pause chat for 24 hours", "After hearing both sides, record why you are pausing chat."],
  restore: ["Restore chat", "Record why you are lifting this restriction."],
} as const;
type Panel = { kind: keyof typeof actions; id?: number; room: string };
const key = (r: Room) => r.job + "/" + r.channel;
const button = "rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:border-orange-400";
const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
// The active account advertises only the jobs that have a conversation.
export function JobChat({ id, channel, label }: { id: string; channel?: string; label?: string }) {
  const [available, set] = useState(false);
  useEffect(() => {
    const check = (e: Event) => set((e as CustomEvent<string[]>).detail.includes(channel ? id + "/" + channel : id));
    window.addEventListener("sf-rooms", check);
    window.dispatchEvent(new Event("sf-query"));
    return () => window.removeEventListener("sf-rooms", check);
  }, [id, channel]);
  return available ? (
    <button type="button" className={button + " mt-3 flex items-center gap-2"} onClick={() => window.dispatchEvent(new CustomEvent("sf-chat", { detail: { id, channel } }))}>
      <MessageCircle size={16} />
      {label ?? (channel ? "Ask about this price" : "Job messages")}
    </button>
  ) : null;
}

export function Inbox({ base, role }: { base: string; role: ChatRole }) {
  const url = base + "/inbox";
  const [panel, edit] = useState<Panel | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]),
    [open, show] = useState(false),
    [current, select] = useState(""),
    [desktop, enable] = useState(false),
    [reviewOnly, review] = useState(false),
    [day, setDay] = useState(""),
    [filter, search] = useState(""),
    [offline, setOffline] = useState(false);
  const [drafts, write] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false);
  const last = useRef<number | null>(null),
    bottom = useRef<HTMLDivElement>(null),
    reload = useRef(() => {}),
    notify = useRef(false);
  const room = rooms.find((r) => key(r) === current);
  const draft = drafts[current] ?? "";
  const unread = rooms.reduce((n, r) => n + r.unread, 0);
  useEffect(() => {
    let active = true,
      version = 0;
    function jump(r: Room) {
      search("");
      select(key(r));
      show(true);
    }
    const load = async () => {
      const v = ++version;
      try {
        const list = await api<Room[]>(url);
        if (!active || v !== version) return;
        setOffline(false);
        setRooms(list);
        const newest = list[0]?.lines.at(-1);
        if (newest && last.current !== null && newest.id > last.current && !newest.mine && list[0].unread) {
          const target = list[0];
          if (notify.current && document.hidden && "Notification" in window && Notification.permission === "granted") {
            try {
              const alert = new Notification("Sleak Fix", { body: "New update for " + target.ref, tag: key(target) });
              alert.onclick = () => {
                window.focus();
                jump(target);
                alert.close();
              };
            } catch {
              /* Some mobile browsers require an installed app. In-app alerts still work. */
            }
          }
          toast(target.ref + " · " + (newest.blocked ? "Message needs review" : newest.from === "system" ? newest.body : "New message"), {
            action: { label: "Open", onClick: () => jump(target) },
          });
        }
        last.current = Math.max(last.current ?? 0, newest?.id ?? 0);
      } catch {
        if (active && v === version) {
          setOffline(true);
          setRooms([]);
        }
      }
    };
    reload.current = load;
    if (new URLSearchParams(location.search).has("inbox"))
      queueMicrotask(() => {
        if (active) show(true);
      });
    const events = typeof EventSource === "undefined" ? null : new EventSource(url + "?watch=1");
    if (events) {
      events.onmessage = load;
      events.onopen = load;
    }
    const interval = setInterval(load, 15000);
    window.addEventListener("focus", load);
    void load();
    return () => {
      active = false;
      events?.close();
      clearInterval(interval);
      window.removeEventListener("focus", load);
      window.dispatchEvent(new CustomEvent("sf-rooms", { detail: [] }));
    };
  }, [url]);
  useEffect(() => {
    const publish = () => window.dispatchEvent(new CustomEvent("sf-rooms", { detail: rooms.flatMap((r) => [r.job, key(r)]) }));
    const focus = (e: Event) => {
      const { id, channel } = (e as CustomEvent<{ id: string; channel?: string }>).detail;
      setDay("");
      review(false);
      const list = rooms.filter((r) => r.job === id && (!channel || r.channel === channel));
      if (!list.length) return;
      search(list[0].ref);
      select(list.length === 1 ? key(list[0]) : "");
      show(true);
    };
    publish();
    window.addEventListener("sf-query", publish);
    window.addEventListener("sf-chat", focus);
    return () => {
      window.removeEventListener("sf-query", publish);
      window.removeEventListener("sf-chat", focus);
    };
  }, [rooms]);
  const latest = room?.lines.at(-1)?.id;
  useEffect(() => {
    if (!open || !room || !latest) return;

    if (room.unread && document.visibilityState === "visible")
      void api(url, { body: { job: room.job, channel: room.channel, id: latest, action: "read" } })
        .then(() => reload.current())
        .catch(() => {});
  }, [open, room, latest, url]);
  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [open, current, latest]);
  const run = async (action: string, params: Record<string, unknown> = {}) => {
    if (!room || busy) return;
    setBusy(true);
    try {
      const response = await api<{ warning?: string }>(url, { body: { job: room.job, channel: room.channel, action, ...params } });
      if (response.warning) toast.error(response.warning);
      else if (action === "send") write((d) => ({ ...d, [current]: "" }));
      if (action !== "send") {
        edit(null);
        toast.success("Saved");
      }
      reload.current();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const desk = room?.channel === "desk",
    support = desk || room?.channel.startsWith("help-");
  return (
    <>
      <button
        type="button"
        data-testid="inbox"
        aria-label={"Inbox, " + unread + " unread"}
        onClick={() => {
          select("");
          setDay("");
          review(false);
          search("");
          show(true);
          reload.current();
        }}
        className="relative grid size-9 shrink-0 place-items-center rounded-full hover:bg-orange-50"
      >
        <Bell size={19} />
        {!!unread && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-orange-600 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
      </button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          show(next);
          edit(null);
        }}
        title="Inbox"
        variant="drawer"
        className="sm:max-w-[470px]"
      >
        <div className="flex h-full min-h-0 flex-col bg-white text-zinc-900">
          <header className="flex items-center gap-2 border-b border-zinc-100 p-4 pr-14">
            {room && (
              <button aria-label="Back to inbox" onClick={() => select("")}>
                <ChevronLeft />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold">{room?.title ?? "Inbox"}</h2>
              <p className="text-xs text-zinc-500">{offline ? "Reconnecting…" : room ? room.ref + " · " + room.label : unread + " unread · Job conversations"}</p>
            </div>
          </header>
          {!room ? (
            <>
              <PushControl url={url} trade={role === "trade"} />
              <Resolution url={url} staff={role === "staff"} admin={role === "admin"} refresh={() => reload.current()} />
              {open && typeof window !== "undefined" && "Notification" in window && (
                <button
                  type="button"
                  className={button + " mx-3 mt-3"}
                  aria-pressed={desktop}
                  onClick={async () => {
                    try {
                      notify.current = !desktop && (await Notification.requestPermission()) === "granted";
                      enable(notify.current);
                      if (!desktop && !notify.current) toast.error("Notifications are blocked in your browser.");
                    } catch {
                      toast.error("Use the inbox for updates on this device.");
                    }
                  }}
                >
                  {desktop ? "Turn off browser alerts" : "Get alerts while this tab is in the background"}
                </button>
              )}
              <input className="m-3 rounded-xl bg-zinc-100 p-3 text-sm" placeholder="Search jobs or references" value={filter} onChange={(e) => search(e.target.value)} />
              {rooms.some((r) => r.visit) && (
                <div className="flex items-center gap-2 px-3 pb-3 text-xs">
                  <label>
                    Visits on <input aria-label="Visits on" className={button} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
                  </label>
                  {day && (
                    <button className={button} onClick={() => setDay("")}>
                      Show all
                    </button>
                  )}
                </div>
              )}
              <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
                {role === "admin" && (
                  <>
                    <Support manage />
                    <button className={button + " ml-3"} aria-pressed={reviewOnly} onClick={() => review(!reviewOnly)}>
                      {reviewOnly ? "Show all conversations" : "Review blocked or reported messages"}
                    </button>
                  </>
                )}
                {day && !rooms.some((r) => r.visit?.day === day) && <p className="p-4 text-sm">No visits booked for this day.</p>}
                {(day ? rooms.filter((r) => r.visit?.day === day).sort((a, b) => a.visit!.time.localeCompare(b.visit!.time)) : rooms)
                  .filter((r) => !reviewOnly || r.lines.some((m) => m.blocked || m.report))
                  .filter((r) => (r.ref + " " + r.title + " " + r.label).toLowerCase().includes(filter.toLowerCase()))
                  .map((r) => (
                    <button key={key(r)} onClick={() => select(key(r))} className="flex w-full items-center gap-3 border-b border-zinc-100 p-4 text-left hover:bg-orange-50">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-orange-100 text-orange-800">
                        <MessageCircle size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate text-sm">{r.title}</strong>
                        <span className="block text-xs text-zinc-500">
                          {r.ref} · {r.label}
                          {r.visit && " · " + r.visit.day + " at " + r.visit.time}
                        </span>
                        <span className="block truncate text-sm">
                          {r.issue ? "Problem reported" : r.lines.at(-1)?.blocked ? "Message held for review" : (r.lines.at(-1)?.body ?? "Start a conversation")}
                        </span>
                      </span>
                      {!!r.unread && <span className="rounded-full bg-zinc-900 px-2 py-1 text-xs text-white">{r.unread}</span>}
                    </button>
                  ))}
                {!rooms.length && <p className="p-8 text-center text-sm text-zinc-500">Your job conversations will appear here.</p>}
              </div>
            </>
          ) : (
            <>
              <p className="flex gap-2 bg-amber-50 p-3 text-xs text-amber-950">
                <ShieldCheck className="size-5 shrink-0" />
                {room.held && !support
                  ? "Chat paused for up to 24 hours. Contact Sleak Fix for a review."
                  : support
                    ? "Private conversation with Sleak Fix support."
                    : "Sleak Fix can review this chat. Keep contact and payments here. Sharing details can lead to a 24-hour chat pause."}
              </p>
              <div className="scroll-slim min-h-0 flex-1 space-y-3 overflow-y-auto bg-zinc-50 p-4">
                {room.lines.map((m) =>
                  m.from === "system" ? (
                    <div key={m.id} className="text-center text-xs text-zinc-500">
                      {m.body} · {when(m.at)}
                    </div>
                  ) : (
                    <div
                      key={m.id}
                      className={
                        "max-w-[86%] rounded-2xl p-3 text-sm whitespace-pre-wrap wrap-anywhere " +
                        (m.blocked ? "border border-red-200 bg-red-50" : m.mine ? "ml-auto bg-zinc-900 text-white" : "bg-white shadow-sm")
                      }
                    >
                      <div className="mb-1 text-[11px] font-semibold opacity-75">
                        {m.mine ? "You" : m.from === "admin" || m.from === "staff" ? "Sleak Fix" : m.from === "trade" ? "Tradesperson" : "Customer"} · {when(m.at)}
                      </div>
                      {m.blocked && <strong className="block text-red-700">Blocked · outside contact or pricing</strong>}
                      {m.body}
                      {m.report && <p className="mt-2 text-xs text-red-700">Reported · {m.report}</p>}
                      {!support && !m.mine && (role === "trade" || role === "customer") && (m.from === "trade" || m.from === "customer") && (
                        <button type="button" className="mt-2 block text-[11px] text-zinc-500 underline" onClick={() => edit({ kind: "flag", id: m.id, room: current })}>
                          Report message
                        </button>
                      )}
                      {(m.blocked || m.report) && role === "admin" && (
                        <select
                          aria-label="Review conduct"
                          value=""
                          className={button + " mt-2 block w-full"}
                          onChange={(e) => {
                            if (e.target.value) edit({ kind: e.target.value as Panel["kind"], id: m.id, room: current });
                          }}
                        >
                          <option value="">Review conduct…</option>
                          {Object.entries(penalties).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      )}
                      {(m.blocked || m.report) && role === "admin" && (
                        <button className={button + " mt-2 block"} onClick={() => edit({ kind: m.restricted ? "restore" : "restrict", id: m.id, room: current })}>
                          {m.restricted ? "Restore chat" : "Pause chat for 24 hours"}
                        </button>
                      )}
                    </div>
                  ),
                )}
                {room.extra && (
                  <div className="rounded-xl border bg-white p-3 text-sm">
                    <strong>Extra work · {formatPence(room.extra.amount)}</strong>
                    <p>{room.extra.reason}</p>
                    <p>New total {formatPence(room.extra.amount + room.extra.base)}</p>
                    {role === "customer" && (
                      <>
                        <button className={button} onClick={() => run("accept", { id: room.extra?.id })}>
                          Accept with obligation to pay
                        </button>
                        <button className={button} onClick={() => run("decline", { id: room.extra?.id })}>
                          Decline
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div ref={bottom} />
              </div>
              <div className="border-t border-zinc-100 p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                {room.won && role === "trade" && (
                  <select className={button} value="" onChange={(e) => run("travel", { body: e.target.value })}>
                    <option value="" disabled>
                      Update arrival
                    </option>
                    {journeys.map((j) => (
                      <option key={j}>{j}</option>
                    ))}
                  </select>
                )}
                {panel && panel.room === current ? (
                  <form
                    key={panel.kind}
                    className="scroll-slim max-h-[35dvh] overflow-y-auto mb-2 space-y-2 rounded-xl bg-zinc-50 p-3 text-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      const pounds = (k: string) => {
                        const value = String(fd.get(k));
                        return Number(value) === 0 ? 0 : parsePounds(value);
                      };
                      const body = String(fd.get("body") ?? "").trim();
                      const amount = fd.has("amount") ? pounds("amount") : undefined;
                      if (amount === null || amount === 0) {
                        toast.error("Enter a positive amount in pounds");
                        return;
                      }
                      const costs = panel.kind === "costs" ? [0, 1, 2].map((i) => pounds("cost" + i)) : undefined;
                      if (costs?.includes(null)) {
                        toast.error("Check all three amounts");
                        return;
                      }
                      void run(panel.kind, { id: panel.id, body, amount, costs, followup: panel.kind === "followup" ? Object.fromEntries(fd) : undefined });
                    }}
                  >
                    <strong>{actions[panel.kind][0]}</strong>
                    <label className="block text-xs">
                      {actions[panel.kind][1]}
                      {panel.kind !== "costs" && panel.kind !== "followup" && (
                        <textarea name="body" maxLength={1200} rows={2} required className="mt-2 block w-full rounded-lg border border-zinc-200 bg-white p-2 text-sm" />
                      )}
                    </label>
                    {panel.kind === "followup" && (
                      <div className="grid grid-cols-2 gap-2">
                        {(["source", "owner", "action", "due", "lost"] as const).map((name, i) => (
                          <label key={name} className="text-xs">
                            {["Lead source", "Owner", "Next action", "Follow up by", "Reason lost"][i]}
                            <input
                              className="w-full rounded-lg border border-zinc-200 bg-white p-2"
                              name={name}
                              type={name === "due" ? "date" : "text"}
                              maxLength={i < 2 ? 64 : 200}
                              defaultValue={room.followup?.[name] ?? ""}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    {panel.kind === "costs" && (
                      <div className="grid grid-cols-3 gap-2">
                        {["Labour", "Materials", "Other"].map((label, i) => (
                          <label key={label} className="text-xs">
                            {label} (£)
                            <input
                              className="w-full rounded-lg border border-zinc-200 bg-white p-2"
                              name={"cost" + i}
                              type="number"
                              min="0"
                              step="0.01"
                              required
                              defaultValue={(room.costs?.[i] ?? 0) / 100}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    {(panel.kind === "refund" || panel.kind === "offer") && (
                      <label className="block">
                        Amount (£)
                        <input className="ml-2 w-32 rounded-lg border border-zinc-200 bg-white p-2" name="amount" type="number" required min="0.01" step="0.01" />
                      </label>
                    )}
                    <div className="flex gap-2">
                      <button disabled={busy} className="rounded-xl bg-zinc-900 px-3 py-2 text-xs font-semibold text-white">
                        Confirm
                      </button>
                      <button type="button" className={button} onClick={() => edit(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  desk && (
                    <div className="mb-2 flex flex-wrap gap-2">
                      {role === "customer" && room.finished && !room.issue && !room.acknowledged && (
                        <button className={button} onClick={() => run("handover")}>
                          Looks good
                        </button>
                      )}
                      {(room.closed
                        ? ["refund", "followup"]
                        : role === "admin"
                          ? [room.issue ? "resolve" : "offer", "refund", "costs", "followup"]
                          : role === "customer" && !room.issue
                            ? ["report"]
                            : []
                      ).map((kind) => (
                        <button key={kind} className={button} onClick={() => edit({ kind: kind as Panel["kind"], room: current })}>
                          {actions[kind as Panel["kind"]][0]}
                        </button>
                      ))}
                    </div>
                  )
                )}
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run("send", { body: draft });
                  }}
                >
                  <textarea
                    aria-label="Message"
                    className="min-w-0 flex-1 resize-none rounded-xl bg-zinc-100 p-3 text-sm"
                    maxLength={1200}
                    rows={2}
                    placeholder="Write a message…"
                    disabled={room.closed || busy}
                    value={draft}
                    onChange={(e) => write({ ...drafts, [current]: e.target.value })}
                  />
                  <button
                    className="grid size-11 place-items-center rounded-full bg-orange-600 text-white disabled:opacity-40"
                    aria-label="Send message"
                    disabled={room.closed || busy || !draft.trim() || (room.held && !support)}
                  >
                    <Send size={18} />
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </Dialog>
    </>
  );
}
