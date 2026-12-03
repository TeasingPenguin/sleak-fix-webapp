import { customerProfileSchema } from "@/lib/schemas";
import { meDTO, updateAccountProfile } from "@/server/accounts";
import { db } from "@/server/app";
import { handle, json, readJson, requireCustomer } from "@/server/http";

/** A customer changing the name and number their next job starts with. */
export const PUT = handle(async (request) => {
  const account = await requireCustomer();
  const patch = await readJson(request, customerProfileSchema);
  return json({ me: meDTO(db(), updateAccountProfile(db(), account.id, patch, Date.now())) });
});
