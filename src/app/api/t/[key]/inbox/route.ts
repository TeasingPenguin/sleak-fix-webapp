import { handle, requireTradeAccount } from "@/server/http";
import { chatHttp } from "@/server/chat-http";
import { forbidden } from "@/server/errors";
export const GET = handle(async (req, ctx: { params: Promise<{ key: string }> }) => {
  const { tradesman, via } = await requireTradeAccount((await ctx.params).key);
  if (via !== "tradesman") throw forbidden();
  return chatHttp(req, { role: "trade", id: tradesman.id });
});
export const POST = GET;
