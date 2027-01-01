import { handle, requireCustomer } from "@/server/http";
import { chatHttp } from "@/server/chat-http";
export const GET = handle(async (req) => {
  const a = await requireCustomer();
  return chatHttp(req, { role: "customer", id: a.id });
});
export const POST = GET;
