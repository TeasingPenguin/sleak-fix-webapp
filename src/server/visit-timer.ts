import { db } from "./app";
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
  const look = async () => {
    // One look at a time: a slow sender mustn't pile them up.
    if (busy) return;
    busy = true;
    try {
      await sendVisitTexts(db(), Date.now());
    } catch (error) {
      console.error("[visits] couldn't look for texts to send", error);
    } finally {
      busy = false;
    }
  };
  holder.__sleakfixVisitTimer = setInterval(() => void look(), every);
}
