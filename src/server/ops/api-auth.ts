import "server-only";
import { NextResponse } from "next/server";
import { getServerCtx } from "@/server/auth/server-ctx";
import type { AuthCtx } from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";

export async function requireApiAuth(perm?: Permission): Promise<{ ctx: AuthCtx } | { res: NextResponse }> {
  const ctx = await getServerCtx();
  if (!ctx || ctx.twoFactorPending) {
    return { res: NextResponse.json({ error: "Требуется авторизация" }, { status: 401 }) };
  }
  if (perm && !ctx.permissions.has(perm)) {
    return { res: NextResponse.json({ error: "Недостаточно прав" }, { status: 403 }) };
  }
  return { ctx };
}

export function primaryLegalEntityId(ctx: AuthCtx): string {
  const id = ctx.legalEntityIds[0];
  if (!id) throw new Error("У пользователя нет доступных юрлиц");
  return id;
}

export function toJsonSafe<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
}
