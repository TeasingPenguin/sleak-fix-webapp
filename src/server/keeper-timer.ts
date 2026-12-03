import { db, uploadsRoot } from "./app";
import { keepFiles } from "./keeper";
import { r2Config } from "./r2";

const holder = globalThis as { __sleakfixKeeperTimer?: ReturnType<typeof setInterval> };

/** Moves and backs up files for as long as the server is up, if R2 is connected. Started by `instrumentation.ts`. */
export function startKeeper(): void {
  const r2 = r2Config();
  if (!r2 || holder.__sleakfixKeeperTimer) return;
  const set = Number(process.env.KEEP_FILES_EVERY_MS || 30_000);
  const every = Number.isFinite(set) && set >= 500 ? set : 30_000;
  let busy = false;
  const look = async () => {
    // One at a time: a big video can take longer than the gap.
    if (busy) return;
    busy = true;
    try {
      await keepFiles(db(), r2, uploadsRoot(), Date.now());
    } catch (error) {
      console.error("[keeper] couldn't look for files", error);
    } finally {
      busy = false;
    }
  };
  holder.__sleakfixKeeperTimer = setInterval(() => void look(), every);
}
