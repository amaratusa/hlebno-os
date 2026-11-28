import { z } from "zod";
import { displayMsgSchema } from "@/lib/pos/display";

const id = z.string().min(1).max(40);
const kop = z.number().int().min(0).max(1_000_000_000_00);
const uuid = z.string().trim().min(8).max(64).regex(/^[\w-]+$/, "Некорректный идентификатор");

export const pinSchema = z.string().regex(/^\d{4,6}$/, "PIN — 4–6 цифр");
export const approvalSchema = z.object({ userId: id, pin: pinSchema }).nullish();

export const fiscalResultSchema = z.object({
  docNumber: z.number().int().nullable(),
  sign: z.string().max(40).nullable(),
  receiptNumber: z.number().int().nullable(),
  shiftNumber: z.number().int().nullable(),
  fnNumber: z.string().max(40).nullable(),
  regNumber: z.string().max(40).nullable(),
  at: z.string().max(40).nullable(),
  fnsUrl: z.string().max(200).nullable(),
  emulated: z.boolean(),
});

export const fiscalAckSchema = z.object({
  ok: z.boolean(),
  result: fiscalResultSchema.nullish(),
  error: z.string().max(500).nullish(),
});

export const posLineSchema = z.object({
  productId: id,
  qtyMilli: z.number().int().min(1).max(1_000_000),
  /** Цена, которую видел кассир: сервер сверяет с карточкой товара. */
  priceKop: kop,
  /** Выбранные модификаторы (молоко, сироп…). Цена выше — с надбавками, сервер пересчитывает и сверяет. */
  modifierIds: z.array(id).max(30).default([]),
});

export const posSaleSchema = z.object({
  clientId: uuid,
  outletId: id,
  lines: z.array(posLineSchema).min(1, "Чек пустой").max(200),
  discountBp: z.number().int().min(0).max(10000).default(0),
  discountKop: kop.default(0),
  /** Безналичные (карта и СБП вместе). */
  cardKop: kop.default(0),
  /** Из безналичных: по СБП. */
  sbpKop: kop.default(0),
  /** Одобренные платежи терминала и СБП (id из /pos/payments), закрывающие безналичную часть. */
  paymentIds: z.array(id).max(10).default([]),
  tenderedKop: kop.default(0),
  cardRrn: z.string().trim().max(40).nullish(),
  cardAuthCode: z.string().trim().max(20).nullish(),
  customerContact: z.string().trim().max(120).nullish(),
  electronicOnly: z.boolean().default(false),
  approval: approvalSchema,
  /** Время продажи, если чек пришёл из офлайн-очереди. */
  soldAt: z.string().datetime({ offset: true }).nullish(),
  offline: z.boolean().default(false),
  /** Касса уже пробила чек на ККТ, пока не было связи с сервером. */
  fiscal: fiscalResultSchema.nullish(),
  fiscalTaskId: uuid.nullish(),
});

export const posRefundSchema = z.object({
  clientId: uuid,
  lines: z.array(z.object({ lineId: id, qtyMilli: z.number().int().min(1).max(1_000_000) })).min(1, "Выберите позиции для возврата").max(200),
  approval: approvalSchema,
  reason: z.string().trim().max(300).nullish(),
});

export const posCancelSchema = z.object({ reason: z.string().trim().min(3, "Укажите причину").max(300), approval: approvalSchema });

/** Оплата заказа на кассе: предоплата, окончательный расчёт, отмена с возвратом. */
const payParts = {
  clientId: uuid,
  outletId: id,
  /** Безналичные (карта и СБП вместе). */
  cardKop: kop.default(0),
  /** Из безналичных: по СБП. */
  sbpKop: kop.default(0),
  paymentIds: z.array(id).max(10).default([]),
  tenderedKop: kop.default(0),
  cardRrn: z.string().trim().max(40).nullish(),
  cardAuthCode: z.string().trim().max(20).nullish(),
  customerContact: z.string().trim().max(120).nullish(),
  electronicOnly: z.boolean().default(false),
};
export const orderPrepaySchema = z.object({ ...payParts, amountKop: z.number().int().min(1, "Укажите сумму предоплаты").max(1_000_000_000_00) });
export const orderSettleSchema = z.object({ ...payParts, approval: approvalSchema });
export const orderCancelRefundSchema = z.object({ clientId: uuid, outletId: id, reason: z.string().trim().min(3, "Укажите причину").max(300), approval: approvalSchema });
/** Сборка: фактический вес (г) или количество (шт × 1000) по строкам заказа. */
export const orderAssembleSchema = z.object({
  lines: z.array(z.object({ lineId: id, packedQtyMilli: z.number().int().min(0).max(1_000_000) })).min(1, "Укажите фактический вес").max(200),
});

