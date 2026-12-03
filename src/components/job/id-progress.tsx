import { cn } from "@/lib/cn";

/**
 * How many of the two ID pictures are in: two bars that go from grey to green
 * as each arrives, and "1 of 2" in words beside them.
 */
export function IdProgress({ count, className }: { count: number; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5", className)} data-testid="id-progress" data-sent={count} role="img" aria-label={`${count} of 2 sent`}>
      <span className="flex gap-1" aria-hidden="true">
        {[1, 2].map((n) => (
          <span key={n} className={cn("h-1.5 w-5 rounded-full transition-colors duration-300", count >= n ? "bg-emerald-500" : "bg-zinc-200")} />
        ))}
      </span>
      <span className={cn("text-[12px] font-semibold tabular-nums", count > 0 ? "text-emerald-700" : "text-zinc-400")}>{count} of 2</span>
    </span>
  );
}
