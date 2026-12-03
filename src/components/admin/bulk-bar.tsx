"use client";

import { Archive, Pause, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { bulkPlan, type BulkAction } from "@/lib/bulk";
import { api, errorMessage } from "@/lib/client/api";
import { plural } from "@/lib/format";
import type { AdminJob } from "@/lib/types";
import { Button } from "../ui/button";
import { ConfirmDialog } from "../ui/dialog";

const DONE: Record<BulkAction, string> = { open: "opened", paused: "paused", archived: "archived", delete: "deleted" };

/** What can be done to the jobs ticked in the list. Each goes to the server on its own, through the same rules as one changed by hand. */
export function BulkBar({ jobs, refresh, onDone }: { jobs: AdminJob[]; refresh: () => unknown; /** Given the jobs that are still to be dealt with, to stay ticked. */ onDone: (left: string[]) => void }) {
  const [busy, setBusy] = useState<BulkAction | null>(null);
  // The jobs as they were listed when the question was asked: only those are ever deleted.
  const [asking, setAsking] = useState<AdminJob[] | null>(null);
  const { agreed } = bulkPlan(jobs, "delete");

  const run = async (action: BulkAction, go: AdminJob[]) => {
    setBusy(action);
    const failed: { job: AdminJob; why: string }[] = [];
    for (const job of go) {
      try {
        if (action === "delete") await api(`/api/admin/jobs/${job.id}`, { method: "DELETE" });
        else await api(`/api/admin/jobs/${job.id}/move`, { body: { to: action } });
      } catch (error) {
        failed.push({ job, why: errorMessage(error) });
      }
    }
    await refresh();
    setBusy(null);
    setAsking(null);
    if (go.length > failed.length) toast.success(`${plural(go.length - failed.length, "job")} ${DONE[action]}`);
    if (failed.length > 0) toast.error(`${failed.map((f) => f.job.ref).join(", ")} couldn't be ${DONE[action]}. ${failed[0].why}`);
    onDone([...failed.map((f) => f.job.id), ...jobs.filter((job) => !go.includes(job)).map((job) => job.id)]);
  };

  const button = (action: Exclude<BulkAction, "delete">, label: string, icon: React.ReactNode) => {
    const { go } = bulkPlan(jobs, action);
    return (
      <Button variant="secondary" size="sm" className="h-10" disabled={busy !== null || go.length === 0} loading={busy === action} onClick={() => void run(action, go)} data-testid={`bulk-${action}`}>
        {icon}
        {label}
        {go.length > 0 && <span className="tabular-nums text-zinc-500">{go.length}</span>}
      </Button>
    );
  };

  return (
    <div data-testid="bulk-bar">
      <div className="grid grid-cols-2 gap-2">
        {button("open", "Open", <Play className="size-4" />)}
        {button("paused", "Pause", <Pause className="size-4" />)}
        {button("archived", "Archive", <Archive className="size-4" />)}
        <Button variant="danger-ghost" size="sm" className="h-10" disabled={busy !== null || bulkPlan(jobs, "delete").go.length === 0} onClick={() => setAsking(bulkPlan(jobs, "delete").go)} data-testid="bulk-delete">
          <Trash2 className="size-4" />
          Delete
        </Button>
      </div>
      {agreed.length > 0 && (
        <p className="mt-2 text-[12px] leading-relaxed text-amber-800" data-testid="bulk-skipped">
          {agreed.map((job) => job.ref).join(", ")} {agreed.length === 1 ? "has" : "have"} an accepted price, so {agreed.length === 1 ? "it's" : "they're"} left out. Open {agreed.length === 1 ? "it" : "each one"} to change it.
        </p>
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && busy === null && setAsking(null)}
        title={`Delete ${plural(asking?.length ?? 0, "job")}?`}
        body={
          <>
            <p>These jobs, their photos and their prices will be deleted for good. To keep them but take them off the map, archive them instead.</p>
            <ul className="scroll-slim mt-3 max-h-[40dvh] space-y-1 overflow-y-auto rounded-xl bg-zinc-100 p-3 text-[13px] text-zinc-900" data-testid="bulk-delete-list">
              {asking?.map((job) => (
                <li key={job.id}>
                  <strong className="font-semibold">{job.ref}</strong> {job.title}
                  {job.customer.name && <span className="text-zinc-500"> · {job.customer.name}</span>}
                </li>
              ))}
            </ul>
          </>
        }
        confirmLabel={`Delete ${plural(asking?.length ?? 0, "job")}`}
        loading={busy === "delete"}
        onConfirm={() => asking && void run("delete", asking)}
      />
    </div>
  );
}
