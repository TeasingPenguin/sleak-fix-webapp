import type { StageTab } from "@/components/shell/map-stage";

/** A tradesman's three lists: everything they could price, everything they have priced, and the jobs that are theirs. */
export const TRADE_TABS: StageTab[] = [
  {
    id: "open",
    label: "Jobs",
    filter: (job) => job.status === "open",
    empty: { title: "No jobs right now", body: "New jobs appear here and on the map as soon as they're posted. Check back soon." },
  },
  {
    id: "mine",
    everyTrade: true,
    label: "My prices",
    filter: (job) => job.role === "tradesman" && job.myQuote !== null && job.myQuote.status !== "withdrawn",
    empty: { title: "You haven't priced anything yet", body: "Open a job from the map and send your best price. It will show up here." },
  },
  {
    id: "work",
    everyTrade: true,
    label: "My work",
    filter: (job) => job.role === "tradesman" && job.won,
    empty: { title: "No jobs of yours yet", body: "When one of your prices is accepted the job moves here, with the address and what to do next." },
  },
];
