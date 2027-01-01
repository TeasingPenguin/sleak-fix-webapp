import { createHash } from "node:crypto";
import webpush from "web-push";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { json, readJson, rateLimit } from "./http";
import { badRequest } from "./errors";
import { encryptText, decryptText } from "./crypto";
import { inboxView, canTradesmanSee, type ChatActor } from "./views";
import type { Db, JobRow, TradesmanRow } from "./db";
import { haversineMiles } from "./geo";

export const preferences = z.object({ messages: z.boolean(), prices: z.boolean(), visits: z.boolean(), billing: z.boolean(), leads: z.boolean() });
type Prefs = z.infer<typeof preferences>;
// Index the device without keeping its subscription URL in clear text.
export const deviceId = (address: string) => createHash("sha256").update(address).digest("hex");
export function pushAddress(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "push.services.mozilla.com"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}
const endpoint = z.string().max(2500).refine(pushAddress);
const subscribe = z.union([
  z.object({ remove: endpoint }),
  z.object({
    subscription: z.object({ endpoint, keys: z.object({ auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/), p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/) }) }),
    prefs: preferences,
  }),
]);
function keys(db: Db, secret: string) {
  const row = db.prepare("SELECT value FROM meta WHERE key='push_keys'").get() as { value: string } | undefined;
  if (row) {
    const key = decryptText(row.value, secret, "push");
    if (!key) throw badRequest("Push credentials unavailable.");
    return JSON.parse(key) as { publicKey: string; privateKey: string };
  }
  const pair = webpush.generateVAPIDKeys();
  db.prepare("INSERT INTO meta(key,value) VALUES('push_keys',?)").run(encryptText(JSON.stringify(pair), secret, "push"));
  return pair;
}
export async function pushHttp(req: NextRequest, db: Db, actor: ChatActor, secret: string) {
  const who = actor.role + ":" + actor.id;
  const pair = keys(db, secret);
  if (req.method === "POST") {
    rateLimit("subscribe", who, 20, 3600000);
    const x = await readJson(req, subscribe);
    if ("remove" in x) db.prepare("DELETE FROM push_clients WHERE endpoint=? AND viewer=?").run(deviceId(x.remove), who);
    else {
      if (Buffer.from(x.subscription.keys.p256dh, "base64url")[0] !== 4) throw badRequest("Invalid device subscription.");
      const token = encryptText(JSON.stringify(x.subscription), secret, "subscription");
      db.prepare("INSERT OR REPLACE INTO push_clients SELECT ?,?,?,?,coalesce(max(id),0),? FROM push_events").run(
        deviceId(x.subscription.endpoint),
        who,
        token,
        JSON.stringify(x.prefs),
        Date.now(),
      );
      db.prepare("DELETE FROM push_clients WHERE viewer=? AND endpoint NOT IN (SELECT endpoint FROM push_clients WHERE viewer=? ORDER BY created DESC LIMIT 8)").run(who, who);
    }
  }
  return json({ publicKey: pair.publicKey });
}
type Event = { id: number; job: string; channel: string; sender: string; kind: keyof Prefs };
type Client = { endpoint: string; viewer: string; cursor: number; subscription: string; prefs: string };
function eligible(db: Db, actor: ChatActor, e: Event) {
  if (e.kind !== "leads") return inboxView(db, actor, e.job).some((r) => r.channel === e.channel && r.unread);
  if (actor.role !== "trade") return false;
  const j = db.prepare("SELECT * FROM jobs WHERE id=? AND status='open' AND is_demo=0").get(e.job) as JobRow | undefined;
  const t = db.prepare("SELECT * FROM tradesmen WHERE id=? AND active=1").get(actor.id) as TradesmanRow | undefined;
  return !!(
    j &&
    t &&
    t.base_lat != null &&
    t.base_lng != null &&
    JSON.parse(t.trades).includes(j.category) &&
    canTradesmanSee(db, t.id, j) &&
    haversineMiles({ lat: j.approx_lat, lng: j.approx_lng }, { lat: t.base_lat, lng: t.base_lng }) <= 20
  );
}
// Claim each batch before sending. A collapsed notification carries no personal data, amounts or credentials.
export async function sendPush(db: Db, secret: string, origin: string, send = webpush.sendNotification.bind(webpush)) {
  if (!origin.startsWith("https://") || origin.includes(".example")) return;
  const clients = db.prepare("SELECT * FROM push_clients WHERE cursor<(SELECT max(id) FROM push_events) ORDER BY cursor LIMIT 40").all() as Client[];
  for (const c of clients) {
    const [role, id] = c.viewer.split(":") as [ChatActor["role"], string];
    const live =
      role === "admin" ||
      !!db
        .prepare(
          role === "staff"
            ? "SELECT 1 FROM staff WHERE active=1 AND role='support' AND id=?"
            : role === "customer"
              ? "SELECT 1 FROM accounts WHERE id=? AND active=1"
              : "SELECT 1 FROM accounts a JOIN tradesmen t ON t.id=a.tradesman_id WHERE t.id=? AND a.active=1 AND t.active=1",
        )
        .get(id);
    if (!live) {
      db.prepare("DELETE FROM push_clients WHERE endpoint=?").run(c.endpoint);
      continue;
    }
    const events = db.prepare("SELECT * FROM push_events WHERE id>? ORDER BY id LIMIT 100").all(c.cursor) as Event[];
    if (!events.length || !db.prepare("UPDATE push_clients SET cursor=? WHERE endpoint=? AND cursor=? AND viewer=?").run(events.at(-1)!.id, c.endpoint, c.cursor, c.viewer).changes)
      continue;
    const prefs = JSON.parse(c.prefs) as Prefs;
    const e = events.reverse().find((e) => prefs[e.kind] && e.sender !== c.viewer && eligible(db, { role, id }, e));
    if (!e) continue;
    try {
      const value = decryptText(c.subscription, secret, "subscription");
      if (!value) continue;
      const sub = JSON.parse(value);
      if (!pushAddress(sub.endpoint) || deviceId(sub.endpoint) !== c.endpoint) continue;
      await send(sub, JSON.stringify({ kind: e.kind, path: role === "admin" ? "/admin" : role === "staff" ? "/staff" : "/account" }), {
        TTL: 3600,
        timeout: 6000,
        vapidDetails: { subject: new URL(origin).origin, ...keys(db, secret) },
      });
    } catch (err) {
      if ([404, 410].includes((err as { statusCode: number }).statusCode)) db.prepare("DELETE FROM push_clients WHERE endpoint=?").run(c.endpoint);
    }
  }
  db.prepare("DELETE FROM push_events WHERE id<(SELECT max(id)-10000 FROM push_events)").run();
}
