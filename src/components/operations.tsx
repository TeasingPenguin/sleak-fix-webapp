"use client";
import { useState, type FormEvent } from "react";
import { ChartNoAxesCombined, ArrowLeft, ArrowRight, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { addDays, ukDay } from "@/lib/late";
import { formatPence, formatIsoDay, parsePounds } from "@/lib/format";
import type { Operations, Schedule, Slot, Figures, MoneyRow } from "@/lib/operations";
import { Dialog } from "./ui/dialog";
import { Support } from "./support";
const box = "rounded-2xl bg-white p-4 ring-1 ring-zinc-200 space-y-3";
const button = "rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold hover:border-orange-500 disabled:opacity-50";
const primary = "rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50";
const field = "rounded-lg border border-zinc-200 bg-white px-2 py-2 text-sm min-w-0 max-w-full";
type Run = (data: Record<string, unknown>) => Promise<boolean>;
const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};
function Stats({ data, run }: { data: NonNullable<Operations["stats"]>; run: Run }) {
  const [today] = useState(() => ukDay(Date.now()));
  const [group, choose] = useState("Source"),
    [metric, setMetric] = useState<keyof Figures>("profit");
  const s = data.summary;
  const rows = Object.entries(data.groups[group] ?? {}).sort(([a, x], [b, y]) => (group.includes("month") ? a.localeCompare(b) : y[metric] - x[metric]));
  const peak = Math.max(1, ...rows.map(([, x]) => Math.abs(x[metric])));
  const percent = (x: Figures) => (x.jobs ? Math.round((x.converted / x.jobs) * 100) + "%" : "—");
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {[
          ["Net cash today", formatPence(data.today)],
          ["This week", formatPence(data.week)],
          ["This month", formatPence(data.month)],
          ["Earned revenue", formatPence(s.revenue)],
          ["After costs & ads", formatPence(s.profit - s.spend)],
          ["Customer debt", formatPence(s.debt)],
          ["Supplier debt", formatPence(s.owed)],
          ["Enquiries won", percent(s)],
          ["Acquisition cost", s.acquired ? formatPence(Math.round(s.spend / s.acquired)) : "—"],
          ["First price", s.quoted ? (s.quoteHours / s.quoted).toFixed(1) + " h" : "—"],
          ["At risk", s.atRisk],
        ].map(([label, value], i) => (
          <div key={label} className={"rounded-xl p-4 " + (i === 4 ? "bg-zinc-900 text-white" : "bg-white")}>
            <small className="opacity-70">{label}</small>
            <strong className="mt-1 block text-lg tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
      <div className={box}>
        <div className="flex flex-wrap gap-2">
          <select
            className={field}
            value={group}
            aria-label="Breakdown"
            onChange={(e) => {
              choose(e.target.value);
              if (e.target.value === "Cash by month") setMetric("paid");
            }}
          >
            {Object.keys(data.groups).map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <select className={field} disabled={group === "Cash by month"} value={metric} aria-label="Measure" onChange={(e) => setMetric(e.target.value as keyof Figures)}>
            {Object.entries({
              profit: "Gross profit",
              revenue: "Revenue",
              paid: "Net receipts",
              converted: "Jobs won",
              jobs: "Enquiries",
              owed: "Supplier debt",
              atRisk: "At risk",
            }).map(([id, n]) => (
              <option key={id} value={id}>
                {n}
              </option>
            ))}
          </select>
        </div>
        {rows.map(([name, b]) => (
          <div key={name}>
            <div className="flex justify-between gap-2">
              <strong>{name}</strong>
              <span>{["converted", "jobs", "atRisk"].includes(metric) ? b[metric] : formatPence(b[metric])}</span>
            </div>
            <div className="my-1 h-2 rounded-full bg-zinc-100">
              <div style={{ width: (Math.abs(b[metric]) / peak) * 100 + "%" }} className={"h-full rounded-full " + (b[metric] < 0 ? "bg-red-600" : "bg-orange-500")} />
            </div>
            {group !== "Cash by month" && (
              <small>
                {b.jobs} enquiries · {percent(b)} won{" "}
                {group === "Source" && (
                  <>
                    · {formatPence(b.spend)} spent · {b.acquired ? formatPence(Math.round(b.spend / b.acquired)) : "—"} per new customer
                  </>
                )}
              </small>
            )}
          </div>
        ))}
        {!rows.length && <p>No matching real jobs yet.</p>}
        <p className="text-xs text-zinc-500">
          Cash uses receipt dates less refunds. Other totals cover all time. Gross profit uses completed jobs with known figures and recorded costs. Advertising is deducted
          separately.
        </p>
      </div>
      <form
        className={box}
        onSubmit={(e) => {
          const f = values(e);
          void run({ action: "spend", day: f.day, source: f.source, cost: parsePounds(f.amount) });
        }}
      >
        <strong>Daily advertising spend</strong>
        <p className="text-xs">Saving replaces the total for that source and day.</p>
        <div className="flex flex-wrap gap-2">
          <input className={field} name="day" required type="date" defaultValue={today} />
          <input className={field} name="source" required placeholder="Lead source" list="sources" />
          <datalist id="sources">
            {Object.keys(data.groups.Source ?? {}).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </datalist>
          <input className={field} name="amount" type="number" min="0.01" step="0.01" required placeholder="Amount (£)" />
          <button className={primary}>Save spend</button>
        </div>
      </form>
      <div className="grid gap-3 sm:grid-cols-2">
        {[data.risks, data.upcoming].map((list, i) => (
          <div className={box} key={i}>
            <strong>{i ? "Supplier payments and deadlines" : "Jobs at risk"}</strong>
            {list.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {!list.length && <p>None outstanding</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
function Planner({ data, run, regional }: { data: Schedule; run: Run; regional: boolean }) {
  const [day, setDay] = useState(() => ukDay(Date.now())),
    [length, range] = useState(7),
    [selected, select] = useState(""),
    [trade, pick] = useState(data.trades[0]?.id ?? "");
  const current = data.slots.find((s) => s.job === selected);
  const first = length === 31 ? day.slice(0, 8) + "01" : day;
  function step(sign: number) {
    setDay(length === 31 ? addDays(first, sign > 0 ? 32 : -1).slice(0, 8) + "01" : addDays(first, sign * length));
  }
  function card(s: Slot) {
    const c = data.crews.find((c) => c.id === s.crew);
    return (
      <button
        key={s.job}
        type="button"
        draggable={!!s.trade}
        onDragStart={(e) => e.dataTransfer.setData("text/plain", s.job)}
        onClick={() => {
          move("");
          select(s.job);
        }}
        className={"my-1 block w-full truncate rounded-lg border-l-4 p-2 text-left text-xs " + (s.agreed ? "border-teal-600 bg-teal-50" : "border-orange-400 bg-orange-50")}
      >
        <strong>
          {s.time || s.ref} · {s.title}
        </strong>
        <span className="block">
          {s.town} · {s.agreed ? "Booked" : "Proposed"}
        </span>
        <span className="block">{c ? c.name + " · " + c.van : data.trades.find((t) => t.id === s.trade)?.name}</span>
        {s.trade && (
          <span>
            {s.minutes} min + {s.travel} travel
          </span>
        )}
      </button>
    );
  }
  const [drop, move] = useState("");
  const crewOptions = (id: string) => (
    <>
      <option value="">Whole company</option>
      {data.crews
        .filter((c) => c.trade === id)
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} · {c.van}
          </option>
        ))}
    </>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1">
        <button className={button} aria-label="Previous" onClick={() => step(-1)}>
          <ArrowLeft size={16} />
        </button>
        <input
          className={field}
          type="date"
          value={day}
          onChange={(e) => {
            if (e.target.value) setDay(e.target.value);
          }}
        />
        <button className={button} aria-label="Next" onClick={() => step(1)}>
          <ArrowRight size={16} />
        </button>
        {[1, 7, 31].map((n, i) => (
          <button key={n} className={n === length ? primary : button} onClick={() => range(n)}>
            {["Day", "Week", "Month"][i]}
          </button>
        ))}
      </div>
      <p className="text-xs text-zinc-600">Drag a job to propose a new day, or tap to edit. UK arrival times. Green visits are agreed. Orange visits need confirmation.</p>
      <div className="scroll-slim overflow-auto">
        <div className={length === 1 ? box : "grid min-w-[940px] grid-cols-7 gap-1"}>
          {Array.from({ length }, (_, i) => addDays(first, i))
            .filter((d) => length !== 31 || d.slice(0, 7) === first.slice(0, 7))
            .map((d) => (
              <div
                key={d}
                className="min-h-28 rounded-xl bg-white p-2"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  select(e.dataTransfer.getData("text/plain"));
                  move(d);
                }}
              >
                <b className="text-xs">{new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</b>
                {data.holidays
                  .filter((h) => h.first <= d && h.last >= d)
                  .map((h) => (
                    <small className="block text-red-800" key={h.id}>
                      {data.crews.find((c) => c.id === h.crew)?.name || data.trades.find((t) => t.id === h.trade)?.name} away
                    </small>
                  ))}
                {data.slots
                  .filter((s) => s.day === d)
                  .sort((a, b) => a.time.localeCompare(b.time))
                  .map(card)}
              </div>
            ))}
        </div>
      </div>
      <select
        aria-label="Choose job"
        className={field + " w-full"}
        value={selected}
        onChange={(e) => {
          select(e.target.value);
          move("");
        }}
      >
        <option value="">Choose a job or assign an open enquiry</option>
        {data.slots.map((s) => (
          <option key={s.job} value={s.job}>
            {s.ref} · {s.title} · {s.day || s.status}
          </option>
        ))}
      </select>
      {current && (
        <div className={box}>
          <strong>
            {current.title} · {current.ref}
          </strong>
          {!current.trade ? (
            <div>
              {!current.quotes.length && "Waiting for offers"}
              {current.quotes.map((q) => (
                <button
                  key={q.id}
                  className={button}
                  onClick={() => {
                    if (confirm("Award this offer to " + q.name + "? The customer will still need to confirm.")) void run({ action: "assign", job: current.job, quote: q.id });
                  }}
                >
                  Assign {q.name}
                </button>
              ))}
            </div>
          ) : (
            <form
              key={current.job + drop}
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                const f = values(e);
                void run({
                  action: "slot",
                  job: current.job,
                  trade: current.trade,
                  crew: f.crew,
                  day: f.day,
                  time: f.time,
                  minutes: +f.minutes,
                  travel: +f.travel,
                  agree: f.agree === "on",
                }).then((ok) => {
                  if (ok) {
                    setDay(f.day);
                    move("");
                    select("");
                  }
                });
              }}
            >
              <label>
                Crew
                <select name="crew" defaultValue={current.crew} className={field + " block"}>
                  {crewOptions(current.trade)}
                </select>
              </label>
              <label>
                Arrival date
                <input className={field + " block"} type="date" name="day" required defaultValue={drop || current.day || day} />
              </label>
              <label>
                Time
                <input className={field + " block"} name="time" type="time" required defaultValue={current.time || "09:00"} />
              </label>
              <label>
                Work (min)
                <input className={field + " block w-24"} type="number" min="1" max="1440" name="minutes" required defaultValue={current.minutes} />
              </label>
              <label>
                Travel (min)
                <input className={field + " block w-24"} type="number" min="0" name="travel" max="480" required defaultValue={current.travel} />
              </label>
              {!current.agreed && current.day && (
                <label>
                  <input type="checkbox" name="agree" /> Agree to the customer’s proposed time for this trade
                </label>
              )}
              <button className={primary}>Save visit</button>
            </form>
          )}
        </div>
      )}
      <details className={box}>
        <summary className="font-semibold">Unscheduled jobs</summary>
        <div className="grid gap-2 sm:grid-cols-3">{data.slots.filter((s) => !s.day).map(card)}</div>
      </details>
      {!regional && (
        <details className={box}>
          <summary className="font-semibold">Crews, vans and holidays</summary>
          <select className={field} value={trade} onChange={(e) => pick(e.target.value)}>
            {data.trades.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              const f = values(e);
              void run({ action: "crew", trade, ...f });
            }}
          >
            <input name="name" placeholder="Crew or employee" required className={field} />
            <input name="van" placeholder="Van" className={field} />
            <button className={primary}>Add crew</button>
          </form>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              const f = values(e);
              void run({ action: "holiday", trade, ...f });
            }}
          >
            <select className={field} name="crew">
              {crewOptions(trade)}
            </select>
            <input className={field} type="date" name="first" required />
            <input className={field} type="date" name="last" required />
            <button className={primary}>Book leave</button>
          </form>
          {data.holidays
            .filter((h) => h.trade === trade)
            .map((h) => (
              <p key={h.id}>
                {formatIsoDay(h.first)} – {formatIsoDay(h.last)} · {data.crews.find((c) => c.id === h.crew)?.name || "Everyone"}{" "}
                <button className={button} onClick={() => run({ action: "cancelHoliday", id: h.id })}>
                  Cancel leave
                </button>
              </p>
            ))}
        </details>
      )}
    </div>
  );
}
function Finance({ rows, run, admin }: { rows: MoneyRow[]; run: Run; admin: boolean }) {
  const [search, find] = useState("");
  return (
    <div className="space-y-3">
      <input placeholder="Search invoices and jobs" className={field + " w-full"} value={search} onChange={(e) => find(e.target.value)} />
      <p>Refunds require super admin approval. Confirmed refunds reduce cash and margin. Review any supplier payment separately.</p>
      {rows
        .filter((r) => (r.ref + " " + r.title).toLowerCase().includes(search.toLowerCase()))
        .map((r) => (
          <div className={box} key={r.id}>
            <strong>
              {r.ref} · {r.title}
            </strong>
            <p>
              Received {formatPence(r.received)} · Refunded {formatPence(r.refunded)} · Balance {formatPence(r.debt)} · Supplier due {formatPence(r.owed)} · Supplier paid{" "}
              {formatPence(r.paidTrade)}
            </p>
            {r.refunded > 0 && r.paidTrade > 0 && (!r.requests.some((q) => q.status === "succeeded") || r.requests.some((q) => q.status === "succeeded" && !q.reconciliation)) && (
              <p className="bg-amber-50 p-2">Reconcile the paid supplier invoice. No transfer has been reversed.</p>
            )}
            {r.requests.map((q) => (
              <div key={q.id} className="rounded-xl bg-zinc-100 p-3">
                {formatPence(q.amount)} · {q.reason} · <strong>{q.status}</strong> {q.provider}
                {q.reconciliation ? (
                  <p>Supplier review · {q.reconciliation}</p>
                ) : (
                  q.status === "succeeded" &&
                  r.paidTrade > 0 && (
                    <form
                      className="mt-2 flex flex-wrap gap-2"
                      onSubmit={(e) => {
                        const f = values(e);
                        void run({ action: "reconcile", job: r.id, request: q.id, note: f.note });
                      }}
                    >
                      <input className={field} name="note" minLength={3} maxLength={400} placeholder="Supplier review outcome" required />
                      <button className={button}>Record review</button>
                    </form>
                  )
                )}
                {admin && q.status === "requested" && (
                  <div className="mt-2 flex gap-2">
                    <button
                      className={primary}
                      onClick={() => {
                        if (confirm("Send a real Stripe refund of " + formatPence(q.amount) + " for " + r.ref + "?")) void run({ action: "approve", id: q.id });
                      }}
                    >
                      Approve and refund
                    </button>
                    <button className={button} onClick={() => run({ action: "reject", id: q.id })}>
                      Reject
                    </button>
                  </div>
                )}
                {["pending", "uncertain", "sending"].includes(q.status) && (
                  <button className={button} onClick={() => run({ action: "sync", id: q.id })}>
                    Check status
                  </button>
                )}
              </div>
            ))}
            {r.payments.length > 0 && r.refunded < r.received && (
              <details>
                <summary className="cursor-pointer font-medium">Request Stripe refund</summary>
                <form
                  className="mt-2 flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    const f = values(e);
                    void run({ action: "refund", job: r.id, payment: f.payment, reason: f.reason, amount: parsePounds(f.amount) });
                  }}
                >
                  <select name="payment" className={field}>
                    {r.payments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {formatPence(p.amount)} · {p.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                  <input className={field} name="amount" type="number" step="0.01" min="0.01" required placeholder="Full or partial (£)" />
                  <input name="reason" required className={field} placeholder="Reason" />
                  <button className={primary}>Request approval</button>
                </form>
              </details>
            )}
          </div>
        ))}
    </div>
  );
}
export function OperationsPanel({ staff = false }: { staff?: boolean }) {
  const [open, show] = useState(false),
    [data, set] = useState<Operations>(),
    [busy, lock] = useState(false),
    [view, choose] = useState("");
  const url = staff ? "/api/staff/operations" : "/api/admin/operations";
  const run = async (body?: Record<string, unknown>) => {
    if (busy) return false;
    lock(true);
    try {
      set(await api<Operations>(url, { body }));
      if (body) toast.success("Saved");
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      try {
        set(await api<Operations>(url));
      } catch {
        set(undefined);
      }
      return false;
    } finally {
      lock(false);
    }
  };
  const tabs = [data?.stats && "Dashboard", data?.calendar && "Schedule", data?.money && "Finance", data?.checks && "Checks", data?.audit && "Staff & activity"].filter(
    Boolean,
  ) as string[];
  const tab = tabs.includes(view) ? view : tabs[0];
  return (
    <>
      <button
        type="button"
        aria-label="Operations"
        data-testid="operations"
        onClick={() => {
          show(true);
          void run();
        }}
        className={staff ? primary : "grid size-8 shrink-0 place-items-center rounded-full hover:bg-orange-100"}
      >
        {staff ? "Open workspace" : <ChartNoAxesCombined size={19} />}
      </button>
      <Dialog open={open} onOpenChange={show} title="Operations" className="sm:max-w-6xl">
        <section className="scroll-slim h-[88dvh] overflow-y-auto bg-zinc-50 px-4 py-5 text-sm text-zinc-900 sm:px-7">
          <header className="mb-5 flex items-center gap-3">
            <CalendarDays className="text-orange-600" />
            <h2 className="text-xl font-bold">Operations</h2>
            <button className={button} onClick={() => run()} disabled={busy}>
              {busy ? "Loading…" : "Refresh"}
            </button>
          </header>
          <nav className="mb-5 flex flex-wrap gap-2">
            {tabs.map((t) => (
              <button className={tab === t ? primary : button} key={t} onClick={() => choose(t)}>
                {t}
              </button>
            ))}
          </nav>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            {tab === "Dashboard" && data?.stats && <Stats data={data.stats} run={run} />}
            {tab === "Schedule" && data?.calendar && <Planner data={data.calendar} run={run} regional={data.role === "regional"} />}
            {tab === "Finance" && data?.money && <Finance rows={data.money} run={run} admin={!staff} />}
            {tab === "Checks" && data && (
              <>
                <p>Check the linked business before deciding. ID and insurance documents require the owner’s review.</p>
                <details className={box}>
                  <summary className="cursor-pointer font-semibold">Trade qualifications · private register</summary>
                  <p>Check with the issuing body first. These records stay private. They do not give a public verification badge.</p>
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      const f = values(e);
                      void run({ action: "qualification", ...f, passed: f.passed === "yes" });
                    }}
                  >
                    <select name="trade" aria-label="Tradesperson" required className={field}>
                      {data.directory?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <input className={field} name="name" required placeholder="Qualification" />
                    <input className={field} name="reference" required placeholder="Register reference" />
                    <label>
                      Expiry <input className={field} type="date" name="expiry" required />
                    </label>
                    <select name="passed" aria-label="Decision" required className={field}>
                      <option value="">Select decision</option>
                      <option value="yes">Verified</option>
                      <option value="no">Declined</option>
                    </select>
                    <button className={primary}>Record check</button>
                  </form>
                  {data.qualifications?.map((q, i) => (
                    <p key={i}>
                      {data.directory?.find((t) => t.id === q.trade)?.name} · {q.name} · {q.reference} · {q.passed ? (q.expired ? "Expired" : "Verified") : "Declined"} · {q.expiry}{" "}
                      · {q.reviewer} · {new Date(q.at).toLocaleDateString("en-GB")}
                    </p>
                  ))}
                </details>
                {data?.checks?.map((c) => (
                  <div key={c.id + c.kind} className={box}>
                    {c.name} · {c.kind}{" "}
                    {c.url ? (
                      <>
                        <a href={c.url} target="_blank" rel="noopener noreferrer" className="underline">
                          Check listing
                        </a>{" "}
                        <button className={primary} onClick={() => run({ action: "verify", trade: c.id, kind: c.kind, seen: c.seen, yes: true })}>
                          Approve
                        </button>{" "}
                        <button className={button} onClick={() => run({ action: "verify", trade: c.id, kind: c.kind, seen: c.seen, yes: false })}>
                          Request replacement
                        </button>
                      </>
                    ) : (
                      " · Owner review"
                    )}
                  </div>
                ))}
              </>
            )}
            {tab === "Staff & activity" && (
              <>
                <Support manage />
                {data?.audit?.map((a, i) => (
                  <div key={i} className={box}>
                    <strong>
                      {a.actor} · {a.activity}
                    </strong>{" "}
                    · {a.subject} · {new Date(a.at).toLocaleString("en-GB")}
                    <p className="break-all text-xs">{a.detail}</p>
                  </div>
                ))}
              </>
            )}
          </fieldset>
        </section>
      </Dialog>
    </>
  );
}
