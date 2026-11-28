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
