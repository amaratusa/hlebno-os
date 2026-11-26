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
      const set = res.headers.get("set-cookie");
      if (set) c.cookie = set.split(";")[0];
      const type = res.headers.get("content-type") ?? "";
      const data = type.includes("json") ? await res.clone().json() : null;
      return { status: res.status, data, res };
    },
  };
  return c;
}

export const PASSWORD = "Test-Password-123";

/** Создаёт пользователя с ролью и (опционально) доступом к юрлицам, возвращает авторизованный клиент. */
export async function userClient(role: RoleCode, opts: { entities?: string[]; email?: string } = {}) {
  const email = opts.email ?? `${role.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const user = await db.user.create({
    data: {
      email, name: `Тест ${role}`, role, passwordHash: await hashPassword(PASSWORD),
      memberships: { create: (opts.entities ?? []).map((legalEntityId) => ({ legalEntityId })) },
    },
  });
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
