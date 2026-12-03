import { phoneDigits } from "./format";
import { customerPerson, plain, townKey, type Person } from "./people";
import type { AdminJob, TradesmanDTO } from "./types";

/**
 * Everything the admin's jobs say about one tradesman or one customer. Like
 * `people.ts`, it works only on what the admin's screen was already sent.
 */

export type CustomerRecord = {
  /** The id of their first job, which stays the same as they send more. */
  id: string;
  name: string;
  /** Other names given with the same account, mobile or email. Never hidden: it may be somebody else. */
  otherNames: string[];
  phone: string;
  email: string;
  hasAccount: boolean;
  /** Newest first, archived ones too. */
  jobs: AdminJob[];
  person: Person;
};

const newestFirst = (a: AdminJob, b: AdminJob) => b.createdAt - a.createdAt || b.ref.localeCompare(a.ref);

/**
 * Jobs put together by who sent them. Two are the same customer when they
 * share an account, a mobile or an email. A name alone is never enough: there
 * are a lot of John Smiths. Example customers are kept apart from real ones.
 */
export function customersFrom(jobs: AdminJob[]): CustomerRecord[] {
  const groups: { marks: Set<string>; jobs: AdminJob[] }[] = [];
  for (const job of jobs) {
    const side = job.isDemo ? "demo" : "real";
    const phone = phoneDigits(job.customer.phone);
    const email = job.customer.email.trim().toLowerCase();
    const marks = [job.customerAccountId && `a:${job.customerAccountId}`, phone && `p:${phone}`, email && `e:${email}`].filter(Boolean).map((mark) => `${side}:${mark}`);
    const same = groups.filter((group) => marks.some((mark) => group.marks.has(mark)));
    const into = same[0] ?? { marks: new Set<string>(), jobs: [] };
    if (same.length === 0) groups.push(into);
    // This job can be what shows that two groups were one customer all along.
    for (const other of same.slice(1)) {
      for (const mark of other.marks) into.marks.add(mark);
      into.jobs.push(...other.jobs);
      groups.splice(groups.indexOf(other), 1);
    }
    for (const mark of marks) into.marks.add(mark);
    into.jobs.push(job);
  }

  return groups.map((group) => {
    const sent = [...group.jobs].sort(newestFirst);
    const first = sent[sent.length - 1];
    const names = new Map<string, string>();
    for (const job of sent) {
      const name = job.customer.name.trim();
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
    const [name = "Customer with no name", ...otherNames] = names.values();
    const towns = new Map<string, string>();
    for (const job of sent) if (job.town && !towns.has(townKey(job.town))) towns.set(townKey(job.town), job.town);
    const each = sent.map(customerPerson);
    return {
      id: first.id,
      name,
      otherNames,
      phone: sent.find((job) => job.customer.phone)?.customer.phone ?? "",
      email: sent.find((job) => job.customer.email)?.customer.email ?? "",
      hasAccount: sent.some((job) => job.customerAccountId !== null),
      jobs: sent,
      person: { ...each[0], key: `c:${first.id}`, id: first.id, name, towns: [...towns.values()], trades: [...new Set(sent.map((job) => job.category))], text: plain(each.map((p) => p.text).join(" ")) },
    };
  });
}

/** Whose jobs are being looked at. A customer is known by any job of theirs. */
export type JobsOf = { kind: "tradesman" | "customer"; id: string };

export type JobGroup = { id: "theirs" | "priced" | "open"; label: string; empty: string; jobs: AdminJob[] };

/** A tradesman's jobs, what else they have priced, and what is open for them to price. */
export function tradesmanGroups(t: Pick<TradesmanDTO, "id" | "trades">, jobs: AdminJob[]): JobGroup[] {
  const priced = (job: AdminJob) => job.quotes.some((quote) => quote.status !== "withdrawn" && quote.tradesman?.id === t.id);
  const won = (job: AdminJob) => job.quotes.some((quote) => quote.id === job.awardedQuoteId && quote.tradesman?.id === t.id);
  const sorted = [...jobs].sort(newestFirst);
  return [
    { id: "theirs", label: "Their jobs", empty: "They haven't been given a job yet.", jobs: sorted.filter(won) },
    { id: "priced", label: "Priced", empty: "No other jobs have a price from them.", jobs: sorted.filter((job) => priced(job) && !won(job)) },
    {
      id: "open",
      label: "Open in their trade",
      empty: t.trades.length === 0 ? "They have no trades on their profile yet." : "No open jobs in their trades are waiting for their price.",
      jobs: sorted.filter((job) => job.status === "open" && t.trades.includes(job.category) && !priced(job)),
    },
  ];
}
