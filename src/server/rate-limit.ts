import { AppError } from "./errors";

/**
 * Ограничение частоты запросов (фиксированное окно, в памяти процесса).
 * Для одного экземпляра приложения этого достаточно; при нескольких экземплярах
 * лимиты дополнительно задаются на обратном прокси (см. SECURITY.md).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();
let lastSweep = Date.now();

export interface Limit { limit: number; windowMs: number }

export const LIMITS = {
  api: { limit: 600, windowMs: 60_000 },
  login: { limit: 10, windowMs: 60_000 },
  loginEmail: { limit: 20, windowMs: 15 * 60_000 },
  twoFactor: { limit: 10, windowMs: 5 * 60_000 },
  forgot: { limit: 5, windowMs: 15 * 60_000 },
  reset: { limit: 10, windowMs: 15 * 60_000 },
  publicApi: { limit: 120, windowMs: 60_000 },
  ai: { limit: 20, windowMs: 60_000 },
  /** Попытки PIN кассира/управляющего на одного сотрудника. */
  pin: { limit: 8, windowMs: 5 * 60_000 },
  /** Опрос экрана покупателя по ссылке (1.5 с → ~40/мин). */
  displayView: { limit: 180, windowMs: 60_000 },
  /** Подбор короткого кода экрана. */
  displayCode: { limit: 20, windowMs: 5 * 60_000 },
  /** Оценка покупки с экрана покупателя. */
  displayRate: { limit: 30, windowMs: 5 * 60_000 },
} satisfies Record<string, Limit>;

export function rateLimitEnabled() {
  return process.env.RATE_LIMIT !== "off";
}

/** Возвращает null, если запрос разрешён, иначе — число секунд до сброса окна. */
export function hit(key: string, l: Limit, now = Date.now()): number | null {
  if (!rateLimitEnabled()) return null;
  if (now - lastSweep > 60_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    lastSweep = now;
  }
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + l.windowMs });
    return null;
  }
  b.count++;
  if (b.count > l.limit) return Math.ceil((b.resetAt - now) / 1000);
  return null;
}

export function resetRateLimits() {
  buckets.clear();
}

/**
 * Окно, общее для всех экземпляров сервера (таблица RateLimitBucket). Для попыток входа, PIN касс и паролей:
 * на serverless каждый экземпляр держит свою память, и без общей таблицы лимит умножается на число экземпляров.
 * Сначала срабатывает локальное окно (без запроса к базе); если база недоступна — действует только оно.
 * Ключ хранится в виде хэша, чтобы в таблице не оседали email.
 */
export async function hitShared(key: string, l: Limit, now = Date.now(), opts?: { requireShared?: boolean }): Promise<number | null> {
  const strict = opts?.requireShared === true;
  if (!rateLimitEnabled() && (!strict || process.env.NODE_ENV === "test")) return null;
  const local = hit(key, l, now);
  if (local !== null) return local;
  try {
    const [{ db }, { createHash }] = await Promise.all([import("./db"), import("node:crypto")]);
    const k = createHash("sha256").update(key).digest("hex");
    const at = new Date(now);
    const reset = new Date(now + l.windowMs);
    const rows = await db.$queryRaw<{ count: number; resetAt: Date }[]>`
      INSERT INTO "RateLimitBucket" ("key", "count", "resetAt") VALUES (${k}, 1, ${reset})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitBucket"."resetAt" <= ${at} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
        "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= ${at} THEN ${reset} ELSE "RateLimitBucket"."resetAt" END
      RETURNING "count", "resetAt"`;
    if (Math.random() < 0.02) await db.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetAt" < ${new Date(now - 3_600_000)}`;
    const row = rows[0];
    if (!row && strict) throw new Error("Shared rate-limit counter is missing");
    if (row && Number(row.count) > l.limit) return Math.max(1, Math.ceil((new Date(row.resetAt).getTime() - now) / 1000));
    return null;
  } catch {
    if (strict) throw new AppError(503, "Привязка кассы временно недоступна. Повторите позже.", "shared_rate_limit_unavailable");
    return null;
  }
}
