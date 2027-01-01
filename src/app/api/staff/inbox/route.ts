import { handle } from "@/server/http";
import { unauthorized } from "@/server/errors";
import { currentStaff } from "@/server/session";
import { chatHttp } from "@/server/chat-http";
export const GET = handle(async (req) => {
  const person = await currentStaff();
  if (!person || person.role !== "support") throw unauthorized();
  return chatHttp(req, { role: "staff", id: person.id });
});
export const POST = GET;
