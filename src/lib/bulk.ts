import { movableOf } from "./movable";
import { checkMove } from "./stages";
import type { AdminJob } from "./types";

export type BulkAction = "open" | "paused" | "archived" | "delete";

/**
 * Which of the jobs picked an action can be done to. Never one with an accepted
 * price: opening or pausing it would throw the agreement away, and that has to
 * be decided one job at a time, with the job open.
 */
export function bulkPlan(jobs: AdminJob[], action: BulkAction): { go: AdminJob[]; agreed: AdminJob[] } {
  const agreed = jobs.filter((job) => movableOf(job).hasWinner);
  const free = jobs.filter((job) => !agreed.includes(job));
  return { go: action === "delete" ? free : free.filter((job) => checkMove(movableOf(job), action).kind === "ok"), agreed };
}
