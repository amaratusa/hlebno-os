import { z, ZodError, type ZodType } from "zod";
import { AppError, forbidden } from "../errors";
import { clientIp, ctxFromRequest, type AuthCtx } from "../auth/context";
import { hit, LIMITS } from "../rate-limit";
import { assertGuestAllowed } from "../demo";

export type Method = "GET" | "POST" | "PATCH" | "DELETE";

export type AfterResponse = (task: () => Promise<void>) => void;

export interface HandlerArgs<B> {
  req: Request;
  ctx: AuthCtx;
  params: Record<string, string>;
  query: URLSearchParams;
  body: B;
  afterResponse?: AfterResponse;
}

export interface RouteDef<B = unknown> {
  method: Method;
  path: string;
  summary: string;
  tag: string;
  /** false — маршрут доступен без входа (логин). */
  auth?: boolean;
  /** Разрешить сессию, ожидающую второй фактор. */
  allowPending2fa?: boolean;
  allowFactorSetup?: boolean;
  body?: ZodType<B>;
  /** Тело PATCH: произвольный объект, валидация полной схемой после слияния с текущей записью. */
  patch?: boolean;
  /** multipart/form-data — обработчик сам читает req.formData(). */
  multipart?: boolean;
  maxBodyBytes?: number;
  /** Ответ 201 Created. */
  created?: boolean;
  /** Дополнительный лимит частоты (по IP) для чувствительных маршрутов. */
  limit?: keyof typeof LIMITS;
  handler: (args: HandlerArgs<B>) => Promise<unknown>;
}

export function defineRoute<B>(def: RouteDef<B>): RouteDef<unknown> {
  return def as RouteDef<unknown>;
}

function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) {
      // Точка допустима только в ключах системных настроек (например, ai.allowExternal).
      const valid = /^[\w-]{1,64}$/.test(s[i]) ||
        (pattern === "/settings/:key" && s[i].length <= 64 && /^[a-z][a-zA-Z]*\.[a-zA-Z][a-zA-Z]*$/.test(s[i]));
      if (!valid) return null;
      params[p[i].slice(1)] = s[i];
    } else if (p[i] !== s[i]) return null;
  }
  return params;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? Number(v) : v)), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return json({ error: { code: e.code, message: e.message, details: e.details } }, e.status);
  if (e instanceof ZodError) {
    const first = e.issues[0];
    return json({ error: { code: "validation", message: first ? `${first.path.join(".") || "Данные"}: ${first.message}` : "Ошибка валидации", details: z.flattenError(e) } }, 400);
  }
  const code = (e as { code?: string })?.code;
  if (code === "P2034") return json({ error: { code: "conflict", message: "Запись уже изменена, обновите страницу и повторите" } }, 409);
  if (code === "P2002") return json({ error: { code: "conflict", message: "Запись с такими данными уже существует" } }, 409);
  if (code === "P2003") return json({ error: { code: "conflict", message: "Запись связана с другими данными и не может быть изменена" } }, 409);
  if (code === "P2025") return json({ error: { code: "not_found", message: "Не найдено" } }, 404);
  console.error("[api] unhandled", e);
  return json({ error: { code: "internal", message: "Внутренняя ошибка сервера" } }, 500);
}

/** Явный список для боевого прокси; без него доверяем только текущему origin запроса. */
function checkOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  const allowed = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origin) {
    if (site === "cross-site" || site === "same-site") throw forbidden("Запрос без доверенного Origin");
    return;
  }
  if (allowed.includes(origin)) return;
  if (site === "cross-site" || origin !== new URL(req.url).origin) throw forbidden("Запрос с чужого домена отклонён");
}

async function boundedBody(req: Request, limit: number): Promise<ArrayBuffer> {
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > limit) throw new AppError(413, "Слишком большой запрос", "too_large");
  const reader = req.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        throw new AppError(413, "Слишком большой запрос", "too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

export function createDispatcher(routes: RouteDef[], prefix = "/api/v1", afterResponse?: AfterResponse) {
  return async function dispatch(req: Request): Promise<Response> {
    try {
      const url = new URL(req.url);
      const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || "/" : url.pathname;
      const method = req.method.toUpperCase() as Method;
      let found: { route: RouteDef; params: Record<string, string> } | null = null;
      let pathMatched = false;
      for (const route of routes) {
        const params = match(route.path, path);
        if (!params) continue;
        pathMatched = true;
        if (route.method === method) {
          found = { route, params };
          break;
        }
      }
      if (!found) return json({ error: { code: pathMatched ? "method_not_allowed" : "not_found", message: pathMatched ? "Метод не поддерживается" : "Маршрут не найден" } }, pathMatched ? 405 : 404);
      const { route, params } = found;
      const ip = clientIp(req) ?? "unknown";
      const wait = hit(`api:${ip}`, LIMITS.api) ?? (route.limit ? hit(`${route.limit}:${ip}`, LIMITS[route.limit]) : null);
      if (wait !== null) {
        return new Response(JSON.stringify({ error: { code: "rate_limited", message: `Слишком много запросов. Повторите через ${wait} с` } }), {
          status: 429,
          headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(wait) },
        });
      }
      if (method !== "GET") checkOrigin(req);
      let ctx: AuthCtx | null = null;
      if (route.auth !== false) {
        ctx = await ctxFromRequest(req);
        if (!ctx) return json({ error: { code: "unauthorized", message: "Требуется вход в систему" } }, 401);
        if (ctx.twoFactorPending && !route.allowPending2fa && !(route.allowFactorSetup && ctx.twoFactorSetupRequired)) return json({ error: { code: "2fa_required", message: "Требуется код двухфакторной аутентификации" } }, 401);
        assertGuestAllowed(ctx, method, path);
      }
      let body: unknown = undefined;
      let handlerRequest = req;
      if (route.multipart) {
        const bytes = await boundedBody(req, route.maxBodyBytes ?? 16 * 1024 * 1024);
        handlerRequest = new Request(req.url, { method: req.method, headers: req.headers, body: bytes });
      } else if (method === "POST" || method === "PATCH") {
        const text = new TextDecoder().decode(await boundedBody(req, route.maxBodyBytes ?? 1_000_000));
        let raw: unknown = {};
        if (text) {
          try {
            raw = JSON.parse(text);
          } catch {
            return json({ error: { code: "bad_json", message: "Некорректный JSON" } }, 400);
          }
        }
        if (route.body) body = route.body.parse(raw);
        else if (route.patch) {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return json({ error: { code: "bad_request", message: "Ожидается объект" } }, 400);
          body = raw;
        } else body = raw;
      }
      const result = await route.handler({ req: handlerRequest, ctx: ctx as AuthCtx, params, query: url.searchParams, body, afterResponse });
      if (result instanceof Response) return result;
      return json(result ?? { ok: true }, route.created ? 201 : 200);
    } catch (e) {
      return errorResponse(e);
    }
  };
}
