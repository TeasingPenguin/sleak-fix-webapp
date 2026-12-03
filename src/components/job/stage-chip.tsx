import { cn } from "@/lib/cn";
import { STAGES, type StageId } from "@/lib/stages";

/** Where a job is on the board, as a coloured chip. The admin's version of the status chip: it knows about Paid. */
export function StageChip({ stage, className }: { stage: StageId; className?: string }) {
  const s = STAGES[stage];
  return (
    <span
      data-stage={stage}
      className={cn("inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium leading-none", className)}
      style={{ backgroundColor: s.tint, color: s.color }}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: s.color }} aria-hidden="true" />
      {s.label}
    </span>
  );
}
