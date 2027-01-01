import type { JobStatus } from "./categories";

/**
 * The stages a job passes through on the admin's board, left to right.
 *
 * A stage is the job's status with two additions: a completed job whose
 * tradesman has been paid counts as "paid", and a completed job the business
 * did itself counts as "internal" (nobody to pay, so it never reaches Paid). Nothing stores a stage; it is
 * always worked out from the job and its invoice, here, so the board, the
 * sheet and the server can never disagree about where a job sits.
 */
export const STAGE_IDS = ["paused", "open", "awarded", "in_progress", "completed", "paid", "internal", "archived"] as const;
export type StageId = (typeof STAGE_IDS)[number];

/** The columns of the board. Archived jobs are kept off it unless asked for. */
export const BOARD_STAGE_IDS = ["paused", "open", "awarded", "in_progress", "completed", "paid", "internal"] as const satisfies readonly StageId[];

export type Stage = {
  id: StageId;
  label: string;
  /** One line under the column title. */
  hint: string;
  /** Shown in an empty column. */
  empty: string;
  /** Solid colour for dots and chips. */
  color: string;
  /** The lighter end of the dot. Paused and awarded are close in `color`, so this is what tells their dots apart. */
  glow: string;
  /** Soft tint behind them. */
  tint: string;
};

export const STAGES: Record<StageId, Stage> = {
  paused: {
    id: "paused",
    label: "Paused",
    hint: "Not shown to tradesmen yet",
    empty: "Jobs you're still checking over wait here.",
    color: "#b45309",
    glow: "#fde047",
    tint: "#fef3c7",
  },
  open: {
    id: "open",
    label: "Open",
    hint: "On the map, collecting prices",
    empty: "Jobs go here while tradesmen price them.",
    color: "#047857",
    glow: "#4ade80",
    tint: "#d1fae5",
  },
  awarded: {
    id: "awarded",
    label: "Awarded",
    hint: "Price accepted, waiting for the tradesman to confirm",
    empty: "Drop a job here to pick who gets it.",
    color: "#b3590c",
    glow: "#fb7a3c",
    tint: "#feefd6",
  },
  in_progress: {
    id: "in_progress",
    label: "In progress",
    hint: "Confirmed and booked in or under way",
    empty: "Jobs move here once the tradesman confirms.",
    color: "#4338ca",
    glow: "#a5b4fc",
    tint: "#e0e7ff",
  },
  completed: {
    id: "completed",
    label: "Completed",
    hint: "Work done, tradesman to be paid",
    empty: "Finished jobs wait here until you've paid.",
    color: "#0369a1",
    glow: "#7dd3fc",
    tint: "#e0f2fe",
  },
  paid: {
    id: "paid",
    label: "Paid",
    hint: "Finished and settled",
    empty: "Drop a finished job here to record the payment.",
    color: "#0f766e",
    glow: "#5eead4",
    tint: "#ccfbf1",
  },
  // Jordan, 11 December 2026: a job done by the business itself. The customer still pays (Getting paid
  // works as before); what this says is that no tradesman is owed anything, so no invoice is raised.
  internal: {
    id: "internal",
    label: "Internal",
    hint: "Done by us: no tradesman to pay",
    empty: "Drop a finished job here if you did it yourself, so nobody is paid for it twice.",
    color: "#6d28d9",
    glow: "#c4b5fd",
    tint: "#ede9fe",
  },
  archived: {
    id: "archived",
    label: "Archived",
    hint: "Kept, but off the map and the board",
    empty: "Nothing archived.",
    color: "#52525b",
    glow: "#d4d4d8",
    tint: "#e4e4e7",
  },
};

/** The least a job needs to say for its stage to be worked out. */
export type Stageable = {
  status: JobStatus;
  invoice?: { status: "due" | "paid" } | null;
  /** Done by the business itself (`jobs.internal_at`). Only the admin's jobs say. */
  internal?: boolean;
};

export function stageOf(job: Stageable): StageId {
  if (job.status === "completed" && job.internal) return "internal";
  if (job.status === "completed" && job.invoice?.status === "paid") return "paid";
  return job.status;
}

/** What has to happen before a job can go where it was dropped. */
export type MoveCheck =
  /** Nothing: just move it. */
  | { kind: "ok" }
  /** It's already in that stage. */
  | { kind: "same" }
  /** Somebody has to be chosen first, so ask which price to accept. */
  | { kind: "needs_winner" }
  /** Paying is recorded with a date and a reference, so ask for those. */
  | { kind: "needs_payment" }
  | { kind: "blocked"; reason: string };

export type Movable = Stageable & {
  teamJob?: boolean;
  /** Whether a price has been accepted on this job. */
  hasWinner: boolean;
  /** How many prices could still be accepted. */
  livePrices: number;
  /** The status the job had when it was archived. */
  archivedFrom?: string | null;
};

/** The status an archived job goes back to: where it was, or the nearest thing that still makes sense. */
export function restoredStatus(job: Pick<Movable, "hasWinner" | "archivedFrom">): JobStatus {
  const from = job.archivedFrom;
  if (from === "paused") return "paused";
  if (from === "completed") return "completed";
  if (job.hasWinner && (from === "awarded" || from === "in_progress")) return from;
  return job.hasWinner ? "awarded" : "open";
}

/**
 * The rules for moving a job between stages, in one place. The board uses this
 * to show where a card can be dropped before anything is sent; the server runs
 * the same rules again in `pipeline.ts` and has the final say.
 */
export function checkMove(job: Movable, to: StageId): MoveCheck {
  if (job.status === "archived") {
    if (to === "archived") return { kind: "same" };
    // Coming out of the archive, a job is first put back where it was, then moved on from there.
    const restored: Movable = { ...job, status: restoredStatus(job) };
    return stageOf(restored) === to ? { kind: "ok" } : checkMove(restored, to);
  }

  if (job.teamJob && to === "paid") return { kind: "blocked", reason: "Internal team jobs have no subcontractor to pay." };
  const from = stageOf(job);
  if (from === to) return { kind: "same" };
  if (to === "archived") return { kind: "ok" };

  if (job.invoice?.status === "paid" && to !== "completed") {
    return { kind: "blocked", reason: "This one has been paid. Move it back to Completed first if that was a mistake." };
  }
  if (to === "awarded" || to === "in_progress") {
    if (job.hasWinner) return { kind: "ok" };
    return job.livePrices > 0 ? { kind: "needs_winner" } : { kind: "blocked", reason: "There are no prices on this job yet, so there's nobody to award it to." };
  }
  if (to === "paid") {
    if (!job.hasWinner) return { kind: "blocked", reason: "Nobody has been awarded this job, so there's nobody to pay. If you did it yourself, drop it on Internal." };
    return { kind: "needs_payment" };
  }
  // Internal: done by the business, so it is finished with nobody to pay. From any stage, with or without
  // somebody on it. (A job whose tradesman has been paid was turned away above: undo that first.)
  if (to === "internal") return { kind: "ok" };
  return { kind: "ok" };
}
