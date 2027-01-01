import { sendPush } from "./push";
import { secret, db } from "./app";
import { sendVisitTexts } from "./visits";

const holder = globalThis as { __sleakfixVisitTimer?: ReturnType<typeof setInterval> };

/**
 * Looks for visit texts to send every few seconds for as long as the server
 * is up, whether or not anybody has the app open. Started by
 * `instrumentation.ts`, once for each server.
 */
export function startVisitTimer(): void {
  if (holder.__sleakfixVisitTimer) return;
  const set = Number(process.env.VISIT_TEXTS_EVERY_MS || 15_000);
  const every = Number.isFinite(set) && set >= 500 ? set : 15_000;
  let busy = false;
  let notifying = false;
  const look = async () => {
    // One look at a time: a slow sender mustn't pile them up.
    // Delivery to a slow phone must never delay visit reminders.
    if (!notifying && process.env.PUBLIC_URL?.startsWith("https://")) {
      notifying = true;
      void sendPush(db(), secret(), process.env.PUBLIC_URL)
        .catch(() => console.warn("Push delivery unavailable"))
        .finally(() => {
          notifying = false;
        });
    }
    if (busy) return;
    busy = true;
    try {
      await sendVisitTexts(db(), Date.now());
      // A single inbox reminder per unpriced job. This never triggers external outreach.
      const now = Date.now();
      const database = db();
      database.transaction(() => {
        const stale = database
          .prepare(
            "SELECT id FROM jobs j WHERE j.status='open' AND j.is_demo=0 AND j.created_at<=? AND NOT EXISTS(SELECT 1 FROM reminders WHERE job_id=j.id) AND NOT EXISTS(SELECT 1 FROM quotes WHERE job_id=j.id AND status='submitted') LIMIT 20",
          )
          .all(now - 86400000) as { id: string }[];
        for (const { id } of stale) {
          database.prepare("INSERT INTO reminders VALUES(?,?)").run(id, now);
          database
            .prepare("INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(?,'desk','system',?,?)")
            .run(id, "Still waiting for a price after a day. Sleak Fix can help with the next step.", now);
        }
      })();
    } catch (error) {
      console.error("[visits] couldn't look for texts to send", error);
    } finally {
      busy = false;
    }
  };
  holder.__sleakfixVisitTimer = setInterval(() => void look(), every);
}