import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as terminal from "../services/terminal";
import * as pos from "../services/pos";
import * as pairing from "../services/terminal-pairing";
import { clientIp, cookieOptions, ctxFromRequest, readCookie, SESSION_COOKIE } from "../auth/context";
import { pinSchema } from "@/lib/schemas-pos";
import { IDLE_LOCK_OPTIONS, TERMINAL_COOKIE, TERMINAL_COOKIE_DAYS } from "@/lib/pos/terminal";

const id = z.string().min(1).max(40);
const idleMin = z.number().int().refine((v) => (IDLE_LOCK_OPTIONS as readonly number[]).includes(v), "Недопустимое время блокировки");
const terminalToken = (req: Request) => readCookie(req.headers.get("cookie"), TERMINAL_COOKIE);

/** JSON-ответ с несколькими Set-Cookie. */
function withCookies(data: unknown, cookies: string[], status = 200) {
  const h = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(JSON.stringify(data), { status, headers: h });
}
/** Выключение режима кассы: снимаем cookie кассы и сессию, открытую на ней (сервер её уже завершил). */
async function turnOff(req: Request, creds: { email?: string | null; password?: string | null } | null) {
  const ctx = await ctxFromRequest(req);
  await terminal.forgetCurrentTerminal(ctx, terminalToken(req), creds, clientIp(req));
  return withCookies({ ok: true }, [setCookie(TERMINAL_COOKIE, "", 0), ...(ctx?.terminal ? [setCookie(SESSION_COOKIE, "", 0)] : [])]);
}
const setCookie = (name: string, value: string, maxAgeSec: number) => `${name}=${value}; ${cookieOptions(maxAgeSec)}`;

export const terminalRoutes: RouteDef[] = [
  r({
    method: "GET", path: "/terminal", tag: "POS", summary: "Экран «Добро пожаловать» кассы точки: точка и кассиры (по cookie кассы)", auth: false,
    handler: ({ req }) => terminal.terminalState(terminalToken(req)),
  }),
  r({
    method: "POST", path: "/terminal/login", tag: "POS", summary: "Вход кассира на кассе точки по имени и PIN", auth: false, limit: "login",
    body: z.object({ userId: id, pin: pinSchema }),
    handler: async ({ req, body }) => {
      const res = await terminal.pinLogin(terminalToken(req), body.userId, body.pin, {
        ip: clientIp(req), userAgent: req.headers.get("user-agent"), previousSessionToken: readCookie(req.headers.get("cookie"), SESSION_COOKIE),
      });
      return withCookies({ cashier: res.cashier }, [setCookie(SESSION_COOKIE, res.token, res.ttlSec), setCookie(pos.POS_CASHIER_COOKIE, "", 0)]);
    },
  }),
  r({
    method: "POST", path: "/terminal/unlock", tag: "POS", summary: "Разблокировать кассу после простоя (PIN или пароль того же сотрудника)",
    body: z.object({ pin: pinSchema.nullish(), password: z.string().min(1).max(200).nullish() }),
    handler: ({ ctx, body }) => terminal.unlock(ctx, body),
  }),
  r({
    method: "DELETE", path: "/terminal", tag: "POS", summary: "Выключить режим кассы в этом браузере (руководитель, вошедший на кассе)", auth: false,
    handler: ({ req }) => turnOff(req, null),
  }),
  r({
    method: "POST", path: "/terminal/off", tag: "POS", summary: "Выключить режим кассы: подтверждение email и паролем руководителя", auth: false, limit: "login",
    body: z.object({ email: z.string().trim().min(3).max(200).nullish(), password: z.string().min(1).max(200).nullish() }),
    handler: ({ req, body }) => turnOff(req, body),
  }),

  r({
    method: "POST", path: "/terminal/pair", tag: "POS", summary: "Программа «Хлебно Касса»: обмен одноразового кода на ключ кассы", auth: false, limit: "login",
    body: z.object({ code: z.string().trim().min(1).max(12), deviceName: z.string().trim().max(80).nullish() }),
    handler: async ({ req, body }) => {
      const res = await pairing.exchangePairing(body, { ip: clientIp(req) });
      return new Response(JSON.stringify({ terminalKey: res.token, terminal: res.terminal }), { status: 201, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    },
  }),
  r({ method: "GET", path: "/pos/terminals/pairings", tag: "POS", summary: "Действующие коды привязки программы кассы", handler: ({ ctx }) => pairing.listPairings(ctx) }),
  r({
    method: "POST", path: "/pos/terminals/pairings", tag: "POS", summary: "Выпустить одноразовый код привязки программы «Хлебно Касса»", created: true,
    body: z.object({ outletId: id, name: z.string().trim().max(80).nullish() }),
    handler: ({ ctx, body }) => pairing.createPairing(ctx, body),
  }),
  r({ method: "POST", path: "/pos/terminals/pairings/:id/regenerate", tag: "POS", summary: "Отменить код и выпустить новый", created: true, handler: ({ ctx, params }) => pairing.regeneratePairing(ctx, params.id) }),
  r({ method: "DELETE", path: "/pos/terminals/pairings/:id", tag: "POS", summary: "Отменить код привязки", handler: ({ ctx, params }) => pairing.cancelPairing(ctx, params.id) }),
  r({ method: "GET", path: "/pos/terminals", tag: "POS", summary: "Кассовые компьютеры точек", handler: ({ ctx, req }) => terminal.listTerminals(ctx, terminalToken(req)) }),
  r({
    method: "POST", path: "/pos/terminals", tag: "POS", summary: "Сделать этот браузер кассой точки", created: true,
    body: z.object({ outletId: id, name: z.string().trim().max(80).nullish(), idleLockMin: idleMin.nullish() }),
    handler: async ({ ctx, req, body }) => {
      const res = await terminal.registerTerminal(ctx, body, terminalToken(req));
      return withCookies({ terminal: res.terminal }, [setCookie(TERMINAL_COOKIE, res.token, TERMINAL_COOKIE_DAYS * 86400)], 201);
    },
  }),
  r({
    method: "PATCH", path: "/pos/terminals/:id", tag: "POS", summary: "Название кассы и блокировка при простое",
    body: z.object({ name: z.string().trim().max(80).nullish(), idleLockMin: idleMin.nullish() }),
    handler: ({ ctx, params, body }) => terminal.updateTerminal(ctx, params.id, body),
  }),
  r({ method: "DELETE", path: "/pos/terminals/:id", tag: "POS", summary: "Отключить кассу (все её сессии завершаются)", handler: ({ ctx, params }) => terminal.revokeTerminal(ctx, params.id) }),
];

