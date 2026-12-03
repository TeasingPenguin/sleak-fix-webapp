"use client";

import { Map as MapIcon } from "lucide-react";
import { useState } from "react";
import { StatusChip } from "@/components/job/job-meta";
import { JobRow } from "@/components/shell/job-list";
import { plural } from "@/lib/format";
import { tradesmanGroups, type CustomerRecord, type JobGroup, type JobsOf } from "@/lib/person-jobs";
import type { AdminJob, TradesmanDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { Segmented } from "../ui/segmented";

type Props = {
  tradesmen: TradesmanDTO[];
  customers: CustomerRecord[];
  jobs: AdminJob[];
  now: number;
  onOpenJob: (id: string) => void;
  onShowJobs: (title: string, ids: string[]) => void;
};

/** One tradesman's or customer's jobs, as a list, with a button to see the same ones on the map. */
export function PersonJobsDialog({ of, onClose, ...props }: Props & { of: JobsOf | null; onClose: () => void }) {
  return (
    <Dialog open={of !== null} onOpenChange={(open) => !open && onClose()} title="Their jobs" className="sm:max-w-lg">
      {of && <Jobs key={`${of.kind}:${of.id}`} of={of} {...props} />}
    </Dialog>
  );
}

function Jobs({ of, tradesmen, customers, jobs, now, onOpenJob, onShowJobs }: Props & { of: JobsOf }) {
  const [groupId, setGroupId] = useState<JobGroup["id"]>("theirs");
  const tradesman = of.kind === "tradesman" ? tradesmen.find((t) => t.id === of.id) : undefined;
  const customer = of.kind === "customer" ? customers.find((c) => c.jobs.some((job) => job.id === of.id)) : undefined;
  const name = tradesman ? tradesman.businessName || tradesman.name : (customer?.name ?? "");
  const groups: JobGroup[] = tradesman ? tradesmanGroups(tradesman, jobs) : [{ id: "theirs", label: "Their jobs", empty: "Their jobs have been deleted.", jobs: customer?.jobs ?? [] }];
  const group = groups.find((g) => g.id === groupId) ?? groups[0];
  const about = tradesman ? [tradesman.name, tradesman.phone, tradesman.town] : [customer?.phone, customer?.email, customer?.person.towns.join(", ")];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="person-jobs-dialog">
      <DialogHeader title={name || "Their jobs"} subtitle={about.filter(Boolean).join(" · ")} />
      {groups.length > 1 && (
        <div className="shrink-0 px-3 pt-3">
          <Segmented<JobGroup["id"]>
            label="Which jobs"
            value={group.id}
            onChange={setGroupId}
            size="sm"
            className="flex w-full"
            itemClassName="px-1.5 text-[12px]"
            options={groups.map((g) => ({ value: g.id, label: g.label, count: g.jobs.length }))}
          />
        </div>
      )}
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {group.jobs.length === 0 ? (
          <p className="px-6 py-12 text-center text-[13.5px] text-zinc-500">{group.empty}</p>
        ) : (
          <ul className="space-y-1 p-2">
            {group.jobs.map((job) => (
              <li key={job.id}>
                <div className="px-2 pt-2">
                  <StatusChip status={job.status} />
                </div>
                <ul>
                  <JobRow job={job} now={now} selected={false} hovered={false} onHover={() => undefined} onSelect={() => onOpenJob(job.id)} />
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
      {group.jobs.length > 0 && (
        <div className="shrink-0 border-t border-zinc-100 p-3 pb-safe">
          <Button
            variant="primary"
            className="w-full"
            data-testid="person-jobs-map"
            onClick={() =>
              onShowJobs(
                `${name} · ${group.label.toLowerCase()}`,
                group.jobs.map((job) => job.id),
              )
            }
          >
            <MapIcon className="size-4" />
            Show {group.jobs.length === 1 ? "this job" : `these ${plural(group.jobs.length, "job")}`} on the map
          </Button>
        </div>
      )}
    </div>
  );
}
