import { ShieldCheck } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { CANCEL_STEPS } from "@/lib/terms";

const DOT = { before: "bg-emerald-600", during: "bg-amber-500", done: "bg-zinc-900" } as const;

/** How cancelling works, at a glance: shown beside prices, above the boxes, and once a price is accepted. */
export function CancelSteps({ className }: { className?: string }) {
  return (
    <section aria-label="Your cancellation options" className={cn("rounded-2xl bg-emerald-50 p-4 ring-1 ring-inset ring-emerald-300", className)} data-testid="cancel-steps">
      <p className="flex items-center gap-2 text-[15px] font-semibold text-emerald-950">
        <ShieldCheck className="size-4.5 shrink-0 text-emerald-700" />
        Accepting doesn&apos;t lock you in
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-emerald-900">You can change your mind after accepting a price. Just tell {BRAND.name}. Work that has been done must be paid for.</p>
      <ol className="mt-3 space-y-2.5">
        {CANCEL_STEPS.map((step) => (
          <li key={step.id} className="flex gap-2.5 rounded-xl bg-white p-3 ring-1 ring-inset ring-emerald-200">
            <span aria-hidden="true" className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", DOT[step.id])} />
            <div className="min-w-0">
              <p className="text-[12.5px] text-zinc-600">{step.when}</p>
              <p className="text-[14.5px] font-semibold text-zinc-900">{step.what}</p>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-600">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
