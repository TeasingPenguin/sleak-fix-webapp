import { cn } from "@/lib/cn";
import { STAGES, type StageId } from "@/lib/stages";

/**
 * A job's stage as a small dot, the same on the board and the map: lit from
 * the top left, with a highlight that very slowly comes and goes. Only the
 * highlight's opacity moves, so a map full of them costs next to nothing.
 * (`globals.css` stills it for anybody who has asked for less movement.)
 */
export function StageDot({ stage, className }: { stage: StageId; className?: string }) {
  const { color, glow } = STAGES[stage];
  return (
    <span data-testid="stage-dot" data-stage={stage} aria-hidden="true" className={cn("relative block shrink-0 overflow-hidden rounded-full", className)} style={{ backgroundImage: `linear-gradient(135deg, ${glow}, ${color})` }}>
      <span className="absolute inset-0 animate-stage-glow rounded-full" style={{ backgroundImage: "radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.4), transparent 75%)" }} />
    </span>
  );
}
