/**
 * Доменная логика подписки «Утренний хлеб» (пункт 9).
 * Повторяет 2-часовую сетку слотов доставки (утренние слоты 08:00–10:00, 10:00–12:00, 12:00–14:00).
 * Оплата — мок Сбербанка до подключения реальных рекуррентных ключей.
 */
import { z } from "zod";
import { badRequest } from "@/server/errors";

export const MORNING_DELIVERY_SLOTS = [
  { startHour: 8, endHour: 10, label: "08:00–10:00" },
  { startHour: 10, endHour: 12, label: "10:00–12:00" },
  { startHour: 12, endHour: 14, label: "12:00–14:00" },
] as const;

export const ALLOWED_MORNING_START_HOURS = new Set<number>(MORNING_DELIVERY_SLOTS.map((s) => s.startHour));

export const SUBSCRIPTION_FREE_DELIVERY_KOP = 200000; // 2000 ₽
export const SUBSCRIPTION_DELIVERY_FEE_KOP = 34900; // 349 ₽
export const WEEKS_PER_MONTH_ESTIMATE = 4;

export const WEEKDAY_LABELS: Record<number, string> = {
  1: "Пн",
  2: "Вт",
  3: "Ср",
  4: "Чт",
  5: "Пт",
  6: "Сб",
  7: "Вс",
};

const subscriptionItemSchema = z.object({
  slug: z.string().trim().min(1).max(80).optional(),
  productId: z.string().trim().min(1).max(80).optional(),
  qty: z.number().int().min(1, "Количество должно быть от 1").max(10, "Не больше 10 шт. одного вида"),
});

export const createSubscriptionSchema = z.object({
  items: z.array(subscriptionItemSchema).min(1, "Выберите хотя бы один хлеб").max(10, "Максимум 10 позиций"),
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .min(1, "Выберите хотя бы один день недели")
    .max(7),
  slotStartHour: z.number().int().refine((h) => ALLOWED_MORNING_START_HOURS.has(h), {
    message: "Выберите утренний интервал: 08:00–10:00, 10:00–12:00 или 12:00–14:00",
  }),
  address: z.string().trim().min(5, "Укажите адрес доставки").max(300),
  comment: z.string().trim().max(300).optional().nullable(),
});

export const updateSubscriptionSchema = z.object({
  status: z.enum(["ACTIVE", "PAUSED", "CANCELLED"]).optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  slotStartHour: z
    .number()
    .int()
    .refine((h) => ALLOWED_MORNING_START_HOURS.has(h), {
      message: "Недопустимый утренний интервал",
    })
    .optional(),
  address: z.string().trim().min(5).max(300).optional(),
  comment: z.string().trim().max(300).optional().nullable(),
});

export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>;
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;

export function isBreadCategory(categoryName: string | null | undefined): boolean {
  if (!categoryName) return false;
  return categoryName.trim().toLowerCase() === "хлеб";
}

