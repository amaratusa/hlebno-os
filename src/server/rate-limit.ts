import { AppError } from "./errors";

/**
 * Ограничение частоты запросов (фиксированное окно, в памяти процесса).
 * Для одного экземпляра приложения этого достаточно; при нескольких экземплярах
 * лимиты дополнительно задаются на обратном прокси (см. SECURITY.md).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();
let lastSweep = Date.now();
let nextSharedSweep = 0;
let nextSharedWarning = 0;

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
  nextSharedSweep = 0;
  nextSharedWarning = 0;
}

/**
 * Окно, общее для всех экземпляров сервера (таблица RateLimitBucket). Для попыток входа, PIN касс и паролей:
 * на serverless каждый экземпляр держит свою память, и без общей таблицы лимит умножается на число экземпляров.
 * Локальное окно — ранний отказ, но разрешение всегда требует решения из общей базы.
 * Ключ хранится в виде хэша, чтобы в таблице не оседали email.
 */
export async function hitShared(key: string, l: Limit, now = Date.now(), opts?: { requireShared?: boolean }): Promise<number | null> {
  const strict = opts?.requireShared === true;
  if (!rateLimitEnabled() && process.env.NODE_ENV === "test") return null;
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
    const row = rows[0];
    const count = Number(row?.count);
    const resetMs = row ? new Date(row.resetAt).getTime() : NaN;
    if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(resetMs) || resetMs <= now) {
      throw new Error("Shared rate-limit counter is invalid");
    }
    const wait = count > l.limit ? Math.max(1, Math.ceil((resetMs - now) / 1000)) : null;
    // Очистка дробится на небольшие порции и не отменяет уже вычисленный ответ.
    if (now >= nextSharedSweep) {
      nextSharedSweep = now + 60_000;
      try {
        await db.$executeRaw`
          DELETE FROM "RateLimitBucket"
          WHERE "key" IN (
            SELECT "key" FROM "RateLimitBucket" WHERE "resetAt" < ${new Date(now - 3_600_000)}
            ORDER BY "resetAt" LIMIT 1000
          )`;
      } catch {
        console.warn("[rate-limit] Очистка просроченных счётчиков отложена");
      }
    }
    return wait;
  } catch {
    if (now >= nextSharedWarning) {
      nextSharedWarning = now + 60_000;
      console.warn("[rate-limit] Общее окно недоступно; попытки с обязательной проверкой отклоняются");
    }
    throw new AppError(503, strict ? "Привязка кассы временно недоступна. Повторите позже." : "Проверка безопасности временно недоступна. Повторите позже.", "shared_rate_limit_unavailable");
  }
}
