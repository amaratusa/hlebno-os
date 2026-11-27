/**
 * Кассовый компьютер точки: общие правила для сервера и браузера.
 * Касса блокируется после простоя, разделы «Ещё» показываются только по правам сотрудника.
 */

export const TERMINAL_COOKIE = "hos_terminal";
/** Срок cookie кассы в браузере (браузеры ограничивают ~400 днями). */
export const TERMINAL_COOKIE_DAYS = 400;
/** Сессия кассира по PIN: не дольше рабочего дня. */
export const PIN_SESSION_TTL_MS = 14 * 3600 * 1000;
export const DEFAULT_IDLE_LOCK_MIN = 5;
export const IDLE_LOCK_OPTIONS = [0, 1, 2, 3, 5, 10, 15, 30] as const;

/** Пора ли блокировать кассу. minutes = 0 — блокировка выключена. */
export function shouldIdleLock(lastActivityAt: number, now: number, minutes: number): boolean {
  if (!minutes || minutes <= 0) return false;
  return now - lastActivityAt >= minutes * 60_000;
}

/** Через сколько миллисекунд наступит блокировка (для таймера); null — не наступит. */
export function msUntilIdleLock(lastActivityAt: number, now: number, minutes: number): number | null {
  if (!minutes || minutes <= 0) return null;
  return Math.max(0, lastActivityAt + minutes * 60_000 - now);
}

export interface PosSection { key: string; href: string; label: string; anyOf: string[] }

/** Разделы системы, которые кассир открывает поверх кассы («Ещё»). */
export const POS_MORE_SECTIONS: PosSection[] = [
  { key: "earnings", href: "/earnings", label: "Мой заработок", anyOf: ["earnings.own"] },
  { key: "receipts", href: "/sales/receipts", label: "Чеки и продажи", anyOf: ["sales.view"] },
  { key: "orders", href: "/orders", label: "Заказы", anyOf: ["orders.view"] },
  { key: "writeoffs", href: "/warehouse/write-offs", label: "Списания", anyOf: ["warehouse.writeoff", "warehouse.view", "warehouse.edit"] },
  { key: "stock", href: "/warehouse", label: "Остатки", anyOf: ["warehouse.view"] },
  { key: "schedule", href: "/staff/schedule", label: "График смен", anyOf: ["staff.view"] },
  { key: "documents", href: "/documents", label: "Документы и инструкции", anyOf: ["documents.view"] },
  { key: "customers", href: "/customers", label: "Клиенты", anyOf: ["customers.view"] },
  { key: "assortment", href: "/assortment", label: "Ассортимент и цены", anyOf: ["assortment.view"] },
];

/** Разделы, которые кассир по PIN может открыть на кассе (касса и шторки поверх неё). Всё остальное — назад в кассу. */
export const PIN_ALLOWED_PREFIXES = ["/pos", "/terminal", "/messenger", "/tasks", ...POS_MORE_SECTIONS.map((s) => s.href)];

export function isPinAllowedPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const p = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return PIN_ALLOWED_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`));
}

export function posNav(perms: Iterable<string>) {
  const set = new Set(perms);
  return {
    messenger: set.has("messenger.use"),
    tasks: set.has("tasks.view") || set.has("tasks.edit"),
    more: POS_MORE_SECTIONS.filter((s) => s.anyOf.some((p) => set.has(p))).map(({ key, href, label }) => ({ key, href, label })),
  };
}

export type PosNav = ReturnType<typeof posNav>;
