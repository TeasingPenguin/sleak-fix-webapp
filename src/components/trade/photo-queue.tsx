import { useEffect, useState } from "react";
import { deliver, discard, drafts } from "@/lib/client/offline-work";
import { toast } from "sonner";
export function PhotoQueue({ base, refresh }: { base: string; refresh: () => unknown }) {
  const [items, set] = useState<Awaited<ReturnType<typeof drafts>>>([]);
  useEffect(() => {
    let alive = true;
    async function load(sync = false) {
      try {
        const rows = await drafts(base);
        if (!alive) return;
        set(rows);
        if (sync)
          for (const row of rows)
            if (alive && !row.error && (await deliver(base, row).catch(() => false))) {
              toast.success("Work photo sent");
              await refresh();
            }
      } catch {
        /* Private browsing may disable storage. Direct uploads still work. */
      }
    }
    const sync = () => void load(true),
      update = () => void load();
    sync();
    const timer = setInterval(sync, 30000);
    window.addEventListener("online", sync);
    window.addEventListener("work-queue", update);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", sync);
      window.removeEventListener("work-queue", update);
    };
  }, [base, refresh]);
  if (!items.length) return null;
  return (
    <details data-testid="photo-queue" className="fixed bottom-16 left-3 z-[100] max-h-60 max-w-[90vw] overflow-auto rounded-xl bg-amber-50 p-3 text-sm text-amber-950 shadow-lg">
      <summary className="cursor-pointer">{items.length} work photo(s) waiting to send</summary>
      {items.map((d) => (
        <div key={d.id} className="mt-2 border-t pt-2">
          {d.phase} · {d.job.slice(-6)} · {d.error || "Saved on this device"}{" "}
          <button
            className="underline"
            onClick={() =>
              void deliver(base, d)
                .then((ok) => (ok ? refresh() : toast.info("Still waiting for a connection")))
                .catch((e) => toast.error(e.message))
            }
          >
            Retry
          </button>{" "}
          <button
            className="underline"
            onClick={() => {
              if (confirm("Discard this unsent photo?")) void discard(d.id);
            }}
          >
            Discard
          </button>
        </div>
      ))}
    </details>
  );
}
