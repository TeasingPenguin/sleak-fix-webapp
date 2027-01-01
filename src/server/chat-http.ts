import { pushHttp } from "./push";
import { resolutionHttp } from "./resolution";
import type { NextRequest } from "next/server";
import { db, secret } from "./app";
import { actionSchema, chatAction } from "./inbox";
import { json, readJson } from "./http";
import { inboxView, type ChatActor } from "./views";
import { closeOpenCard } from "./payments";

// Stream invalidations only. Each fetch rechecks the current session and job membership.
export async function chatHttp(req: NextRequest, actor: ChatActor) {
  const database = db();
  if (req.nextUrl.searchParams.has("push")) return pushHttp(req, database, actor, secret());
  if (req.nextUrl.searchParams.has("reviews")) return resolutionHttp(req, database, actor);
  if (req.method === "POST") {
    const x = await readJson(req, actionSchema);
    const result = chatAction(database, actor, x, Date.now());
    if (x.action === "report" || x.action === "accept") await closeOpenCard(database, x.job, { now: Date.now() });
    return json(result);
  }
  if (!req.nextUrl.searchParams.has("watch")) return json(inboxView(database, actor));
  let timer: ReturnType<typeof setInterval>;
  const encoder = new TextEncoder();
  const latest = database.prepare("SELECT max(id) AS n FROM messages");
  const seq = () => (latest.get() as { n: number }).n;
  const stream = new ReadableStream({
    start(controller) {
      let last = seq(),
        ticks = 0;
      const stop = () => {
        clearInterval(timer);
        req.signal.removeEventListener("abort", stop);
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", stop);
      controller.enqueue(encoder.encode("retry: 1500\n\n"));
      timer = setInterval(() => {
        if (req.signal.aborted || ++ticks >= 100) return stop();
        const n = seq();
        if (n !== last) {
          last = n;
          controller.enqueue(encoder.encode("data: refresh\n\n"));
        } else if (ticks % 15 === 0) controller.enqueue(encoder.encode(": ping\n\n"));
      }, 750);
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}