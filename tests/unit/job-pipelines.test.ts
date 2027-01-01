import { expect, it } from "vitest";
import { boardMoney, pipelineOf, stepOf } from "@/lib/job-pipelines";
import { adminFeed } from "@/server/views";
import { updateTradesman } from "@/server/tradesmen";
import { awardQuote } from "@/server/quotes";
import { assignWinner, moveJob } from "@/server/pipeline";
import { addJob, addQuote, addTradesman, awardedJob, makeDb, NOW, QUOTE } from "./helpers";

it("keeps a team award safe through completion and changes pipeline on reassignment", () => {
  const db = makeDb();
  const own = addTradesman(db).row;
  updateTradesman(db, own.id, { teamMember: true }, NOW);
  const job = addJob(db);
  const view = () => adminFeed(db, NOW).jobs.find(j => j.id === job.id)!;
  expect(pipelineOf(view())).toBe("Incoming");
  const quote = addQuote(db, job, own);
  expect(stepOf(view(), NOW)).toBe("Prices received");
  awardQuote(db, job.id, quote.id, NOW);
  updateTradesman(db, own.id, { teamMember: false }, NOW);
  expect(pipelineOf(view())).toBe("Internal");
  expect(stepOf(view(), NOW)).toBe("Awarded");
  moveJob(db, job.id, "completed", { now: NOW });
  expect(view()).toMatchObject({ internal: true, invoice: null, payout: null });
  expect(() => moveJob(db, job.id, "paid", { now: NOW })).toThrow(/Internal/);
  expect(stepOf({ ...view(), bill: { ...view().bill, duePence: 0 } }, NOW)).toBe("Complete");
  const sub = addTradesman(db, "Max", "Repairs").row;
  assignWinner(db, job.id, sub, { ...QUOTE, askedVersion: undefined }, NOW + 100, true);
  expect(pipelineOf(view())).toBe("Subcontractors");
  expect(view().invoice?.status).toBe("due");
});

it("keeps both debts visible, even if the subcontractor was paid first", () => {
  const db = makeDb();
  const { job } = awardedJob(db);
  moveJob(db, job.id, "completed", { now: NOW });
  const row = adminFeed(db, NOW).jobs[0];
  const partial = { ...row, isDemo: false, bill: { ...row.bill, asked: true, paidPence: 100, duePence: 400 } };
  expect(stepOf(partial, NOW)).toBe("Awaiting customer payment");
  const paid = { ...partial, invoice: { ...partial.invoice!, status: "paid" as const } };
  expect(stepOf(paid, NOW)).toBe("Awaiting customer payment");
  const settled = { ...partial.bill, duePence: 0 };
  expect(stepOf({ ...paid, bill: settled }, NOW)).toBe("Complete");
  expect(stepOf({ ...partial, bill: settled, workSubmittedAt: NOW }, NOW)).toBe("Awaiting subcontractor payment");
  expect(boardMoney([partial, { ...partial, isDemo: true }])).toMatchObject({ received: 100, outstanding: 400, owed: row.invoice!.totalPence });
});

it("only transfers named active awards and rolls the entire selection back if one changed", () => {
  const db = makeDb();
  const { job, tradesman } = awardedJob(db);
  const other = addJob(db);
  const move = (...teamJobIds: string[]) => updateTradesman(db, tradesman.id, { teamMember: true, teamJobIds }, NOW);
  expect(() => move(job.id, other.id)).toThrow(/unfinished/);
  expect(adminFeed(db, NOW).jobs.every(j => !j.teamJob)).toBe(true);
  moveJob(db, job.id, "in_progress", { now: NOW });
  move(job.id);
  expect(adminFeed(db, NOW).jobs.find(j => j.id === job.id)).toMatchObject({ teamJob: true, status: "in_progress" });
  moveJob(db, job.id, "completed", { now: NOW });
  expect(() => move(job.id)).toThrow(/unfinished/);
  expect(adminFeed(db, NOW).jobs.find(j => j.id === job.id)?.invoice).toBeNull();
});
