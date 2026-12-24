import { z } from "zod";
import { dateOnly, kop, kopPositive, optDate, optId, optKop, optText, reqText } from "./schemas";

/** Схемы модулей версии 2 (склад, производство, продажи, заказы, команда). Количества — тысячные доли единицы. */

const qty = z.number().int("Количество в тысячных долях").min(0).max(2_000_000_000);
const qtyPositive = qty.min(1, "Количество больше нуля");
const optQty = qty.nullish().transform((v) => (v === undefined ? null : v));
const optInt = (min = 0, max = 1_000_000) => z.number().int().min(min).max(max).nullish().transform((v) => (v === undefined ? null : v));
const optBp = z.number().int().min(0).max(10000).nullish().transform((v) => (v === undefined ? null : v));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Время в формате ЧЧ:ММ");
const isoDateTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Некорректные дата и время");
const optDateTime = isoDateTime.nullish().or(z.literal("")).transform((v) => (v ? v : null));
const phone = z.string().trim().max(30).regex(/^[+\d\s()-]*$/, "Телефон: цифры, +, пробелы, скобки").nullish().transform((v) => (v ? v : null));
const email = z.string().trim().toLowerCase().email("Некорректный email").nullish().or(z.literal("")).transform((v) => (v ? v : null));
const entity = z.string().min(1, "Выберите юрлицо");
const optCoord = z.preprocess((v) => {
  if (v === "" || v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}, z.number().optional());

// ── Ассортимент ──
export const productCategorySchema = z.object({
  name: reqText(100),
  /** Префикс артикулов: 2–4 заглавные буквы или цифры. Пусто — подберётся по названию. */
  skuPrefix: z.string().trim().transform((v) => v.toUpperCase().replace(/[\s-]/g, "")).pipe(z.string().regex(/^([A-ZА-ЯЁ0-9]{2,4})?$/, "Префикс — 2–4 буквы или цифры, например ХЛ")).nullish().transform((v) => (v ? v : null)),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});
export const productSchema = z.object({
  name: reqText(200),
  /** Пусто — артикул присвоится автоматически по категории (ПРЕФИКС-0001). */
  sku: optText(60),
  pluCode: z.string().trim().regex(/^\d{1,6}$/, "PLU — до 6 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  barcode: z.string().trim().regex(/^\d{8,14}$/, "Штрихкод — 8–14 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  categoryId: optId,
  description: optText(4000),
  composition: optText(4000),
  allergens: optText(1000),
  nutrition: optText(1000),
  unit: z.enum(["шт", "кг", "г", "л", "упак"]).default("шт"),
  weightGrams: optInt(0, 100000),
  isWeighted: z.boolean().default(false),
  manualCostKop: optKop,
  priceKop: optKop,
  shelfLifeHours: optInt(0, 100000),
  storage: optText(500),
  supplierId: optId,
  requiresMarking: z.boolean().default(false),
  isActive: z.boolean().default(true),
  showOnSite: z.boolean().default(false),
  /// Готовится на кухне (показывать на экране кухни KDS).
  needsKitchen: z.boolean().default(false),
  outletIds: z.array(z.string().max(40)).max(200).default([]),
  posColor: z.enum(["wheat", "rye", "olive", "berry", "sky", "plum", "mint", "cocoa"]).nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  /** Пусто — в конец своей категории на кассе (при правке пустое значение оставляет прежний порядок). */
  posSort: z.number().int().min(0).max(9999).nullish().transform((v) => (v == null ? null : v)),
  writeOffMode: z.enum(["FINISHED_STOCK", "TECH_CARD"]).default("FINISHED_STOCK"),
});

// ── Склад ──
export const warehouseSchema = z.object({ legalEntityId: entity, outletId: optId, name: reqText(120), comment: optText(500), isArchived: z.boolean().default(false) });
export const stockItemSchema = z.object({
  name: reqText(200),
  sku: optText(60),
  kind: z.enum(["RAW", "PACKAGING", "FINISHED", "OTHER"]).default("RAW"),
  unit: z.enum(["кг", "л", "шт", "упак"]).default("кг"),
  minQtyMilli: optQty,
  costKop: optKop,
  supplierId: optId,
  productId: optId,
  shelfLifeDays: optInt(0, 3650),
  storage: optText(300),
  semiRecipeFamilyId: optId,
  isArchived: z.boolean().default(false),
});
export const movementSchema = z
  .object({
    type: z.enum(["RECEIPT", "ISSUE", "TRANSFER", "WRITE_OFF", "ADJUSTMENT"]),
    warehouseId: z.string().min(1, "Выберите склад"),
    toWarehouseId: optId,
    itemId: z.string().min(1, "Выберите позицию"),
    qtyMilli: z.number().int().min(-2_000_000_000).max(2_000_000_000),
    unitCostKop: optKop,
    date: dateOnly,
    batchCode: optText(60),
    expiryDate: optDate,
    reason: optText(500),
  })
  .superRefine((v, c) => {
    if (v.type !== "ADJUSTMENT" && v.qtyMilli <= 0) c.addIssue({ code: "custom", path: ["qtyMilli"], message: "Количество больше нуля" });
    if (v.type === "ADJUSTMENT" && v.qtyMilli === 0) c.addIssue({ code: "custom", path: ["qtyMilli"], message: "Корректировка не может быть нулевой" });
    if (v.type === "TRANSFER" && !v.toWarehouseId) c.addIssue({ code: "custom", path: ["toWarehouseId"], message: "Выберите склад-получатель" });
    if (v.type === "TRANSFER" && v.toWarehouseId === v.warehouseId) c.addIssue({ code: "custom", path: ["toWarehouseId"], message: "Склады должны различаться" });
    if (v.type === "WRITE_OFF" && !v.reason) c.addIssue({ code: "custom", path: ["reason"], message: "Укажите причину списания" });
  });
export const stocktakeCreateSchema = z.object({ warehouseId: z.string().min(1, "Выберите склад"), date: dateOnly, comment: optText(500) });
export const stocktakeCountSchema = z.object({ lines: z.array(z.object({ itemId: z.string(), actualMilli: qty.nullable() })).max(5000) });

export const WRITE_OFF_REASONS = ["SPOILAGE", "DEFECT", "EXPIRED", "STAFF_MEALS", "TASTING", "OTHER"] as const;
const writeOffLine = z.object({
  itemId: z.string().min(1, "Выберите позицию"),
  qtyMilli: qtyPositive,
  unitCostKop: kop,
  comment: optText(500),
});
export const writeOffActSchema = z.object({
  warehouseId: z.string().min(1, "Выберите склад"),
  date: dateOnly,
  reason: z.enum(WRITE_OFF_REASONS),
  comment: optText(2000),
  lines: z.array(writeOffLine).min(1, "Добавьте хотя бы одну позицию").max(500),
});
export const writeOffActPatchSchema = writeOffActSchema.partial().extend({
  lines: z.array(writeOffLine).min(1, "Добавьте хотя бы одну позицию").max(500).optional(),
});
export const writeOffCancelSchema = z.object({ reason: optText(500) });
export const writeOffShowcaseSchema = z.object({
  warehouseId: z.string().min(1, "Выберите склад").optional(),
  outletId: z.string().min(1).max(40).optional(),
  reason: z.enum(WRITE_OFF_REASONS).default("EXPIRED"),
  date: dateOnly.optional(),
  comment: optText(2000),
});
export const posFinanceSettingsSchema = z.object({
  outletId: z.string().min(1, "Выберите точку"),
  mode: z.enum(["SHIFT", "DAY"]).default("SHIFT"),
  cashAccountId: z.string().min(1, "Выберите счёт для наличных"),
  cardAccountId: z.string().min(1, "Выберите счёт для эквайринга"),
  safeAccountId: optId,
  enabled: z.boolean().default(true),
});
export const posFinanceBackfillSchema = z.object({
  outletId: z.string().min(1).max(40).optional(),
});

// ── Закупки ──
const poLine = z.object({ itemId: z.string().min(1), qtyMilli: qtyPositive, priceKop: kop });
export const purchaseOrderSchema = z.object({
  legalEntityId: entity,
  supplierId: z.string().min(1, "Выберите поставщика"),
  warehouseId: z.string().min(1, "Выберите склад"),
  date: dateOnly,
  expectedDate: optDate,
  comment: optText(2000),
  lines: z.array(poLine).min(1, "Добавьте хотя бы одну позицию").max(500),
});
export const receiveSchema = z.object({
  date: dateOnly,
  lines: z.array(z.object({ lineId: z.string(), qtyMilli: qty, batchCode: optText(60), expiryDate: optDate })).min(1),
  createExpense: z.boolean().default(false),
  accountId: optId,
});

// ── Технологические карты ──
const ingredient = z.object({ itemId: z.string().min(1, "Выберите сырьё"), qtyMilli: qtyPositive, role: z.enum(["FLOUR", "WATER", "STARTER", "OTHER"]).default("OTHER"), comment: optText(200) });
export const recipeSchema = z.object({
  name: reqText(200),
  productId: optId,
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).default("DRAFT"),
  yieldQty: z.number().int().min(1, "Выход не меньше 1").max(100000),
  unitWeightGrams: optInt(0, 100000),
  lossBp: optBp,
  starterType: optText(100),
  doughTempC: optInt(-10, 100),
  fermentation: optText(500),
  proofing: optText(500),
  bakeTempC: optInt(0, 500),
  bakeMinutes: optInt(0, 10000),
  steps: optText(10000),
  packagingCostKop: optKop,
  directCostKop: optKop,
  targetMarginBp: z.number().int().min(0).max(9900).nullish().transform((v) => (v === undefined ? null : v)),
  notes: optText(4000),
  ingredients: z.array(ingredient).max(100).default([]),
});

// ── Производство ──
export const productionTaskSchema = z.object({
  legalEntityId: entity,
  warehouseId: z.string().min(1, "Выберите склад"),
  date: dateOnly,
  recipeId: z.string().min(1, "Выберите техкарту"),
  plannedQty: z.number().int().min(1, "Больше нуля").max(1_000_000),
  assigneeId: optId,
  comment: optText(1000),
});
export const productionCompleteSchema = z.object({
  actualQty: z.number().int().min(0).max(1_000_000),
  defectQty: z.number().int().min(0).max(1_000_000).default(0),
  batchCode: optText(60),
  writeOffRaw: z.boolean().default(true),
});

// ── Продажи ──
const saleLine = z.object({ productId: optId, name: reqText(200), category: optText(100), qtyMilli: qtyPositive, amountKop: kop, costKop: optKop });
export const saleSchema = z.object({
  outletId: z.string().min(1, "Выберите точку"),
  receiptNo: optText(60),
  soldAt: isoDateTime,
  totalKop: kop,
  discountKop: kop.default(0),
  paymentMethod: z.enum(["CASH", "CARD", "SBP", "ONLINE", "MIXED", "OTHER"]).default("CARD"),
  isReturn: z.boolean().default(false),
  lines: z.array(saleLine).max(500).default([]),
});

// ── Клиенты, заказы, доставка, маркетинг ──
export const customerSchema = z
  .object({
    name: reqText(200),
    phone,
    email,
    birthday: optDate,
    pdConsent: z.boolean().default(false),
    marketingConsent: z.boolean().default(false),
    tags: optText(300),
    notes: optText(2000),
  })
  .superRefine((v, c) => {
    if ((v.phone || v.email || v.birthday) && !v.pdConsent)
      c.addIssue({ code: "custom", path: ["pdConsent"], message: "Контакты можно хранить только при согласии на обработку ПДн (152-ФЗ)" });
    if (v.marketingConsent && !v.pdConsent) c.addIssue({ code: "custom", path: ["marketingConsent"], message: "Сначала нужно согласие на обработку ПДн" });
  });
const orderLine = z.object({ productId: optId, name: reqText(200), qtyMilli: qtyPositive, priceKop: kop });
export const orderBase = z
  .object({
    legalEntityId: entity,
    outletId: optId,
    customerId: optId,
    source: z.enum(["SITE", "PHONE", "OUTLET", "MESSENGER", "YANDEX_EDA", "KUPER", "OTHER"]).default("PHONE"),
    paymentStatus: z.enum(["UNPAID", "PARTIAL", "PAID", "REFUNDED"]).default("UNPAID"),
    dueAt: optDateTime,
    isDelivery: z.boolean().default(false),
    address: optText(500),
    zoneId: optId,
    deliveryFeeKop: kop.default(0),
    discountKop: kop.default(0),
    promoCode: optText(40),
    comment: optText(2000),
    carrier: z.enum(["OWN", "AGGREGATOR"]).optional(),
    addressLat: z.number().min(-90).max(90).nullish(),
    addressLng: z.number().min(-180).max(180).nullish(),
    cashToCollectKop: kop.default(0),
    lines: z.array(orderLine).min(1, "Добавьте хотя бы одну позицию").max(200),
  });
export const orderRefine = (v: { isDelivery: boolean; address: string | null }, c: z.RefinementCtx) => {
  if (v.isDelivery && !v.address) c.addIssue({ code: "custom", path: ["address"], message: "Для доставки укажите адрес" });
};
export const orderSchema = orderBase.superRefine(orderRefine);
export const orderStatusSchema = z.object({
  status: z.enum(["NEW", "CONFIRMED", "IN_PRODUCTION", "READY", "DELIVERING", "DONE", "CANCELLED"]),
  reason: optText(500),
});
export const deliveryZoneSchema = z.object({
  name: reqText(120), priceKop: kop.default(0), minOrderKop: optKop, freeFromKop: optKop,
  description: optText(1000), isActive: z.boolean().default(true), outletId: optId,
  geometry: z.unknown().nullish(),
  circleLat: optCoord, circleLng: optCoord, radiusMeters: optCoord,
});
export const deliveryUpdateSchema = z.object({
  courierId: optId,
  status: z.enum(["PLANNED", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED", "PROBLEM", "CANCELLED"]),
  scheduledAt: optDateTime,
  comment: optText(1000),
  problemReason: optText(500),
  distanceMeters: z.number().int().min(0).max(1_000_000).nullish(),
  /** Статус, который клиент видел на карточке. Если доставка уже в другом — 409 delivery_status_changed. */
  expectedStatus: z.enum(["PLANNED", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED", "PROBLEM", "CANCELLED"]).optional(),
});
export const deliveryPaySettingsSchema = z.object({
  shiftEnabled: z.boolean().default(false),
  shiftKop: kop.default(0),
  perOrderEnabled: z.boolean().default(false),
  perOrderKop: kop.default(0),
  perKmEnabled: z.boolean().default(false),
  perKmKop: kop.default(0),
  tipsEnabled: z.boolean().default(true),
  bonusesEnabled: z.boolean().default(true),
});
export const aggregatorStatusSchema = z.object({
  status: z.enum(["NEW", "ACCEPTED_BY_RESTAURANT", "COOKING", "READY", "TAKEN_BY_COURIER", "DELIVERED", "CANCELLED"]),
});
export const emulatorOrderSchema = z.object({
  source: z.enum(["YANDEX_EDA", "KUPER"]),
  carrier: z.enum(["OWN", "AGGREGATOR"]).default("AGGREGATOR"),
  outletId: z.string().min(1),
  lines: z.array(z.object({ name: reqText(200), qtyMilli: qtyPositive, priceKop: kop })).min(1).max(50).default([{ name: "Хлеб «Демо»", qtyMilli: 1000, priceKop: 12000 }]),
});
export const campaignSchema = z
  .object({
    name: reqText(200),
    channel: reqText(80),
    status: z.enum(["PLANNED", "ACTIVE", "DONE", "CANCELLED"]).default("PLANNED"),
    startDate: dateOnly,
    endDate: optDate,
    budgetKop: optKop,
    spentKop: kop.default(0),
    goal: optText(500),
    notes: optText(4000),
  })
  .superRefine((v, c) => {
    if (v.endDate && v.endDate < v.startDate) c.addIssue({ code: "custom", path: ["endDate"], message: "Окончание раньше начала" });
  });
export const promoCodeSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-ZА-ЯЁ0-9_-]{3,40}$/, "3–40 символов: буквы, цифры, _ и -"),
    campaignId: optId,
    discountBp: z.number().int().min(1).max(10000).nullish().transform((v) => (v === undefined ? null : v)),
    discountKop: kopPositive.nullish().transform((v) => (v === undefined ? null : v)),
    validFrom: optDate,
    validTo: optDate,
    maxUses: optInt(1, 1_000_000),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, c) => {
    if (!v.discountBp === !v.discountKop) c.addIssue({ code: "custom", path: ["discountBp"], message: "Укажите скидку в процентах или в рублях (одно из двух)" });
  });

// ── Сотрудники ──
export const employeeSchema = z.object({
  legalEntityId: entity,
  outletId: optId,
  userId: optId,
  fullName: reqText(200),
  position: reqText(120),
  phone,
  email,
  hiredOn: optDate,
  firedOn: optDate,
  payType: z.enum(["HOURLY", "SHIFT", "MONTHLY"]).default("HOURLY"),
  rateKop: optKop,
  status: z.enum(["ACTIVE", "FIRED"]).default("ACTIVE"),
  medicalBookUntil: optDate,
  notes: optText(2000),
});
export const shiftSchema = z.object({
  employeeId: z.string().min(1, "Выберите сотрудника"),
  outletId: optId,
  date: dateOnly,
  startTime: time,
  endTime: time,
  breakMinutes: z.number().int().min(0).max(600).default(0),
  status: z.enum(["PLANNED", "DONE", "ABSENT"]).default("PLANNED"),
  comment: optText(500),
});

// ── Документы, задачи, бюджеты ──
export const documentSchema = z.object({
  legalEntityId: optId,
  title: reqText(300),
  type: z.enum(["CONTRACT", "INVOICE", "ACT", "WAYBILL", "LICENSE", "CERTIFICATE", "LEASE", "HR", "OTHER"]).default("OTHER"),
  number: optText(60),
  docDate: optDate,
  validUntil: optDate,
  counterparty: optText(300),
  supplierId: optId,
  amountKop: optKop,
  status: z.enum(["DRAFT", "ACTIVE", "EXPIRED", "ARCHIVED"]).default("ACTIVE"),
  notes: optText(4000),
});
export const workTaskSchema = z.object({
  title: reqText(300),
  description: optText(4000),
  status: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]).default("TODO"),
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).default("NORMAL"),
  dueDate: optDate,
  assigneeId: optId,
  outletId: optId,
  /** Награда за выполнение, копейки (засчитывается после подтверждения руководителем). */
  rewardKop: optKop,
  /** Показатель роли из готового списка (ROLE_METRICS). */
  metricKey: z.string().trim().max(60).nullish().transform((v) => (v ? v : null)),
});
export const financeBudgetSchema = z.object({
  legalEntityId: entity,
  outletId: optId,
  categoryId: z.string().min(1, "Выберите статью"),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Месяц в формате ГГГГ-ММ"),
  plannedKop: kop,
  comment: optText(500),
});

