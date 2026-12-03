import { db, idChecksRoot } from "@/server/app";
import { listEvents } from "@/server/events";
import { handle, json, requireAdmin } from "@/server/http";
import { idChecksWaiting, sweepIdChecksNowAndThen } from "@/server/idchecks";
import { hasDemoData } from "@/server/seed";
import { codesToPassOn } from "@/server/signups";

export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  // How many people are sitting waiting for a code only the admin can give them: this is polled, so it is how the admin gets to hear.
  // The same goes for people who have sent their ID to be looked at. And since this is asked for all day long,
  // it is also what gets anything that has been kept too long deleted, once an hour.
  sweepIdChecksNowAndThen(db(), idChecksRoot(), now);
  return json({ events: listEvents(db(), 60), hasDemoData: hasDemoData(db()), codesToPassOn: codesToPassOn(db(), now), idChecksWaiting: idChecksWaiting(db()), now });
});
