import { roles } from "@/lib/operations";
import { z } from "zod";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { hashPassword } from "@/server/crypto";
import { newId } from "@/server/ids";
import { conflict } from "@/server/errors";
import { staffView } from "@/server/views";
const input = z.union([
  z.object({
    role: z.enum(roles).default("support"),
    region: z.string().trim().toUpperCase().max(5).default(""),
    name: z.string().trim().min(3).max(64),
    password: z.string().min(14).max(128),
  }),
  z.object({ disable: z.string().min(1) }),
]);
export const GET = handle(async () => {
  await requireAdmin();
  return json(staffView(db()));
});
export const POST = handle(async (req) => {
  await requireAdmin();
  const x = await readJson(req, input);
  if ("role" in x && x.role === "regional" && !/^[A-Z]{1,2}[0-9][A-Z0-9]?$/.test(x.region)) throw conflict("Enter the postcode district this manager covers.");
  if ("disable" in x) db().prepare("UPDATE staff SET active=0 WHERE id=?").run(x.disable);
  else if (
    !db()
      .prepare("INSERT OR IGNORE INTO staff(id,name,hash,role,region) VALUES(?,?,?,?,?)")
      .run(newId(), x.name, await hashPassword(x.password), x.role, x.region).changes
  )
    throw conflict("Choose another staff name.");
  db()
    .prepare("INSERT INTO ops_log(actor,activity,subject,detail,at) VALUES(?,?,?,?,?)")
    .run("Super admin", "disable" in x ? "Disabled staff" : "Added " + x.role, "disable" in x ? x.disable : x.name, "", Date.now());
  return json(staffView(db()));
});
