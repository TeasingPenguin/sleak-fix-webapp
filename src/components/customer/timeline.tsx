import { Check } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { isWonStatus } from "@/lib/categories";
import { cn } from "@/lib/cn";
import { formatDay, formatPence } from "@/lib/format";
import type { CustomerJob } from "@/lib/types";

type Step = { title: string; body: string; state: "done" | "current" | "todo" };

/** The stages a job goes through, from the customer's side of things. */
export function stepsFor(job: CustomerJob): Step[] {
  const matched = isWonStatus(job.status);
  const underWay = job.status === "in_progress";
  const complete = job.status === "completed";
  const paused = job.status === "paused" || job.status === "archived";
  const pricing: Step["state"] = matched ? "done" : paused ? "todo" : "current";
  const choices = job.options.length;
  const agreed = job.agreed?.pricePence != null ? formatPence(job.agreed.pricePence) : null;
  return [
    { title: "Job received", body: `Sent ${formatDay(job.createdAt)}. Reference ${job.ref}.`, state: "done" },
    {
      title: paused ? "Being checked over" : "On the map",
      body: paused ? `${BRAND.name} is having a look before it goes out to tradesmen.` : "Local tradesmen we trust can now see your photos and description.",
      state: paused ? "current" : "done",
    },
    {
      title: "Prices coming in",
      body: matched
        ? agreed
          ? job.agreed?.by === "customer"
            ? `You accepted ${agreed}.`
            : `${agreed} agreed.`
          : `${job.quoteCount} ${job.quoteCount === 1 ? "price was" : "prices were"} compared.`
        : choices > 0
          ? `${choices} ${choices === 1 ? "price is" : "prices are"} in. Accept ${choices === 1 ? "it" : "the one that suits you"}, or wait for more.`
          : job.quoteCount > 0
            ? `${job.quoteCount} ${job.quoteCount === 1 ? "price is" : "prices are"} in so far. We'll be in touch once we've compared them.`
            : job.pricesShown && !paused
              ? "Prices show here as tradesmen send them, for you to choose from."
              : "We'll collect prices and come back to you with the best one.",
      state: pricing,
    },
    {
      title: matched && job.awardedTo ? `Matched with ${job.awardedTo}` : "Tradesman matched",
      body:
        underWay || complete
          ? "They've confirmed they're doing the job."
          : matched
            ? "We've asked them to confirm. Then we book the date with you both."
            : job.pricesShown
              ? "Accept a price and we ask that tradesman to confirm."
              : "We pick the right person for the job and confirm the date with you.",
      state: complete || underWay ? "done" : matched ? "current" : "todo",
    },
    {
      title: underWay ? "Work booked in" : "Job done",
      body: complete ? "All finished. Thank you for using us." : underWay ? "Your tradesman is booked in or already on the job. We'll tell you when it's finished." : "Sorted.",
      state: complete ? "done" : underWay ? "current" : "todo",
    },
  ];
}

export function Timeline({ job, className }: { job: CustomerJob; className?: string }) {
  const steps = stepsFor(job);
  return (
    <ol className={cn("relative", className)} data-testid="timeline">
      {steps.map((step, index) => (
        <li key={step.title} className="relative flex gap-3.5 pb-5 last:pb-0" data-state={step.state}>
          {index < steps.length - 1 && <span className={cn("absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-0.5 rounded-full", step.state === "done" ? "bg-emerald-500" : "bg-zinc-200")} aria-hidden="true" />}
          <span
            className={cn(
              "relative z-10 grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold",
              step.state === "done" && "bg-emerald-500 text-white",
              step.state === "current" && "bg-brand-500 text-brand-950",
              step.state === "todo" && "bg-zinc-100 text-zinc-400 ring-1 ring-inset ring-zinc-200",
            )}
          >
            {step.state === "current" && <span className="absolute inset-0 animate-pulse-ring rounded-full bg-brand-400" aria-hidden="true" />}
            <span className="relative">{step.state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}</span>
          </span>
          <div className="min-w-0 pt-0.5">
            <p className={cn("text-[14.5px] font-semibold leading-snug", step.state === "todo" ? "text-zinc-400" : "text-zinc-900")}>{step.title}</p>
            <p className={cn("mt-0.5 text-[13px] leading-relaxed", step.state === "todo" ? "text-zinc-400" : "text-zinc-600")}>{step.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
