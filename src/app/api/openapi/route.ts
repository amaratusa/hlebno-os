import { buildOpenApi } from "@/server/api/openapi";
import { ctxFromRequest } from "@/server/auth/context";

export async function GET(req: Request) {
  // Спецификация доступна только авторизованным пользователям.
  if (!(await ctxFromRequest(req))) return Response.json({ error: { code: "unauthorized", message: "Требуется вход" } }, { status: 401 });
  return Response.json(buildOpenApi());
}
