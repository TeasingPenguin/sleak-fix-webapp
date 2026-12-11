/**
 * Runs once when the server starts. Only the built app sends texts, moves
 * files and pays tradesmen through Stripe: `npm run dev` reads the live
 * settings and the live data, and must do none of them.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { startVisitTimer } = await import("./server/visit-timer");
    startVisitTimer();
    const { startKeeper } = await import("./server/keeper-timer");
    startKeeper();
    const { startPayoutTimer } = await import("./server/payouts-timer");
    startPayoutTimer();
  }
}
