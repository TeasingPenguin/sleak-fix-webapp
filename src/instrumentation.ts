/**
 * Runs once when the server starts. Only the built app sends texts and moves
 * files: `npm run dev` reads the live settings and the live data, and must do neither.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { startVisitTimer } = await import("./server/visit-timer");
    startVisitTimer();
    const { startKeeper } = await import("./server/keeper-timer");
    startKeeper();
  }
}
