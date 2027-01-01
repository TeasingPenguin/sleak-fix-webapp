import { checkNewWork } from "./conduct";
import { outstandingRefund } from "./refunds";
import { z } from "zod";
import { journeys } from "@/lib/inbox";
import { scopeProblem } from "@/lib/scope";
import type { Db } from "./db";
import { badRequest, conflict, forbidden } from "./errors";
import { authorised } from "./payments";
import { requireJob } from "./jobs";
import { newId } from "./ids";
import { canTradesmanSee, inboxView, type ChatActor } from "./views";
import { rateLimit } from "./guard";

export const actionSchema = z.object({
  job: z.string().max(80),
  channel: z.string().max(100),
  action: z.enum([
    "warning",
    "week",
    "investigate",
    "remove",
    "flag",
    "followup",
    "handover",
    "read",
    "send",
    "survey",
    "restrict",
    "restore",
    "report",
    "resolve",
    "offer",
    "accept",
    "decline",
    "travel",
    "costs",
    "refund",
  ]),
  body: z.string().trim().max(1200).default(""),
  id: z.number().int().positive().optional(),
  amount: z.number().int().positive().max(10000000).optional(),
  followup: z
    .object({
      source: z.string().trim().max(64),
      owner: z.string().trim().max(64),
      action: z.string().trim().max(200),
      due: z.union([z.iso.date(), z.literal("")]),
      lost: z.string().trim().max(200),
    })
    .optional(),
  costs: z.array(z.number().int().min(0).max(10000000)).length(3).optional(),
});
export type Action = z.infer<typeof actionSchema>;
export function chatAction(db: Db, a: ChatActor, x: Action, now: number) {
  const actor = a.role + ":" + a.id,
    admin = a.role === "admin",
    customer = a.role === "customer";
  if (x.action !== "read") rateLimit("chat", actor, 60, 60000, now);
  return db.transaction(() => {
    if (x.action === "survey" && a.role === "trade") {
      const job = requireJob(db, x.job);
      if (job.status !== "open" || !canTradesmanSee(db, a.id, job) || db.prepare("SELECT 1 FROM chat_limits WHERE viewer=? AND until_at>?").get(actor, now)) throw forbidden();
      checkNewWork(db, actor, now);
      rateLimit("survey", a.id, 10, 86400000, now);
      const id = newId();
      if (!db.prepare("INSERT OR IGNORE INTO surveys VALUES(?,?,?)").run(id, x.job, a.id).changes) throw conflict("This request is already in your inbox.");
      db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,?,?,?,?)").run(
        x.job,
        id,
        actor,
        "Could we arrange a survey before I give a firm price?",
        now,
      );
      return { ok: true };
    }
    const room = inboxView(db, a, x.job).find((r) => r.channel === x.channel);
    if (!room) throw forbidden();
    const j = requireJob(db, x.job);
    if (room.closed && !(admin && ["read", "warning", "week", "investigate", "remove", "restrict", "restore", "refund", "followup"].includes(x.action))) throw forbidden();
    const desk = x.channel === "desk",
      support = desk || x.channel.startsWith("help-");
    if (a.role === "staff" && (!desk || !["read", "send"].includes(x.action))) throw forbidden();
    if (a.role === "staff" && x.action === "send")
      db.prepare("INSERT INTO events(type,actor,job_id,summary,created_at) SELECT 'support.reply','admin',?,'Support reply by '||name,? FROM staff WHERE id=?").run(
        j.id,
        now,
        a.id,
      );
    if (a.role === "staff" && x.action === "send")
      db.prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) SELECT name,'Customer support reply',?,'',? FROM staff WHERE id=?").run(j.ref, now, a.id);
    const post = (body: string, sender = "system", blocked = false) =>
      db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at,blocked) VALUES(?,?,?,?,?,?)").run(j.id, x.channel, sender, body, now, +blocked);
    if (x.action === "read") {
      if (!room.lines.some((m) => m.id === x.id)) throw badRequest("Refresh this conversation.");
      db.prepare("INSERT INTO message_reads VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET seen=max(seen,excluded.seen)").run(actor, j.id, x.channel, x.id);
    } else if (x.action === "send") {
      if (!x.body) throw badRequest("Write a message first.");
      if (room.held && !support) throw forbidden("Chat is paused. Please contact Sleak Fix for a review.");
      const normal = x.body.normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/g, "");
      const names = [
        j.customer_name,
        ...(
          db
            .prepare("SELECT t.name,t.business_name FROM tradesmen t WHERE t.id IN (SELECT tradesman_id FROM quotes WHERE id=? UNION SELECT tradesman_id FROM surveys WHERE id=?)")
            .all(x.channel, x.channel) as { name: string; business_name: string }[]
        ).flatMap((t) => [t.name, t.business_name]),
      ];
      const flags =
        !admin &&
        !support &&
        (scopeProblem(normal, "tradesman", names) ||
          /\b(?:(?:price|cost|pay|charge|quoted?)\D{0,14}\d+|cash|pay outside|direct payment|bank transfer|pay privately|give me your number|take this offline|mobile number)\b/i.test(
            normal,
          ) ||
          /\b(?:whats\s*app|telegram|snapchat|paypal|cash in hand|pay me|pay direct|bank details|sort code|off.platform|text me|call me|email me|instagram|facebook)\b|(?:\d[\s.()-]*){8}|\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i.test(
            normal,
          ));
      if (flags) {
        post(x.body, actor, true);
        return { warning: "Not sent. Keep contact and payments on Sleak Fix. Repeated attempts may lead to a chat restriction after review." };
      }
      post(x.body, actor);
    } else if (x.action === "flag" && !admin && !support && x.body && x.id) {
      const target = room.lines.find((m) => m.id === x.id && !m.mine && (m.from === "customer" || m.from === "trade"));
      if (!target) throw forbidden();
      if (!db.prepare("INSERT OR IGNORE INTO message_reports VALUES(?,?,?)").run(target.id, x.body, now).changes) throw conflict("This message has already been reported.");
      // Only support sees the report. The other participant does not see who raised it or why.
      db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,?,?,?,?)").run(
        j.id,
        customer ? "desk" : "help-" + x.channel,
        actor,
        "Please review message " + target.id + " · " + x.body,
        now,
      );
    } else if (admin && ["restrict", "restore", "week", "warning", "investigate", "remove"].includes(x.action)) {
      const line = db
        .prepare("SELECT sender FROM messages WHERE job_id=? AND channel=? AND id=? AND (blocked=1 OR id IN (SELECT message_id FROM message_reports))")
        .get(j.id, x.channel, x.id ?? 0) as { sender: string } | undefined;
      if (!line || !x.body) throw badRequest("Record the reason after reviewing the message.");
      if (!/^(trade|customer):/.test(line.sender)) throw forbidden();
      db.prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) VALUES('Super admin',?,?,?,?)").run("Conduct · " + x.action, j.ref, "Message " + x.id, now);
      const until = x.action === "restrict" ? now + 86400000 : x.action === "week" ? now + 604800000 : 0;
      if (x.action === "restore") db.prepare("UPDATE sanctions SET reviewed=?,decision=? WHERE viewer=? AND kind='restrict' AND reviewed IS NULL").run(now, x.body, line.sender);
      else db.prepare("INSERT INTO sanctions(viewer,kind,reason,at,until_at) VALUES(?,?,?,?,?)").run(line.sender, x.action, x.body, now, until || null);
      if (x.action === "restrict" || x.action === "restore") db.prepare("INSERT OR REPLACE INTO chat_limits VALUES(?,?)").run(line.sender, until);
      db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,?,?,?,?)").run(
        j.id,
        line.sender.startsWith("customer:") ? "desk" : "help-" + x.channel,
        "system",
        x.action !== "restrict" && x.action !== "restore"
          ? "A conduct review is available in your inbox. You can appeal there."
          : until
            ? "Direct chat paused for 24 hours after review. Reply here to appeal."
            : "Your chat access has been restored.",
        now,
      );
      db.prepare("INSERT INTO events(type,actor,job_id,summary,created_at) VALUES('chat.review','admin',?,?,?)").run(
        j.id,
        "Conduct decision · " + x.action + " · message " + x.id + " · " + x.body,
        now,
      );
    } else if (x.action === "travel" && room.won && a.role === "trade" && journeys.some((t) => t === x.body)) {
      db.prepare("INSERT OR REPLACE INTO travel VALUES(?,?,?,?)").run(j.id, x.channel, x.body, now);
      post(x.body);
    } else if (desk && admin && x.action === "followup" && x.followup) {
      const f = x.followup;
      db.prepare("INSERT OR REPLACE INTO followups VALUES(?,?,?,?,?,?)").run(j.id, f.source, f.owner, f.action, f.due, f.lost);
    } else if (desk && customer && x.action === "handover" && room.finished && !room.issue && !room.acknowledged) {
      db.prepare("INSERT INTO handovers VALUES(?,?,?)").run(j.id, j.awarded_quote_id, now);
      post("The finished work looks good to me.", actor);
    } else if (desk && customer && x.action === "report" && x.body && !room.issue) {
      const caseId = newId();
      db.prepare("INSERT INTO cases(id,job,quote,customer,owner,opened,due) VALUES(?,?,?,?,?,?,?)").run(caseId, j.id, j.awarded_quote_id, a.id, "Admin", now, now + 604800000);
      db.prepare("INSERT INTO case_notes VALUES(?,?,?,?,NULL,?)").run(newId(), caseId, actor, x.body, now);
      if (j.awarded_quote_id)
        db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,?,'system',?,?)").run(
          j.id,
          "help-" + j.awarded_quote_id,
          "A work case is open. Submit your response in Inbox → Reviews.",
          now,
        );
      db.prepare("INSERT OR REPLACE INTO job_issues VALUES(?,?,?,NULL)").run(j.id, x.body, now);
      db.prepare("UPDATE trade_payouts SET status='cancelled' WHERE job_id=? AND status='scheduled' AND by_admin=0").run(j.id);
      post("Problem reported · " + j.ref + ". Sleak Fix support will review it. " + x.body, actor);
    } else if (desk && admin && x.action === "resolve" && room.issue && x.body) {
      db.prepare("UPDATE cases SET outcome='Resolved by agreement',decision=?,closed=? WHERE job=? AND closed IS NULL").run(x.body, now, j.id);
      db.prepare("UPDATE job_issues SET resolved=? WHERE job_id=?").run(now, j.id);
      post("Case closed. " + x.body, actor);
    } else if (desk && admin && x.action === "refund" && x.amount && x.body) {
      if (outstandingRefund(db, j.id)) throw conflict("A Stripe refund is pending. Check its status first.");
      const available = db
        .prepare("SELECT coalesce(sum(amount_pence),0)-(SELECT coalesce(sum(amount),0) FROM refunds WHERE job_id=?) n FROM customer_payments WHERE job_id=? AND status='paid'")
        .get(j.id, j.id) as { n: number };
      if (x.amount > available.n || !db.prepare("INSERT OR IGNORE INTO refunds(job_id,amount,reference,at) VALUES(?,?,?,?)").run(j.id, x.amount, x.body, now).changes)
        throw conflict("Check the remaining receipts and refund reference.");
      db.prepare("UPDATE trade_payouts SET status='cancelled' WHERE job_id=? AND status='scheduled' AND by_admin=0").run(j.id);
      post("Refund recorded by Sleak Fix · £" + (x.amount / 100).toFixed(2));
    } else if (desk && admin && x.action === "costs" && x.costs) {
      db.prepare("INSERT OR REPLACE INTO job_costs VALUES(?,?,?,?)").run(j.id, ...x.costs);
    } else if (desk && admin && x.action === "offer" && x.amount && x.body) {
      if (!authorised(db, j) || !j.customer_account_id || !j.awarded_quote_id || j.customer_price_pence === null || room.extra || room.issue)
        throw conflict("Check the award, charge and outstanding changes first.");
      db.prepare("INSERT INTO extras(job_id,quote_id,reason,amount,base,created) VALUES(?,?,?,?,?,?)").run(j.id, j.awarded_quote_id, x.body, x.amount, j.customer_price_pence, now);
      post("Extra work offered · £" + (x.amount / 100).toFixed(2) + " · " + x.body, actor);
    } else if (desk && customer && room.extra && x.id === room.extra.id && (x.action === "accept" || x.action === "decline")) {
      if (room.issue) throw conflict("Resolve the open case first.");
      db.prepare("UPDATE extras SET decision=?,decided=? WHERE id=?").run(x.action, now, x.id);
      if (x.action === "accept") db.prepare("UPDATE jobs SET customer_price_pence=customer_price_pence+?,updated_at=? WHERE id=?").run(room.extra.amount, now, j.id);
      post(x.action === "accept" ? "Extra work and new total accepted" : "Extra work declined", actor);
    } else throw forbidden("This action is no longer available.");
    return { ok: true };
  })();
}