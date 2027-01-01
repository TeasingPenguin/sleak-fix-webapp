import { z } from "zod";
import type { NextRequest } from "next/server";
import { db as database } from "./app";
import { json, readJson } from "./http";
import type { Db } from "./db";
import type { Operator } from "@/lib/operations";
import { operationsView } from "./views";
import { logOperation, proposeRefund, reviewRefund } from "./refunds";
import { appointments, checkSlot } from "./schedule";
import { newId } from "./ids";
import { requireJob } from "./jobs";
import { getTradesman } from "./tradesmen";
import { awardQuote } from "./quotes";
import { suggestStart, agreeStart } from "./startdate";
import { isLinkKind, decideProof } from "./proofs";
import { conflict, forbidden } from "./errors";
const key = z.string().min(1).max(80),
  money = z.number().int().positive().max(100000000);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("crew"), trade: key, name: key, van: z.string().max(60) }),
  z.object({ action: z.literal("holiday"), trade: key, crew: z.string(), first: z.iso.date(), last: z.iso.date() }),
  z.object({ action: z.literal("cancelHoliday"), id: key }),
  z.object({
    action: z.literal("slot"),
    job: key,
    trade: key,
    crew: z.string(),
    minutes: z.number().int().min(1).max(1440),
    travel: z.number().int().min(0).max(480),
    day: z.iso.date(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    agree: z.boolean().optional(),
  }),
  z.object({ action: z.literal("assign"), job: key, quote: key }),
  z.object({ action: z.literal("verify"), trade: key, kind: key, seen: z.number().int(), yes: z.boolean() }),
  z.object({ action: z.literal("qualification"), trade: key, name: key, reference: key, expiry: z.iso.date(), passed: z.boolean() }),
  z.object({ action: z.literal("reconcile"), job: key, request: key, note: z.string().trim().min(3).max(400) }),
  z.object({ action: z.literal("spend"), day: z.iso.date(), source: key, cost: money }),
  z.object({ action: z.literal("refund"), job: key, payment: key, amount: money, reason: z.string().trim().min(1).max(500) }),
  ...(["approve", "reject", "sync"] as const).map((action) => z.object({ action: z.literal(action), id: key })),
]);
export async function operate(db: Db, op: Operator, raw: unknown, now: number) {
  const x = input.parse(raw),
    admin = op.role === "admin";
  if (x.action === "refund") return proposeRefund(db, op, x.job, x.payment, x.amount, x.reason, now);
  if ("id" in x && x.action !== "cancelHoliday") return reviewRefund(db, op, x.id, x.action, now);
  db.transaction(() => {
    if (x.action === "qualification") {
      if (!admin && op.role !== "verification") throw forbidden();
      if (!getTradesman(db, x.trade)) throw forbidden();
      db.prepare("INSERT INTO qualifications VALUES(?,?,?,?,?,?,?,?)").run(newId(), x.trade, x.name, x.reference, x.expiry, x.passed ? 1 : 0, op.name, now);
    } else if (x.action === "reconcile") {
      if (!admin && op.role !== "finance") throw forbidden();
      if (
        !db
          .prepare(
            "UPDATE refund_requests SET reconciliation=? WHERE id=? AND job=? AND status='succeeded' AND reconciliation IS NULL AND EXISTS(SELECT 1 FROM invoices WHERE job_id=? AND status='paid')",
          )
          .run(op.name + " · " + x.note, x.request, x.job, x.job).changes
      )
        throw conflict("Refresh the supplier record.");
    } else if (x.action === "spend") {
      if (!admin && op.role !== "finance") throw forbidden();
      db.prepare("INSERT OR REPLACE INTO ad_spend VALUES(?,?,?)").run(x.day, x.source, x.cost);
    } else if (x.action === "verify") {
      if (!admin && op.role !== "verification") throw forbidden();
      const t = getTradesman(db, x.trade);
      if (!t || !isLinkKind(x.kind)) throw forbidden();
      decideProof(db, t, x.kind, x.yes ? "yes" : "no", x.seen, now);
    } else {
      if (!admin && !["dispatch", "regional"].includes(op.role)) throw forbidden();
      if ("job" in x) {
        const j = requireJob(db, x.job);
        if (op.role === "regional" && (!op.region || j.outcode.toUpperCase() !== op.region)) throw forbidden();
        if (x.action === "assign") {
          if (j.status !== "open" || !db.prepare("SELECT 1 FROM quotes WHERE id=? AND job_id=? AND asked_version=?").get(x.quote, j.id, j.scope_version))
            throw conflict("Refresh the offer.");
          awardQuote(db, j.id, x.quote, now);
        } else {
          const target = appointments(db).find((s) => s.job === j.id && s.trade === x.trade);
          if (!target || (x.crew && !db.prepare("SELECT 1 FROM crews WHERE trade=? AND id=?").get(x.trade, x.crew))) throw forbidden();
          db.prepare("INSERT OR REPLACE INTO slots VALUES(?,?,?,?,?)").run(j.id, j.awarded_quote_id, x.crew, x.minutes, x.travel);
          checkSlot(db, j.id, x.day, x.time);
          if (x.agree) agreeStart(db, j.id, "tradesman", x, now, "admin");
          else if (target.day !== x.day || target.time !== x.time) suggestStart(db, j.id, "tradesman", x, now, "admin");
        }
      } else {
        if (op.role === "regional") throw forbidden();
        if (x.action === "crew") {
          if (!getTradesman(db, x.trade) || !db.prepare("INSERT OR IGNORE INTO crews VALUES(?,?,?,?)").run(newId(), x.trade, x.name, x.van).changes)
            throw conflict("Choose another crew name.");
        } else if (x.action === "holiday") {
          if (!getTradesman(db, x.trade) || x.last < x.first || (x.crew && !db.prepare("SELECT 1 FROM crews WHERE id=? AND trade=?").get(x.crew, x.trade))) throw forbidden();
          db.prepare("INSERT INTO holidays VALUES(?,?,?,?,?)").run(newId(), x.trade, x.crew, x.first, x.last);
          for (const s of appointments(db)) if (s.trade === x.trade && s.agreed && s.time) checkSlot(db, s.job, s.day, s.time);
        } else if (x.action === "cancelHoliday") db.prepare("DELETE FROM holidays WHERE id=?").run(x.id);
        else throw forbidden();
      }
    }
    logOperation(db, op, x.action, "job" in x ? x.job : "trade" in x ? x.trade : op.id, JSON.stringify(x), now);
  })();
}
export async function operationsHttp(req: NextRequest, op: Operator) {
  if (op.role === "support") throw forbidden();
  if (req.method === "POST") await operate(database(), op, await readJson(req, input), Date.now());
  return json(operationsView(database(), op, Date.now()));
}
