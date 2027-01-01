import type { Db, CustomerPaymentRow } from "./db";
import type { Operator } from "@/lib/operations";
import { owner } from "@/lib/operations";
import { call, cardsConnected, StripeFailed, type Fetcher } from "./stripe";
import { conflict, forbidden } from "./errors";
import { newId } from "./ids";
type RequestRow = { id: string; job: string; payment: string; amount: number; status: string; provider: string | null; requester: string; sent: number | null };
type Refund = { id: string; status: string; amount: number; payment_intent: string; currency: string; metadata?: { request?: string } };
export function logOperation(db: Db, op: Operator, action: string, subject: string, detail: string, now: number) {
  db.prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) VALUES(?,?,?,?,?)").run(op.name, action, subject, detail, now);
}
function receipt(db: Db, job: string, id: string, amount: number) {
  const p = db.prepare("SELECT * FROM customer_payments WHERE id=? AND job_id=? AND method='card' AND status='paid' AND is_demo=0").get(id, job) as CustomerPaymentRow | undefined;
  const available = db
    .prepare("SELECT (SELECT coalesce(sum(amount_pence),0) FROM customer_payments WHERE job_id=? AND status='paid')-coalesce(sum(amount),0) AS total FROM refunds WHERE job_id=?")
    .get(job, job) as { total: number };
  const used = db.prepare("SELECT coalesce(sum(amount),0) AS n FROM refund_requests WHERE payment=? AND status='succeeded'").get(id) as { n: number };
  if (!p || !/^pi_[A-Za-z0-9_]+$/.test(p.payment_ref) || !Number.isSafeInteger(amount) || amount <= 0 || amount > available.total || amount > p.amount_pence - used.n)
    throw conflict("Check the original card receipt and remaining balance.");
  return p;
}
export function proposeRefund(db: Db, op: Operator, job: string, payment: string, amount: number, reason: string, now: number) {
  if (!["admin", "finance"].includes(op.role) || !reason.trim()) throw forbidden();
  return db.transaction(() => {
    receipt(db, job, payment, amount);
    const id = newId();
    if (db.prepare("SELECT 1 FROM trade_payouts WHERE job_id=? AND (status='sending' OR (status='failed' AND unclear=1))").get(job))
      throw conflict("Reconcile the transfer first.");
    if (
      !db
        .prepare("INSERT OR IGNORE INTO refund_requests(id,job,payment,amount,reason,requester,status,created,updated) VALUES(?,?,?,?,?,?,'requested',?,?)")
        .run(id, job, payment, amount, reason, op.id, now, now).changes
    )
      throw conflict("Review the existing refund first.");
    db.prepare("UPDATE trade_payouts SET status='cancelled' WHERE job_id=? AND status='scheduled' AND by_admin=0").run(job);
    logOperation(db, op, "Requested refund", job, reason, now);
    return id;
  })();
}
// A request may be sent once. An ambiguous response can only be reconciled by reading Stripe.
export async function reviewRefund(
  db: Db,
  op: Operator,
  id: string,
  action: "approve" | "reject" | "sync",
  now: number,
  env: Record<string, string | undefined> = process.env,
  fetcher: Fetcher = fetch,
) {
  if (op.role !== "admin" && !(action === "sync" && op.role === "finance")) throw forbidden();
  const r = db.prepare("SELECT * FROM refund_requests WHERE id=?").get(id) as RequestRow | undefined;
  if (!r) throw conflict("Refresh the refund list.");
  if (action === "reject") {
    if (!db.prepare("UPDATE refund_requests SET status='rejected',approver=?,updated=? WHERE id=? AND status='requested'").run(op.id, now, id).changes)
      throw conflict("Already reviewed.");
    logOperation(db, op, "Rejected refund", r.job, id, now);
    return;
  }
  if (!cardsConnected(env)) throw conflict("Connect Stripe before checking or sending refunds.");
  const p = receipt(db, r.job, r.payment, r.amount);
  if (action === "approve") {
    if (!db.prepare("UPDATE refund_requests SET status='sending',approver=?,sent=?,updated=? WHERE id=? AND status='requested'").run(op.id, now, now, id).changes)
      throw conflict("Already reviewed.");
    logOperation(db, op, "Approved refund", r.job, id, now);
  } else if (!["pending", "uncertain", "sending"].includes(r.status)) throw conflict("Refresh the refund list.");
  try {
    let answer: Refund | undefined;
    if (action === "approve") {
      answer = (await call(
        env,
        fetcher,
        "POST",
        "/v1/refunds",
        { payment_intent: p.payment_ref, amount: String(r.amount), "metadata[request]": id },
        "sleak-refund-" + id,
      )) as Refund;
    } else if (r.provider) {
      answer = (await call(env, fetcher, "GET", "/v1/refunds/" + r.provider)) as Refund;
    } else {
      const lookup = (await call(env, fetcher, "GET", "/v1/refunds?limit=100&payment_intent=" + p.payment_ref)) as { data: Refund[] };
      answer = lookup.data.find((item) => item.metadata?.request === id);
    }
    if (
      !answer ||
      !/^re_[a-zA-Z0-9_]+$/.test(answer.id) ||
      answer.metadata?.request !== id ||
      answer.amount !== r.amount ||
      answer.payment_intent !== p.payment_ref ||
      answer.currency !== "gbp" ||
      (r.provider && r.provider !== answer.id)
    )
      throw conflict("Unconfirmed refund.");
    const a = answer;
    db.transaction(() => {
      const state = ["succeeded", "failed", "canceled"].includes(a.status) ? a.status : "pending";
      if (!db.prepare("UPDATE refund_requests SET status=?,provider=?,updated=? WHERE id=? AND status IN ('pending','uncertain','sending')").run(state, a.id, now, id).changes)
        return;
      if (state === "succeeded") {
        db.prepare("INSERT INTO refunds(job_id,amount,reference,at) VALUES(?,?,?,?)").run(r.job, r.amount, a.id, now);
        db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,'desk','system',?,?)").run(
          r.job,
          "Stripe refund confirmed · £" + (r.amount / 100).toFixed(2),
          now,
        );
      }
      logOperation(db, op, "Refund " + state, r.job, a.id, now);
    })();
  } catch (error) {
    if (action === "approve" && error instanceof StripeFailed && [400, 401, 403, 404, 422].includes(error.status ?? 0)) {
      db.prepare("UPDATE refund_requests SET status='failed',updated=? WHERE id=? AND status='sending'").run(now, id);
      logOperation(db, op, "Stripe refused refund", r.job, id, now);
      throw conflict("Stripe refused this refund. Check Stripe before requesting another.");
    }
    db.prepare("UPDATE refund_requests SET status='uncertain',updated=? WHERE id=? AND status='sending'").run(now, id);
    throw conflict("Refund unconfirmed. Check Stripe and use Check status. Do not send another refund.");
  }
}
export function outstandingRefund(db: Db, job: string) {
  return !!db.prepare("SELECT 1 FROM refund_requests WHERE job=? AND status IN ('requested','sending','pending','uncertain')").get(job);
}

// Poll only existing requests. Never issue or retry a refund from a timer.
// A small batch and an increasing delay share the Stripe allowance with checkouts.
export async function reconcileRefunds(db: Db, now: number, env: Record<string, string | undefined> = process.env, fetcher: Fetcher = fetch) {
  if (!cardsConnected(env)) return;
  const ready = db
    .prepare("SELECT id FROM refund_requests WHERE status IN ('pending','uncertain','sending') AND updated<=?-min(86400000,max(300000,(?-sent)/4)) ORDER BY updated LIMIT 2")
    .all(now, now) as { id: string }[];
  for (const { id } of ready) {
    db.prepare("UPDATE refund_requests SET updated=? WHERE id=?").run(now, id);
    try {
      await reviewRefund(db, { ...owner, name: "Stripe status check" }, id, "sync", now, env, fetcher);
    } catch {
      /* Retain the hold. Finance can check again from the job. */
    }
  }
}
