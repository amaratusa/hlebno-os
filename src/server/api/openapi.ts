import { z } from "zod";
import { routes } from "./routes";

/** OpenAPI 3.1 из реестра маршрутов: схемы тел запросов берутся из тех же Zod-схем, что и валидация. */
export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const p = "/api/v1" + r.path.replace(/:(\w+)/g, "{$1}");
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    let requestBody: unknown;
    if (r.body) {
      requestBody = { required: true, content: { "application/json": { schema: z.toJSONSchema(r.body, { io: "input", unrepresentable: "any" }) } } };
    } else if (r.patch) {
      requestBody = { content: { "application/json": { schema: { type: "object", description: "Частичное обновление: поля полной схемы создания" } } } };
    } else if (r.multipart) {
      requestBody = { content: { "multipart/form-data": { schema: { type: "object" } } } };
    }
    paths[p] ??= {};
    paths[p][r.method.toLowerCase()] = {
      tags: [r.tag],
      summary: r.summary,
      parameters: params.length ? params : undefined,
      requestBody,
      security: r.auth === false ? [] : [{ session: [] }],
      responses: {
        [r.created ? "201" : "200"]: { description: "Успех" },
        "400": { description: "Ошибка валидации" },
        "401": { description: "Нет сессии" },
        "403": { description: "Недостаточно прав" },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "ХЛЕБНО OS API", version: "1.0.0", description: "Внутренний REST API. Денежные суммы — целые копейки (поля *Kop). Даты — YYYY-MM-DD." },
    components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "hos_session" } } },
    paths,
  };
}
