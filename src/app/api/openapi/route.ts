import { buildOpenApi } from "@/server/api/openapi";
import { ctxFromRequest } from "@/server/auth/context";

export async function GET(req: Request) {
  // Спецификация доступна только авторизованным пользователям.
  const ctx = await ctxFromRequest(req);
  if (!ctx || ctx.twoFactorPending) return Response.json({ error: { code: "unauthorized", message: "Требуется вход" } }, { status: 401 });
  return Response.json(buildOpenApi());
}