export const shiftOpenSchema = z.object({ outletId: id, openingCashKop: kop.default(0) });
export const shiftCloseSchema = z.object({ countedCashKop: kop.nullish() });
export const cashOpSchema = z.object({ type: z.enum(["CASH_IN", "CASH_OUT"]), amountKop: z.number().int().min(1).max(1_000_000_000_00), reason: z.string().trim().max(200).nullish() });

export const cashierLoginSchema = z.object({ userId: id, pin: pinSchema });
export const setPinSchema = z.object({ pin: pinSchema, userId: id.nullish() });

export const atolSettingsSchema = z.object({
  mode: z.enum(["emulator", "browser", "server"]),
  baseUrl: z.string().trim().url("Адрес веб-сервера АТОЛ, например http://127.0.0.1:16732").max(200).refine((u) => /^https?:\/\//.test(u), "Только http или https"),
  taxationType: z.enum(["osn", "usnIncome", "usnIncomeOutcome", "esn", "patent"]),
  vat: z.enum(["none", "vat0", "vat5", "vat7", "vat10", "vat20", "vat22"]),
  ffd: z.enum(["1.05", "1.2"]),
  operatorInn: z.string().trim().regex(/^(\d{10}|\d{12})?$/, "ИНН — 10 или 12 цифр").default(""),
  printPaper: z.boolean().default(true),
  maxDiscountPercent: z.number().int().min(0).max(100),
  refundNoApprovalKop: kop.default(0),
  timeoutMs: z.number().int().min(5000).max(180_000).default(60_000),
  closeHour: z.number().int().min(1).max(24).default(21),
  dailyTargetKop: kop.default(0),
});

const terminalKey = z.string().regex(/^[\w-]{8,64}$/, "Некорректный ключ терминала");
export const displaySessionSchema = z.object({ outletId: id, terminalKey, rotate: z.boolean().default(false) });
export const displayRateSchema = z.object({ token: z.string().max(80).nullish(), terminalKey: z.string().max(80).nullish(), receiptId: z.string().min(1).max(40), score: z.number().int().min(1).max(5) });
export const displaySettingsPatchSchema = z.object({ outletId: id, settings: z.unknown() });
export const displayPushSchema = z.object({ outletId: id, terminalKey, state: displayMsgSchema, at: z.number().int().positive().optional() });

// ───────────────────────── Платежи: терминал и СБП ─────────────────────────

const providerPatch = z.object({
  config: z.record(z.string().max(60), z.string().max(400)).default({}),
  /** Секрет: строка — задать, null — удалить, пусто или нет поля — оставить как есть. */
  secrets: z.record(z.string().max(60), z.string().max(8000).nullable()).default({}),
});
export const paymentSettingsSchema = z.object({
  outletId: id,
  cardProvider: z.string().trim().min(1).max(40),
  sbpProvider: z.string().trim().min(1).max(40),
  allowManualCard: z.boolean(),
  cardTimeoutSec: z.number().int().min(20).max(300),
  sbpTimeoutSec: z.number().int().min(60).max(1800),
  providers: z.record(z.string().max(40), providerPatch).default({}),
});
export const paymentTestSchema = z.object({ outletId: id, channel: z.enum(["CARD", "SBP"]) });
const payAmount = z.number().int().min(1, "Укажите сумму").max(1_000_000_000_00);
export const payStartSchema = z.object({ clientId: uuid, outletId: id, channel: z.enum(["CARD", "SBP"]), amountKop: payAmount, purpose: z.enum(["SALE", "PREPAYMENT", "SETTLEMENT"]).default("SALE") });
export const payManualSchema = z.object({
  clientId: uuid, outletId: id, amountKop: payAmount, purpose: z.enum(["SALE", "PREPAYMENT", "SETTLEMENT"]).default("SALE"),
  rrn: z.string().trim().max(40).nullish(), authCode: z.string().trim().max(20).nullish(), approval: approvalSchema,
});
export const payEmulateSchema = z.object({ decision: z.enum(["paid", "declined"]) });
export const payReverseSchema = z.object({ reason: z.string().trim().min(3, "Укажите причину").max(300), approval: approvalSchema });
