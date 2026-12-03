import { apiKeySchema } from "@/lib/schemas";
import { createApiKey, listApiKeys } from "@/server/apikeys";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";

export const GET = handle(async () => {
  await requireAdmin();
  return json({ keys: listApiKeys(db()), now: Date.now() });
});

/** Makes a key. This answer is the only place it is ever shown. */
export const POST = handle(async (request) => {
  await requireAdmin();
  const { name } = await readJson(request, apiKeySchema);
  return json(createApiKey(db(), name, Date.now()), { status: 201 });
});
