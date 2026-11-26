import { z } from "zod";

/** Общие схемы валидации: используются и на сервере (API), и в формах. Деньги — целые копейки. */

const MAX_KOP = 1_000_000_000_000_00; // 1 трлн ₽
export const kop = z.number().int("Сумма должна быть в копейках").min(0, "Сумма не может быть отрицательной").max(MAX_KOP);
export const kopPositive = kop.min(1, "Сумма должна быть больше нуля");
export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД");
export const text = (max = 500) => z.string().trim().max(max);
export const reqText = (max = 200) => z.string().trim().min(1, "Обязательное поле").max(max);
export const optText = (max = 2000) => text(max).nullish().transform((v) => (v ? v : null));
export const optId = z.string().max(40).nullish().transform((v) => (v ? v : null));
export const optDate = dateOnly.nullish().or(z.literal("")).transform((v) => (v ? v : null));
export const optKop = kop.nullish().transform((v) => (v === undefined ? null : v));
export const inn = z.string().trim().regex(/^(\d{10}|\d{12})$/, "ИНН — 10 или 12 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null));

export const roleEnum = z.enum(["OWNER", "CEO", "ADMIN", "FINANCE_MANAGER", "ACCOUNTANT", "OUTLET_MANAGER", "TECHNOLOGIST", "BAKER", "STOREKEEPER", "SELLER", "COURIER"]);

// ── Auth ──
export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email("Некорректный email"), password: z.string().min(1).max(200) });
export const totpSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Код — 6 цифр") });
export const passwordChangeSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(128) });
export const disable2faSchema = z.object({ password: z.string().min(1), code: z.string().regex(/^\d{6}$/) });

// ── Users ──
export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email("Некорректный email"),
  name: reqText(120),
  role: roleEnum,
  password: z.string().min(10, "Не короче 10 символов").max(128),
  legalEntityIds: z.array(z.string()).default([]),
});
export const userUpdateSchema = z.object({
  name: reqText(120).optional(),
  role: roleEnum.optional(),
  isActive: z.boolean().optional(),
  legalEntityIds: z.array(z.string()).optional(),
  permissions: z.array(z.object({ permission: z.string(), effect: z.enum(["ALLOW", "DENY"]) })).optional(),
  resetPassword: z.string().min(10).max(128).optional(),
});
export const preferencesSchema = z.object({ dashboardWidgets: z.array(z.string().max(40)).max(30) });

