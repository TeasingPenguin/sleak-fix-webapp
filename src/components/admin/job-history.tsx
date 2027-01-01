"use client";

import { useEffect, useState } from "react";
import { MessagesSquare } from "lucide-react";
import { api } from "@/lib/client/api";
import type { HistoryPage } from "@/lib/inbox";

// Keep the newest lines in sight when an admin opens a job. Older pages are
// read separately so a long-running job never fills the general inbox feed.
export function JobHistory({ id }: { id: string }) {
  const url = "/api/admin/inbox?history=" + encodeURIComponent(id);
  const [page, setPage] = useState<HistoryPage>();
  const [failed, fail] = useState(false);
  const [busy, load] = useState(false);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    let active = true,
      serial = 0;
    async function refresh() {
      const version = ++serial;
      try {
        const fresh = await api<HistoryPage>(url);
        if (!active || version !== serial) return;
        fail(false);
        setPage((prev) => {
          if (!prev || !expanded) return fresh;
          const last = fresh.entries.at(-1);
          if (!last || !prev.entries.some((e) => e.id === last.id)) return fresh;
          const older = prev.entries.filter((e) => e.id < last.id);
          return older.length ? { entries: [...fresh.entries, ...older], before: prev.before } : fresh;
        });
      } catch {
        if (active && version === serial) {
          fail(true);
          setPage(undefined);
        }
      }
    }
    void refresh();
    window.addEventListener("sf-rooms", refresh);
    return () => {
      active = false;
      window.removeEventListener("sf-rooms", refresh);
    };
  }, [url, expanded]);
  const older = async () => {
    if (!page?.before || busy) return;
    load(true);
    try {
      const more = await api<HistoryPage>(url + "&before=" + page.before);
      setPage((prev) => (prev?.before === page.before ? { entries: [...prev.entries, ...more.entries], before: more.before } : prev));
      fail(false);
    } catch {
      fail(true);
    } finally {
      load(false);
    }
  };
  if (failed && !page) return <p className="mt-2 text-xs text-amber-800">Chat history unavailable. Retrying…</p>;
  if (!page?.entries.length) return null;
  const preview = page.entries.find((e) => !e.system) ?? page.entries[0];
  return (
    <section className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50 text-sm" data-testid="admin-chat-history">
      <button type="button" onClick={() => expand(!expanded)} aria-expanded={expanded} className="flex w-full items-center gap-2 p-3 text-left font-semibold">
        <MessagesSquare className="size-4 shrink-0 text-orange-600" />
        Customer and trade chat<span className="ml-auto text-xs text-orange-800">{expanded ? "Hide" : "View history"}</span>
      </button>
      {expanded ? (
        <div className="scroll-slim max-h-80 overflow-y-auto px-3 pb-3">
          <p className="mb-2 text-xs text-zinc-500">Newest first · All offers and survey requests</p>
          {page.entries.map((m) => (
            <article key={m.id} className="border-t border-zinc-200 py-2">
              <div className="text-xs text-zinc-600">
                <strong>{m.author}</strong>
                {m.author !== m.trade && " · " + m.trade} · {new Date(m.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}
              </div>
              {m.previousCustomer && <strong className="text-xs">Previous customer account · </strong>}
              {m.blocked && <strong className="text-xs text-red-700">Blocked before delivery · </strong>}
              <span className="whitespace-pre-wrap wrap-anywhere">{m.body}</span>
            </article>
          ))}
          {failed && <p className="text-xs text-red-700">Couldn’t load older messages. Please retry.</p>}
          {page.before && (
            <button type="button" className="w-full rounded-lg bg-white p-2 text-sm font-semibold" disabled={busy} onClick={older}>
              Load older messages
            </button>
          )}
        </div>
      ) : (
        <p className="truncate px-3 pb-3 text-xs text-zinc-600">
          {preview.blocked ? "Blocked · " : ""}
          {preview.author} · {preview.body}
        </p>
      )}
    </section>
  );
}
