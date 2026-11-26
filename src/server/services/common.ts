import { parseDateOnly } from "@/lib/dates";

/** Поля-даты без времени: в API передаются как YYYY-MM-DD. */
const DATE_ONLY = new Set([
  "date", "paidAt", "dueDate", "deliveryDate", "targetDate", "openingDate", "issuedAt", "validFrom", "recurrenceUntil",
  "expiryDate", "expectedDate", "startDate", "endDate", "validTo", "birthday", "hiredOn", "firedOn", "medicalBookUntil",
  "docDate", "validUntil",
]);

/** Поля «дата и время» (ISO-строка во входных данных). */
const DATE_TIME = new Set(["soldAt", "dueAt", "scheduledAt", "deliveredAt", "pdConsentAt"]);

type Serialized<T> = T extends bigint
  ? number
  : T extends Date
    ? string
    : T extends (infer U)[]
      ? Serialized<U>[]
      : T extends object
        ? { [K in keyof T]: Serialized<T[K]> }
        : T;

/** Преобразовать запись Prisma в JSON-безопасный DTO: BigInt → number (копейки), Date → строка. */
export function serialize<T>(value: T, key = ""): Serialized<T> {
  if (value === null || value === undefined) return value as Serialized<T>;
  if (typeof value === "bigint") {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) throw new Error("Сумма вне диапазона");
    return n as Serialized<T>;
  }
  if (value instanceof Date) {
    return (DATE_ONLY.has(key) ? value.toISOString().slice(0, 10) : value.toISOString()) as Serialized<T>;
  }
  if (Array.isArray(value)) return value.map((v) => serialize(v, key)) as Serialized<T>;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = serialize(v, k);
    return out as Serialized<T>;
  }
  return value as Serialized<T>;
}

/** Обратное преобразование входных данных для Prisma: *Kop → BigInt, даты → Date. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- данные проверены Zod-схемой; Prisma типизирует поля сущности
export function toDb<T extends Record<string, unknown>>(input: T): any {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (k.endsWith("Kop")) out[k] = v === null ? null : BigInt(v as number);
    else if (DATE_ONLY.has(k)) out[k] = v === null ? null : parseDateOnly(v as string);
    else if (DATE_TIME.has(k)) out[k] = v === null ? null : new Date(v as string);
    else out[k] = v;
  }
  return out;
}

/** Значения записи в форме входной схемы (для слияния при PATCH). */
export function asInput(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const s = serialize(record) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = s[k];
  return out;
}

/** Поля, которые реально изменились — для журнала действий. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  const sb = serialize(before) as Record<string, unknown>;
  const sa = serialize(after) as Record<string, unknown>;
  for (const k of Object.keys(sa)) {
    if (k === "updatedAt") continue;
    if (JSON.stringify(sb[k]) !== JSON.stringify(sa[k])) {
      b[k] = sb[k];
      a[k] = sa[k];
    }
  }
  return { before: b, after: a };
}
