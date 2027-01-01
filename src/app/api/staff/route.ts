import { z } from "zod";
import { db } from "@/server/app";
import { verifyPassword } from "@/server/crypto";
import { handle, json, readJson, clientIp } from "@/server/http";
import { rateLimit } from "@/server/guard";
import { unauthorized } from "@/server/errors";
import { currentStaff, setStaff } from "@/server/session";
export const POST = handle(async (req) => {
  rateLimit("staff", clientIp(req), 8, 600000);
  rateLimit("staff-total", "all", 120, 600000);
  const x = await readJson(req, z.object({ name: z.string().trim().max(64), password: z.string().max(128) }));
  const person = db().prepare("SELECT id,hash FROM staff WHERE active=1 AND name=?").get(x.name) as { id: string; hash: string } | undefined;
  if (!person || !(await verifyPassword(x.password, person.hash))) throw unauthorized("Check the staff name and password.");
  await setStaff(person.id);
  return json({ ok: true });
});
export const DELETE = handle(async () => {
  if (!(await currentStaff())) throw unauthorized();
  await setStaff();
  return json({ ok: true });
});
