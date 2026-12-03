import { isIdPart } from "@/lib/idcheck";
import { db, idChecksRoot, secret } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireAdmin } from "@/server/http";
import { idCheckFor, readIdFile } from "@/server/idchecks";

type Ctx = { params: Promise<{ id: string; part: string }> };

/**
 * One of the two pictures, for the admin to look at. This is the only way
 * either ever leaves the server. Nothing may keep a copy on the way: not a
 * shared cache, and not the admin's own browser once the page has gone.
 */
export const GET = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id, part } = await params;
  if (!isIdPart(part)) throw notFound();
  const check = idCheckFor(db(), id);
  const key = check ? check[`${part}_key`] : null;
  if (!check || !key) throw notFound("That picture isn't there any more.");
  const bytes = await readIdFile(idChecksRoot(), secret(), id, part, key);
  if (!bytes) throw notFound("That picture couldn't be opened.");
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": check[`${part}_mime`] ?? "image/jpeg",
      "content-disposition": "inline",
      "cache-control": "no-store, private",
      // (next.config.ts gives this address a policy of its own: opened as a page, it can do nothing at all.)
    },
  });
});
