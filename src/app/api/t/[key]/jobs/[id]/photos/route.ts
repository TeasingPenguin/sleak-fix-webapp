import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { resolveKey } from "@/server/storage";
import { db, uploadsRoot } from "@/server/app";
import { badRequest, notFound } from "@/server/errors";
import { handle, json, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { receiveWorkFile } from "@/server/media-http";
import { limitUploads, takeUpload } from "@/server/parts-http";
import { deleteKeys } from "@/server/storage";
import { canTradesmanSee } from "@/server/views";
import { addWorkPhoto, assertRoomForWorkPhoto, isWorkPhase, workPhotoDTO } from "@/server/workphotos";

type Ctx = { params: Promise<{ key: string; id: string }> };

/**
 * A before or after photo or video of the work, sent by the tradesman who has the job
 * (or by the admin for them). The body of the request is the file; `phase`
 * in the address says which half it belongs to. A PIN is enough: it is part
 * of doing the job, like booking it in.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  const phase = request.nextUrl.searchParams.get("phase");
  if (!isWorkPhase(phase)) throw badRequest("Say whether it's a before or an after photo.");
  const kind = request.nextUrl.searchParams.get("kind") === "video" ? "video" : "image";
  const attempt = request.nextUrl.searchParams.get("uploadId");
  if (attempt && !/^[a-f0-9-]{36}$/.test(attempt)) throw badRequest("Invalid upload reference.");
  const existing = () =>
    attempt
      ? (db().prepare("SELECT * FROM work_photos WHERE job_id=? AND tradesman_id=? AND phase=? AND upload_id=?").get(id, tradesman.id, phase, attempt) as
          import("@/server/db").WorkPhotoRow | undefined)
      : undefined;
  const prior = existing();
  if (prior) return json(workPhotoDTO(prior, `/api/t/${tradesman.url_key}/jobs/${job.id}/photos`), { status: 201 });
  limitUploads(request, "work-photo", tradesman.id, 60, 10 * 60_000);

  // Checked before the file is taken, so somebody else's job (or a full set) costs no disk, and again once it has arrived.
  return takeUpload(request, {
    owner: `work:${tradesman.id}`,
    before: () => assertRoomForWorkPhoto(db(), job, tradesman, phase, kind),
    finish: async (file) => {
      const stored = await receiveWorkFile(request, kind, file);
      try {
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(resolveKey(uploadsRoot(), stored.fileKey)!)) hash.update(chunk);
        const duplicate = existing();
        if (duplicate) {
          await deleteKeys(uploadsRoot(), [stored.fileKey]);
          return workPhotoDTO(duplicate, `/api/t/${tradesman.url_key}/jobs/${job.id}/photos`);
        }
        const row = addWorkPhoto(
          db(),
          job,
          tradesman,
          { phase, attempt, digest: hash.digest("hex"), mime: stored.mime, fileKey: stored.fileKey, bytes: stored.bytes },
          via,
          Date.now(),
        );
        return workPhotoDTO(row, `/api/t/${tradesman.url_key}/jobs/${job.id}/photos`);
      } catch (error) {
        await deleteKeys(uploadsRoot(), [stored.fileKey]);
        throw error;
      }
    },
  });
});
