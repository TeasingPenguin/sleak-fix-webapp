import sharp from "sharp";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { caseView, conductView, type ChatActor } from "./views";
import type { Db } from "./db";
import { newId } from "./ids";
import { secret } from "./app";
import { encryptBytes, decryptBytes } from "./crypto";
import { readWhole } from "./media-http";
import { conflict, forbidden, badRequest } from "./errors";
import { rateLimit, readJson, json } from "./http";
import { outcomes } from "@/lib/resolution";

const schema = z.object({
  action: z.enum(["appeal", "uphold", "lift", "note", "assign", "resolve"]),
  id: z.string().min(1).max(80),
  body: z.string().trim().min(1).max(1600),
  due: z.iso.date().optional(),
  outcome: z.enum(outcomes).optional(),
});
export function resolveAction(db: Db, a: ChatActor, x: z.infer<typeof schema>, now: number) {
  const viewer = a.role + ":" + a.id,
    admin = a.role === "admin";
  db.transaction(() => {
    if (a.role === "staff" && x.action !== "assign") throw forbidden();
    if (x.action === "appeal") {
      if (!db.prepare("UPDATE sanctions SET appeal=? WHERE id=? AND viewer=? AND reviewed IS NULL AND appeal IS NULL").run(x.body, x.id, viewer).changes) throw forbidden();
      return;
    }
    if (x.action === "uphold" || x.action === "lift") {
      if (!admin) throw forbidden();
      const row = db.prepare("SELECT viewer,kind,appeal,decision,until_at FROM sanctions WHERE id=? AND reviewed IS NULL").get(x.id) as
        { viewer: string; kind: string; appeal: string | null; decision: string | null; until_at: number | null } | undefined;
      if (!row || (x.action === "uphold" && (!row.appeal || row.decision))) throw conflict("Refresh the review.");
      if (x.action === "lift" && row.kind === "restrict") db.prepare("DELETE FROM chat_limits WHERE viewer=? AND until_at=?").run(row.viewer, row.until_at);
      db.prepare("UPDATE sanctions SET decision=?,reviewed=? WHERE id=?").run((x.action === "lift" ? "Lifted · " : "Upheld · ") + x.body, x.action === "lift" ? now : null, x.id);
      db.prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) VALUES(?,?,?,?,?)").run("Super admin", x.action, x.id, x.body, now);
      return;
    }
    const c = caseView(db, a, x.id)[0];
    if (!c || c.closed) throw forbidden();
    if (x.action === "note") {
      db.prepare("INSERT INTO case_notes VALUES(?,?,?,?,NULL,?)").run(newId(), c.id, viewer, x.body, now);
    } else if ((admin || a.role === "staff") && x.action === "assign" && x.due) {
      db.prepare("UPDATE cases SET owner=?,due=? WHERE id=?").run(x.body.slice(0, 60), Date.parse(x.due + "T23:59:59Z"), c.id);
    } else if (admin && x.action === "resolve" && x.outcome) {
      db.prepare("UPDATE cases SET outcome=?,decision=?,closed=? WHERE id=?").run(x.outcome, x.body, now, c.id);
      const trade = db.prepare("SELECT quote FROM cases WHERE id=?").get(c.id) as { quote: string | null };
      if (trade.quote)
        db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,?, 'system',?,?)").run(
          c.job,
          "help-" + trade.quote,
          x.outcome === "Remedial work" ? "Remedial work is needed. Contact Sleak Fix for instructions." : "The work case has closed.",
          now,
        );
      db.prepare("UPDATE job_issues SET resolved=? WHERE job_id=?").run(now, c.job);
      db.prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,'desk','admin',?,?)").run(c.job, x.outcome + " · " + x.body, now);
    } else throw forbidden();
    db.prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) VALUES(?,?,?,?,?)").run(viewer, x.action, c.ref, x.action === "note" ? "Case evidence" : x.body, now);
  })();
}
export async function resolutionHttp(req: NextRequest, db: Db, a: ChatActor) {
  if (a.role === "staff" && req.nextUrl.searchParams.has("case")) throw forbidden();
  const query = req.nextUrl.searchParams,
    id = query.get("case"),
    photo = query.get("photo"),
    viewer = a.role + ":" + a.id;
  if (req.method === "POST") rateLimit("resolutions", viewer, 30, 60000);
  if (id) {
    const c = caseView(db, a, id)[0];
    if (!c) throw forbidden();
    if (req.method === "GET" && photo) {
      if (!c.notes.some((n) => n.id === photo && n.photo)) throw forbidden();
      const row = db.prepare("SELECT image FROM case_notes WHERE id=? AND case_id=?").get(photo, id) as { image: Buffer };
      const bytes = decryptBytes(row.image, secret(), "case-photo", photo);
      if (!bytes) throw forbidden();
      return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (req.method !== "POST" || c.closed) throw forbidden();
    const bytes = await readWhole(req, 8 * 1024 * 1024, "Use a smaller photo.");
    const jpeg = await sharp(bytes, { limitInputPixels: 40000000 })
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 79 })
      .toBuffer()
      .catch(() => null);
    if (!jpeg || jpeg.length > 2000000) throw badRequest("Choose a smaller picture.");
    const code = newId();
    if (
      !caseView(db, a, id)[0] ||
      !db
        .prepare(
          "INSERT INTO case_notes SELECT ?,?,?,?, ?,? WHERE EXISTS(SELECT 1 FROM cases WHERE id=? AND closed IS NULL) AND (SELECT count(*) FROM case_notes WHERE case_id=? AND image IS NOT NULL AND author=?)<8",
        )
        .run(code, id, viewer, "Photo", encryptBytes(jpeg, secret(), "case-photo", code), Date.now(), id, id, viewer).changes
    )
      throw conflict("Check the case and the eight photo limit.");
  } else if (req.method === "POST") resolveAction(db, a, await readJson(req, schema), Date.now());
  return json({ cases: caseView(db, a), reviews: a.role === "staff" ? [] : conductView(db, a) });
}