// ── Безопасность ──
export const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email("Некорректный email") });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), newPassword: z.string().min(10, "Не короче 10 символов").max(128) });
export const backupCodeLoginSchema = z.object({ code: z.string().trim().regex(/^[a-z0-9]{4}-?[a-z0-9]{4}$/i, "Резервный код: 8 символов") });

// ── Модификаторы товаров (кофе: молоко, сироп, доп. шот) ──
const itemId = z.string().min(1).max(40);
/** Влияние варианта на расход сырья: сырьё в тысячных долях единицы учёта (18 г кофе при «кг» = 18). */
export const modifierEffectSchema = z.object({
  add: z.array(z.object({ itemId, qtyMilli: z.number().int().min(1).max(1_000_000_000) })).max(10).optional(),
  replace: z.array(z.object({ fromItemId: itemId, toItemId: itemId, factorBp: z.number().int().min(1000).max(100_000).optional() })).max(10).optional(),
  remove: z.array(itemId).max(10).optional(),
  scaleBp: z.number().int().min(1000).max(100_000).optional(),
});
export const modifierOptionSchema = z.object({
  id: z.string().min(1).max(40).nullish(),
  name: reqText(80),
  priceDeltaKop: z.number().int().min(0).max(10_000_00).default(0),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  effect: modifierEffectSchema.nullish().transform((v) => v ?? null),
});
export const modifierGroupSchema = z.object({
  name: reqText(80),
  required: z.boolean().default(false),
  minSelect: z.number().int().min(0).max(20).default(0),
  maxSelect: z.number().int().min(1).max(20).default(1),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  isActive: z.boolean().default(true),
  productIds: z.array(z.string().min(1).max(40)).max(500).default([]),
  options: z.array(modifierOptionSchema).min(1, "Добавьте хотя бы один вариант").max(30),
});

// ── AI ──
export const aiAskSchema = z.object({ question: z.string().trim().min(2, "Задайте вопрос").max(1000) });

export { qty, optQty, time };
