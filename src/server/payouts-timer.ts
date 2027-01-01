import { db } from "./app";
import { reconcileRefunds } from "./refunds";
import { runPayouts } from "./payouts";

const holder = globalThis as { __sleakfixPayoutTimer?: ReturnType<typeof setInterval> };

/** How often the background looks at payouts to tradesmen (payouts.ts). They are due days ahead, so once a minute is plenty. */
const EVERY_MS = 60_000;

/**
 * Plans and sends Stripe payouts to tradesmen for as long as the server is up,
 * whether or not anybody has the app open. Started by `instrumentation.ts`,
 * once for each server, in the built app only: `npm run dev` reads the live
 * settings and must never move money.
 */
export function startPayoutTimer(): void {
  if (holder.__sleakfixPayoutTimer) return;
  let busy = false;
  const look = async () => {
    // One pass at a time: a slow answer from Stripe mustn't pile them up.
    if (busy) return;
    busy = true;
    try {
      await runPayouts(db(), { now: Date.now() });
      await reconcileRefunds(db(), Date.now());
    } catch (error) {
      console.error("[payouts] couldn't look at payouts", error);
    } finally {
      busy = false;
    }
  };
  holder.__sleakfixPayoutTimer = setInterval(() => void look(), EVERY_MS);
}
