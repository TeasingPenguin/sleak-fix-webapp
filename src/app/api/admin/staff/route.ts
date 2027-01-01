import { z } from "zod";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { hashPassword } from "@/server/crypto";
import { newId } from "@/server/ids";
import { conflict } from "@/server/errors";
import { staffView } from "@/server/views";
const input = z.union([z.object({ name: z.string().trim().min(3).max(64), password: z.string().min(14).max(128) }), z.object({ disable: z.string().min(1) })]);
export const GET = handle(async () => {
  await requireAdmin();
  return json(staffView(db()));
});
export const POST = handle(async (req) => {
  await requireAdmin();
  const x = await readJson(req, input);
  if ("disable" in x) db().prepare("UPDATE staff SET active=0 WHERE id=?").run(x.disable);
  else if (
    !db()
      .prepare("INSERT OR IGNORE INTO staff(id,name,hash) VALUES(?,?,?)")
      .run(newId(), x.name, await hashPassword(x.password)).changes
  )
    throw conflict("Choose another staff name.");
  return json(staffView(db()));
});
