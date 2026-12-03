import { db } from "@/server/app";
import { clientIp, handle, json, requireCustomer } from "@/server/http";
import { assertUploadRoom, receiveUpload } from "@/server/media-http";
import { limitUploads, takeUpload } from "@/server/parts-http";
import { CUSTOMER_ACCOUNT_BASE, customerAccountPending } from "@/server/views";

/** Photos already uploaded for a job that hasn't been sent yet, so a form that was left can be picked up again. */
export const GET = handle(async () => {
  const account = await requireCustomer();
  return json({ media: customerAccountPending(db(), account) });
});

/** A photo or video for the job a signed-in customer is writing. Body is the raw file, or one part of a video. */
export const POST = handle(async (request) => {
  const account = await requireCustomer();
  limitUploads(request, "upload", `${account.id}:${clientIp(request)}`, 60, 10 * 60_000);
  const owner = { accountId: account.id };
  return takeUpload(request, {
    owner: `account:${account.id}`,
    before: () => assertUploadRoom(request, owner),
    finish: async (file) => ({ media: await receiveUpload(request, owner, CUSTOMER_ACCOUNT_BASE, file) }),
  });
});
