"use client";

import { BriefcaseBusiness, UserRound } from "lucide-react";
import { useMemo } from "react";
import { plural, timeAgo } from "@/lib/format";
import { matchPeople } from "@/lib/people";
import type { CustomerRecord, JobsOf } from "@/lib/person-jobs";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { FindBar, useFind } from "./find-bar";
import { KIND_COLOR } from "./people-finder";

/** Everybody who has had a job with us, each once, however many jobs they have sent. */
export function CustomersTab({ customers, now, onJobs }: { customers: CustomerRecord[]; now: number; onJobs: (of: JobsOf) => void }) {
  const people = useMemo(() => customers.map((customer) => customer.person), [customers]);
  const find = useFind(people, "customer");
  const shown = useMemo(() => {
    const byId = new Map(customers.map((customer) => [customer.id, customer]));
    return matchPeople(people, find.filter).flatMap((person) => byId.get(person.id) ?? []);
  }, [customers, people, find.filter]);

  if (customers.length === 0) return <p className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-[13.5px] text-zinc-500">No customers yet. They appear here once they have a job.</p>;

  return (
    <>
      <p className="px-1 text-[13px] leading-relaxed text-zinc-600">Everybody with a job, past or present. Jobs with the same account, mobile or email are kept together.</p>
      <FindBar find={find} label="Search customers" placeholder="Name, number, email, postcode or job" count={shown.length} />
      {shown.length === 0 && <p className="rounded-2xl border border-dashed border-zinc-300 px-4 py-8 text-center text-[13.5px] text-zinc-500">No customers match. Try fewer letters or another area.</p>}
      <ul className="space-y-3">
        {shown.map((customer) => (
          <li key={customer.id} className="rounded-2xl bg-white p-4 ring-1 ring-inset ring-zinc-200" data-testid="customer-card">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: KIND_COLOR.customer }} aria-hidden="true">
                <UserRound className="size-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14.5px] font-semibold text-zinc-900">{customer.name}</p>
                {customer.otherNames.length > 0 && <p className="text-[12.5px] text-amber-800">Also named {customer.otherNames.join(", ")}</p>}
                <p className="break-words text-[12.5px] text-zinc-500">{[customer.phone, customer.email].filter(Boolean).join(" · ") || "No contact details"}</p>
              </div>
              {customer.hasAccount && <Badge tone="blue">Account</Badge>}
            </div>
            <p className="mt-2 text-[12px] text-zinc-500">{[customer.person.towns.join(", "), plural(customer.jobs.length, "job"), `last sent ${timeAgo(customer.jobs[0].createdAt, now)}`].filter(Boolean).join(" · ")}</p>
            <Button variant="secondary" size="sm" className="mt-3 h-10 w-full" onClick={() => onJobs({ kind: "customer", id: customer.id })} data-testid="person-jobs">
              <BriefcaseBusiness className="size-4" />
              See jobs
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
