import { db } from "../db";
import { audit } from "../audit";
import { assertPerm, type AuthCtx } from "../auth/context";
import { forbidden } from "../errors";

export async function getSetting<T>(key: string): Promise<T | null> {
  const s = await db.appSetting.findUnique({ where: { key } });
  return (s?.value as T) ?? null;
}

const OWNER_ONLY = new Set(["ai.allowExternal"]);
const ALLOWED = new Set(["ai.allowExternal", "onboarding.dismissed", "company.displayName", "telegram.notifyOrders", "telegram.notifyApprovals", "telegram.notifyMessenger"]);

export async function setSetting(ctx: AuthCtx, key: string, value: unknown) {
  assertPerm(ctx, "settings.manage");
  if (!ALLOWED.has(key)) throw forbidden("Неизвестная настройка");
  if (OWNER_ONLY.has(key) && ctx.user.role !== "OWNER" && ctx.user.role !== "CEO") throw forbidden("Эту настройку меняет собственник или генеральный директор");
  const before = await getSetting(key);
  await db.appSetting.upsert({ where: { key }, create: { key, value: value as never }, update: { value: value as never } });
  await audit(ctx, "setting.updated", "setting", key, { summary: key, before: { value: before }, after: { value } });
  return { ok: true };
}

export async function listSettings(ctx: AuthCtx) {
  assertPerm(ctx, "settings.manage");
  const rows = await db.appSetting.findMany();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
