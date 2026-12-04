import { createDispatcher } from "@/server/api/router";
import { routes } from "@/server/api/routes";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import type { RoleCode } from "@/lib/labels";

const dispatch = createDispatcher(routes);
const BASE = "http://hlebno.test";

export interface Client {
  cookie: string | null;
  call<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: T; res: Response }>; // eslint-disable-line @typescript-eslint/no-explicit-any
}


/** Обновляет cookie по имени (как браузер), не затирая остальные. Пустое значение или Max-Age=0 — удаление. */
function mergeCookie(current: string | null, setCookie: string): string | null {
  const attrs = setCookie.split(";").map((s) => s.trim());
  const pair = attrs[0] ?? "";
  const eq = pair.indexOf("=");
  const name = eq >= 0 ? pair.slice(0, eq) : pair;
  const value = eq >= 0 ? pair.slice(eq + 1) : "";
  const maxAge = attrs.find((a) => a.toLowerCase().startsWith("max-age="));
  const expired = value === "" || (maxAge != null && Number(maxAge.split("=")[1]) === 0);
  const map = new Map<string, string>();
  if (current) {
    for (const part of current.split(";")) {
      const s = part.trim();
      const i = s.indexOf("=");
      if (i > 0) map.set(s.slice(0, i), s.slice(i + 1));
    }
  }
  if (expired) map.delete(name);
  else if (name) map.set(name, value);
  const out = [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  return out || null;
}

export function client(): Client {
  const c: Client = {
    cookie: null,
    async call(method, path, body, headers = {}) {
      const isForm = body instanceof FormData;
      const req = new Request(BASE + "/api/v1" + path, {
        method,
        headers: {
          host: "hlebno.test",
          ...(body && !isForm ? { "content-type": "application/json" } : {}),
          ...(method !== "GET" ? { origin: BASE } : {}),
          ...(c.cookie ? { cookie: c.cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      });
      const res = await dispatch(req);
      for (const set of res.headers.getSetCookie()) c.cookie = mergeCookie(c.cookie, set);
      const type = res.headers.get("content-type") ?? "";
      const data = type.includes("json") ? await res.clone().json() : null;
      return { status: res.status, data, res };
    },
  };
  return c;
}

export const PASSWORD = "Test-Password-123";

/** Создаёт пользователя с ролью и (опционально) доступом к юрлицам, возвращает авторизованный клиент. */
export async function userClient(role: RoleCode, opts: { entities?: string[]; email?: string; outletId?: string } = {}) {
  const email = opts.email ?? `${role.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const user = await db.user.create({
    data: {
      email, name: `Тест ${role}`, role, passwordHash: await hashPassword(PASSWORD),
      memberships: { create: (opts.entities ?? []).map((legalEntityId) => ({ legalEntityId })) },
    },
  });
  if (opts.outletId) {
    const o = await db.outlet.findUniqueOrThrow({ where: { id: opts.outletId } });
    await db.employee.create({ data: { userId: user.id, outletId: o.id, legalEntityId: o.legalEntityId, fullName: user.name, position: "Тестовая должность" } });
  }
  const c = client();
  const r = await c.call("POST", "/auth/login", { email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login failed ${r.status}`);
  return { c, user };
}

export async function ownerClient() {
  const c = client();
  const r = await c.call("POST", "/auth/login", { email: "owner@test.local", password: "Owner-Test-Pass-1" });
  if (r.status !== 200) throw new Error("owner login failed: " + JSON.stringify(r.data));
  return c;
}

/** Продавец на кассе точки: браузер отмечен кассой этой точки, вход по имени и PIN (в обычном кабинете касса рядовым недоступна). */
export async function terminalSeller(outletId: string, role: RoleCode = "SELLER") {
  const outlet = await db.outlet.findUniqueOrThrow({ where: { id: outletId } });
  const u = await userClient(role, { entities: [outlet.legalEntityId] });
  await db.user.update({ where: { id: u.user.id }, data: { posPinHash: await hashPassword("4826") } });
  const owner = await ownerClient();
  const r = await owner.call("POST", "/pos/terminals", { outletId });
  if (r.status !== 201) throw new Error("terminal failed " + r.status);
  const token = owner.cookie?.split("; ").find((x) => x.startsWith("hos_terminal="))?.slice("hos_terminal=".length);
  const c = client();
  c.cookie = `hos_terminal=${token}`;
  const l = await c.call("POST", "/terminal/login", { userId: u.user.id, pin: "4826" });
  if (l.status !== 200) throw new Error("terminal login failed " + l.status);
  return { c, user: u.user };
}
