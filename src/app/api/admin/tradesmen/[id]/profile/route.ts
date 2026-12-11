import { profileAdminSchema } from "@/lib/schemas";
import { db, idChecksRoot } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { clearIdCheck, deleteIdFiles } from "@/server/idchecks";
import { checkLink, checkPhoto, decideProof, profileView, setFigures, setIdVerified } from "@/server/proofs";
import { getTradesman } from "@/server/tradesmen";
import { clearBioTick } from "@/server/biometric";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The things only the admin can do to a tradesman's profile: confirm a link
 * they added is really theirs, pass a photo they added, type figures in for a
 * link nothing can look up, and tick (or untick) that their ID has been seen.
 * These are what a customer is asked to trust, so none of them is the
 * tradesman's to set.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const tradesman = getTradesman(db(), id);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  const input = await readJson(request, profileAdminSchema);
  const now = Date.now();
  if (input.action === "decide") decideProof(db(), tradesman, input.what, input.decision, input.seen, now);
  else if (input.action === "check") checkLink(db(), id, input.kind, input.checked, now);
  else if (input.action === "figures") setFigures(db(), id, input.kind, { rating: input.rating, reviewCount: input.reviewCount, foundedOn: input.foundedOn }, now, input.seen);
  else if (input.action === "photo") checkPhoto(db(), id, input.checked, now);
  else if (input.action === "bio-clear") clearBioTick(db(), tradesman, now);
  else {
    setIdVerified(db(), tradesman, input.verified, "admin", now);
    // Ticked because the admin has seen their ID some other way: anything they sent in for checking isn't needed now.
    if (input.verified) await deleteIdFiles(idChecksRoot(), clearIdCheck(db(), id));
  }
  return json(profileView(db(), getTradesman(db(), id) ?? tradesman, "admin", now));
});