// ── Org ──
export const legalEntitySchema = z.object({
  name: reqText(200),
  legalForm: text(20).default("ООО"),
  inn,
  kpp: z.string().trim().regex(/^\d{9}$/, "КПП — 9 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  ogrn: z.string().trim().regex(/^(\d{13}|\d{15})$/, "ОГРН — 13 или 15 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  legalAddress: optText(300),
  status: z.enum(["PLANNED", "REGISTERING", "ACTIVE", "CLOSED"]).default("PLANNED"),
});
export const outletSchema = z.object({
  legalEntityId: z.string().min(1, "Выберите юрлицо"),
  name: reqText(120),
  city: reqText(80),
  address: optText(300),
  status: z.enum(["PLANNED", "OPENING", "OPEN", "CLOSED"]).default("PLANNED"),
  openingDate: optDate,
});

// ── Opening ──
export const projectSchema = z.object({
  legalEntityId: z.string().min(1, "Выберите юрлицо"),
  outletId: optId,
  name: reqText(200),
  city: reqText(80),
  address: optText(300),
  targetDate: optDate,
  status: z.enum(["DRAFT", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"]).default("DRAFT"),
  description: optText(4000),
  budgetLimitKop: optKop,
});
export const budgetItemSchema = z.object({
  categoryId: z.string().min(1, "Выберите категорию"),
  name: reqText(200),
  quantity: z.number().positive("Количество больше нуля").max(1_000_000).default(1),
  unit: optText(20),
  plannedKop: kop,
  actualCostKop: optKop,
  status: z.enum(["PLANNED", "APPROVED", "ORDERED", "DELIVERED", "CANCELLED"]).default("PLANNED"),
  supplierId: optId,
  deliveryDate: optDate,
  dueDate: optDate,
  fundingSource: z.enum(["UNDEFINED", "OWN_FUNDS", "PARTICIPANT_CONTRIBUTION", "PARTICIPANT_LOAN", "BANK_LOAN", "REVENUE", "OTHER"]).default("UNDEFINED"),
  fundingNote: optText(300),
  responsibleId: optId,
  comment: optText(2000),
});
export const budgetPaymentSchema = z.object({
  amountKop: kopPositive,
  paidAt: dateOnly,
  confirmed: z.boolean().default(false),
  accountId: optId,
  comment: optText(500),
});
export const budgetPaymentConfirmSchema = z.object({ accountId: optId });
export const taskSchema = z.object({
  checklist: text(80).default("Общее").transform((v) => v || "Общее"),
  title: reqText(300),
  description: optText(4000),
  status: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]).default("TODO"),
  dueDate: optDate,
  assigneeId: optId,
});

// ── Investments ──
export const participantSchema = z.object({
  legalEntityId: z.string().min(1, "Выберите юрлицо"),
  kind: z.enum(["PERSON", "COMPANY"]).default("PERSON"),
  displayName: reqText(200),
  contact: optText(200),
  notes: optText(2000),
  shareBp: z.number().int().min(0).max(10000).nullish().transform((v) => (v === undefined ? null : v)),
  shareStatus: z.enum(["NOT_DEFINED", "DRAFT", "AGREED", "REGISTERED"]).default("NOT_DEFINED"),
  charterContributionKop: optKop,
});
export const contributionSchema = z.object({
  type: z.enum(["CASH", "PROPERTY", "INTANGIBLE"]),
  purpose: z.enum(["CHARTER_CAPITAL", "PROPERTY_CONTRIBUTION", "OTHER_INVESTMENT"]),
  amountKop: kop,
  valuationAgreed: z.boolean().default(false),
  valuationNote: optText(1000),
  date: dateOnly,
  status: z.enum(["PLANNED", "COMPLETED", "CANCELLED"]).default("PLANNED"),
  comment: optText(1000),
});
export const loanSchema = z.object({
  principalKop: kopPositive,
  annualRateBp: z.number().int().min(0).max(100000).nullish().transform((v) => (v === undefined ? null : v)),
  issuedAt: dateOnly,
  dueDate: optDate,
  status: z.enum(["PLANNED", "ACTIVE", "REPAID", "CANCELLED"]).default("PLANNED"),
  terms: optText(2000),
});
export const repaymentSchema = z.object({
  amountKop: kopPositive,
  date: dateOnly,
  kind: z.enum(["PRINCIPAL", "INTEREST"]).default("PRINCIPAL"),
  status: z.enum(["PLANNED", "COMPLETED", "CANCELLED"]).default("COMPLETED"),
  comment: optText(500),
});
export const payoutSchema = z.object({
  type: z.enum(["DIVIDEND", "INVESTMENT_RETURN", "OTHER"]),
  amountKop: kopPositive,
  periodLabel: optText(60),
  date: dateOnly,
  status: z.enum(["PLANNED", "COMPLETED", "CANCELLED"]).default("PLANNED"),
  comment: optText(1000),
});

// ── Finance ──
export const accountSchema = z.object({
  legalEntityId: z.string().min(1, "Выберите юрлицо"),
  outletId: optId,
  name: reqText(120),
  type: z.enum(["BANK", "CASH", "CARD", "OTHER"]),
  bankName: optText(120),
  openingBalanceKop: z.number().int().min(-MAX_KOP).max(MAX_KOP).default(0),
  openingDate: dateOnly,
  isArchived: z.boolean().default(false),
});
export const financeCategorySchema = z.object({
  name: reqText(120),
  kind: z.enum(["INCOME", "EXPENSE"]),
  group: z.enum(["REVENUE", "COGS", "OPEX", "PAYROLL", "TAX", "OTHER_INCOME", "OTHER_EXPENSE", "CAPEX", "FINANCING_IN", "FINANCING_OUT"]),
  isArchived: z.boolean().default(false),
});
export const transactionSchema = z
  .object({
    accountId: z.string().min(1, "Выберите счёт"),
    toAccountId: optId,
    outletId: optId,
    categoryId: optId,
    kind: z.enum(["INCOME", "EXPENSE", "TRANSFER"]),
    status: z.enum(["PENDING_APPROVAL", "PLANNED", "COMPLETED", "CANCELLED"]).default("COMPLETED"),
    amountKop: kopPositive,
    date: dateOnly,
    description: reqText(500),
    counterparty: optText(200),
    supplierId: optId,
    participantId: optId,
    recurrence: z.enum(["NONE", "WEEKLY", "MONTHLY", "QUARTERLY"]).default("NONE"),
    recurrenceUntil: optDate,
  })
  .refine((t) => t.kind !== "TRANSFER" || (t.toAccountId && t.toAccountId !== t.accountId), {
    message: "Для перевода укажите другой счёт получателя",
    path: ["toAccountId"],
  })
  .refine((t) => t.recurrence === "NONE" || t.status !== "COMPLETED", {
    message: "Регулярной может быть только плановая операция",
    path: ["recurrence"],
  });
export const periodQuery = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  outletId: z.string().optional(),
});

// ── Suppliers ──
export const supplierSchema = z.object({
  name: reqText(200),
  inn,
  kpp: z.string().trim().regex(/^\d{9}$/, "КПП — 9 цифр").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  phone: optText(40),
  email: z.string().trim().email("Некорректный email").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  website: optText(200),
  address: optText(300),
  assortment: optText(2000),
  paymentTerms: optText(500),
  deliverySchedule: optText(500),
  minOrderKop: optKop,
  comment: optText(2000),
  status: z.enum(["PROSPECT", "ACTIVE", "ARCHIVED"]).default("PROSPECT"),
});
export const supplierContactSchema = z.object({
  name: reqText(120),
  position: optText(120),
  phone: optText(40),
  email: z.string().trim().email("Некорректный email").nullish().or(z.literal("")).transform((v) => (v ? v : null)),
});
export const supplierPriceSchema = z.object({
  itemName: reqText(200),
  unit: reqText(20),
  priceKop: kopPositive,
  validFrom: dateOnly,
  comment: optText(500),
});

export const partial = <T extends z.ZodObject>(s: T) => s.partial();