export function normalizeWeekdays(weekdays: number[]): number[] {
  const uniq = [...new Set(weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
  if (uniq.length === 0) throw badRequest("Выберите хотя бы один день недели");
  return uniq;
}

export interface SubscriptionPricing {
  goodsKop: bigint;
  deliveryFeeKop: bigint;
  pricePerDeliveryKop: bigint;
  deliveriesPerMonth: number;
  monthlyEstimateKop: bigint;
}

export function computeSubscriptionPricing(
  items: { unitPriceKop: bigint; qty: number }[],
  weekdaysCount: number,
): SubscriptionPricing {
  let goodsKop = BigInt(0);
  for (const it of items) {
    goodsKop += it.unitPriceKop * BigInt(it.qty);
  }
  const deliveryFeeKop =
    goodsKop >= BigInt(SUBSCRIPTION_FREE_DELIVERY_KOP)
      ? BigInt(0)
      : BigInt(SUBSCRIPTION_DELIVERY_FEE_KOP);
  const pricePerDeliveryKop = goodsKop + deliveryFeeKop;
  const deliveriesPerMonth = Math.max(1, weekdaysCount) * WEEKS_PER_MONTH_ESTIMATE;
  const monthlyEstimateKop = pricePerDeliveryKop * BigInt(deliveriesPerMonth);
  return {
    goodsKop,
    deliveryFeeKop,
    pricePerDeliveryKop,
    deliveriesPerMonth,
    monthlyEstimateKop,
  };
}

/**
 * Вычисляет ближайшую дату доставки (UTC Date, соответствующая slotStartHour:00 МСК)
 * начиная со следующего календарного дня по Москве.
 */
export function computeNextDeliveryDate(
  weekdays: number[],
  slotStartHour: number,
  now: Date = new Date(),
): Date {
  const norm = normalizeWeekdays(weekdays);
  // Берём дату в МСК (UTC+3)
  const mskOffsetMs = 3 * 3600_000;
  const mskNow = new Date(now.getTime() + mskOffsetMs);
  const baseYear = mskNow.getUTCFullYear();
  const baseMonth = mskNow.getUTCMonth();
  const baseDay = mskNow.getUTCDate();

  for (let delta = 1; delta <= 8; delta++) {
    const candidateMsk = new Date(Date.UTC(baseYear, baseMonth, baseDay + delta, slotStartHour, 0, 0));
    const jsDay = candidateMsk.getUTCDay(); // 0=Sun..6=Sat
    const isoDay = jsDay === 0 ? 7 : jsDay; // 1=Mon..7=Sun
    if (norm.includes(isoDay)) {
      return new Date(candidateMsk.getTime() - mskOffsetMs);
    }
  }
  // Fallback (недостижимо при непустом norm)
  return new Date(Date.UTC(baseYear, baseMonth, baseDay + 1, slotStartHour, 0, 0) - mskOffsetMs);
}

export interface DueSubscriptionCandidate {
  id: string;
  number: number;
  status: string;
  customerId: string;
  address: string;
  slotStartHour: number;
  slotEndHour: number;
  weekdays: number[];
  nextDeliveryDate: Date | null;
  items: { productId: string; slug: string; name: string; qty: number; unitPriceKop: number }[];
  pricePerDeliveryKop: bigint;
  deliveryFeeKop: bigint;
  paymentMode: string;
}

export interface PlannedSubscriptionOrderStub {
  subscriptionId: string;
  subscriptionCode: string;
  customerId: string;
  dueAt: string;
  dueEndAt: string;
  address: string;
  items: DueSubscriptionCandidate["items"];
  totalRub: number;
  paymentMode: string;
  paymentNote: string;
}

/**
 * Задокументированная функция-заглушка генерации заказов по активным подпискам.
 * Вызывается планировщиком (cron) — отбирает ACTIVE-подписки с наступившей датой nextDeliveryDate
 * и формирует черновики заказов с пометкой мок-оплаты Сбербанка.
 */
export function planDueSubscriptionOrders(
  subscriptions: DueSubscriptionCandidate[],
  now: Date = new Date(),
): PlannedSubscriptionOrderStub[] {
  const nowMs = now.getTime();
  const out: PlannedSubscriptionOrderStub[] = [];
  for (const sub of subscriptions) {
    if (sub.status !== "ACTIVE") continue;
    if (!sub.nextDeliveryDate) continue;
    if (sub.nextDeliveryDate.getTime() > nowMs) continue;
    const dueAt = sub.nextDeliveryDate;
    const dueEndAt = new Date(dueAt.getTime() + (sub.slotEndHour - sub.slotStartHour) * 3600_000);
    out.push({
      subscriptionId: sub.id,
      subscriptionCode: `SUB-${sub.number}`,
      customerId: sub.customerId,
      dueAt: dueAt.toISOString(),
      dueEndAt: dueEndAt.toISOString(),
      address: sub.address,
      items: sub.items,
      totalRub: Math.round(Number(sub.pricePerDeliveryKop) / 100),
      paymentMode: sub.paymentMode,
      paymentNote: "Мок-оплата Сбербанк (до подключения реальных ключей)",
    });
  }
  return out;
}
