import { notifyOwnerLowReview } from "@/server/ops/owner-alerts";
import { syncOrderTelegramStatus } from "@/server/site/telegram-order-status";
import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from "@/server/errors";
import { dummyVerify, hashPassword, verifyPassword } from "@/server/auth/password";
import { normalizeContact, normalizePhone, tokenHash } from "./storefront-account";
import { hitStorefrontLimit } from "./storefront-rate-limit";
import { computeBalances } from "./ops/stock";
import { newTrackingToken } from "@/lib/delivery/nav-link";
import { buildSiteOrderTracking } from "@/lib/delivery/site-tracking";
import { parseAndValidateSiteOrder } from "@/lib/delivery/site-order-validation";
import { validateDeliverySlot } from "@/lib/delivery/site-slot-validation";
import { resolveSiteBonusRedeem } from "@/lib/loyalty/site-bonus-redeem";
import { siteCardQrPayload, siteCardShortCode } from "@/lib/loyalty/site-card-code";
import {
  applyEveningDiscountKop,
  buildEveningDiscountPayload,
  getEveningDiscountConfig,
  resolveEffectiveMskClock,
} from "./site-p2";

const SITE_SESSION_TTL_SEC = 30 * 86400;
const WELCOME_BONUS = 200;
const MIN_DELIVERY_KOP = 70000; // 700 ₽
const FREE_DELIVERY_KOP = 200000; // 2000 ₽
const DELIVERY_FEE_KOP = 34900; // 349 ₽

const DEFAULT_ORIGINS = [
  "https://hlebno-site-proto.vercel.app",
];

function allowedOrigins(): string[] {
  const extra = (process.env.SITE_CORS_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...DEFAULT_ORIGINS, ...extra])];
}

export function resolveSiteOrigin(req: NextRequest): string | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  if (allowedOrigins().includes(origin)) return origin;
  if (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return origin;
  }
  return null;
}

export function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = resolveSiteOrigin(req);
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-QA-Time",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  };
  if (origin) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export function siteOptions(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export function siteJson(req: NextRequest, data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders(req) });
}

export function siteError(req: NextRequest, err: unknown) {
  if (err instanceof AppError) {
    const extra = err.details && typeof err.details === "object" && !Array.isArray(err.details) ? (err.details as Record<string, unknown>) : {};
    return siteJson(req, { error: err.message, ...extra }, err.status);
  }
  if (err instanceof z.ZodError) {
    return siteJson(req, { error: err.issues[0]?.message ?? "Проверьте введённые данные" }, 400);
  }
  console.error("[site-api]", err);
  return siteJson(req, { error: "Внутренняя ошибка сервера" }, 500);
}

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]?.trim() || "unknown";
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function enforceSiteLimit(req: NextRequest, scope: string, limit: number, windowMs = 900_000) {
  const blocked = await hitStorefrontLimit(`site:${scope}:${clientIp(req)}`, limit, windowMs);
  if (blocked) throw new AppError(429, "Слишком много запросов. Подождите немного и повторите.");
}

export function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  const m = auth.match(/^Bearer\s+([a-zA-Z0-9_-]{32,128})$/);
  return m ? m[1] : null;
}

export type LoyaltyTier = {
  id: "myakish" | "korochka" | "zakvaska";
  name: "Старт" | "Свой" | "Про";
  pct: number;
  minSpend: number;
  nextSpend: number | null;
  nextName: string | null;
};

export function computeLoyaltyTier(totalSpentKop: bigint | number): LoyaltyTier {
  const spentRub = Math.floor(Number(totalSpentKop) / 100);
  if (spentRub >= 50000) {
    return { id: "zakvaska", name: "Про", pct: 10, minSpend: 50000, nextSpend: null, nextName: null };
  }
  if (spentRub >= 15000) {
    return { id: "korochka", name: "Свой", pct: 5, minSpend: 15000, nextSpend: 50000, nextName: "Про" };
  }
  return { id: "myakish", name: "Старт", pct: 3, minSpend: 0, nextSpend: 15000, nextName: "Свой" };
}

const accountSelect = {
  id: true,
  customerId: true,
  email: true,
  phone: true,
  cardNumber: true,
  passwordHash: true,
  customer: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      pdConsent: true,
      bonusBalance: true,
      totalSpentKop: true,
    },
  },
} as const;

type LoadedAccount = NonNullable<
  Awaited<ReturnType<typeof db.storefrontAccount.findUnique<{ where: { id: string }; select: typeof accountSelect }>>>
>;

export function formatSiteUser(acc: LoadedAccount, telegram: SiteTelegramInfo = EMPTY_TG) {
  const tier = computeLoyaltyTier(acc.customer.totalSpentKop);
  const totalSpent = Math.floor(Number(acc.customer.totalSpentKop) / 100);
  return {
    id: acc.id,
    customerId: acc.customerId,
    name: acc.customer.name || "",
    email: acc.email,
    phone: acc.phone,
    cardNumber: acc.cardNumber,
    bonusBalance: acc.customer.bonusBalance,
    totalSpent,
    tier,
    telegram,
  };
}

export type SiteTelegramInfo = { linked: boolean; username: string | null; firstName: string | null; linkedAt: string | null };
const EMPTY_TG: SiteTelegramInfo = { linked: false, username: null, firstName: null, linkedAt: null };

export async function getSiteTelegramInfo(phone: string | null | undefined): Promise<SiteTelegramInfo> {
  if (!phone) return EMPTY_TG;
  const link = await db.siteTelegramLink.findUnique({
    where: { phone },
    select: { telegramUsername: true, telegramFirstName: true, createdAt: true },
  });
  if (!link) return EMPTY_TG;
  return {
    linked: true,
    username: link.telegramUsername?.replace(/^@/, "") || null,
    firstName: link.telegramFirstName || null,
    linkedAt: link.createdAt.toISOString(),
  };
}

export async function formatSiteUserFull(acc: LoadedAccount) {
  return formatSiteUser(acc, await getSiteTelegramInfo(acc.phone));
}

export async function getSiteSessionAccount(req: NextRequest): Promise<LoadedAccount | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const session = await db.storefrontSession.findUnique({
    where: { tokenHash: tokenHash(token) },
    select: { expiresAt: true, account: { select: accountSelect } },
  });
  if (!session || session.expiresAt <= new Date() || !session.account.customer.pdConsent) return null;
  return session.account;
}

async function resolveSiteOutlet() {
  const preferredId = process.env.STOREFRONT_OUTLET_ID?.trim();
  const outlet = preferredId
    ? await db.outlet.findFirst({ where: { id: preferredId, status: "OPEN" }, select: { id: true, name: true, address: true, legalEntityId: true } })
    : await db.outlet.findFirst({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, address: true, legalEntityId: true } });
  if (!outlet) throw new AppError(503, "Точка выдачи не настроена");
  return outlet;
}

// ── 1. Каталог ──

export type SiteProductNutrition = {
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
};

export function parseSiteNutrition(raw: string | null | undefined): SiteProductNutrition | null {
  if (!raw || !raw.trim()) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const num = (v: unknown): number | null => {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
    };
    const res: SiteProductNutrition = {
      kcal: num(obj.kcal ?? obj.calories),
      protein: num(obj.protein ?? obj.proteins),
      fat: num(obj.fat ?? obj.fats),
      carbs: num(obj.carbs ?? obj.carbohydrates),
    };
    if (res.kcal == null && res.protein == null && res.fat == null && res.carbs == null) return null;
    return res;
  } catch {
    return null;
  }
}

export async function getSiteCatalog(qaTimeRaw?: string | null) {
  const [outlet, eveningConfig] = await Promise.all([
    resolveSiteOutlet(),
    getEveningDiscountConfig(),
  ]);
  const mskClock = resolveEffectiveMskClock(qaTimeRaw);
  const eveningDiscount = buildEveningDiscountPayload(eveningConfig, mskClock);
  const products = await db.product.findMany({
    where: {
      isActive: true,
      showOnSite: true,
      priceKop: { gt: 0 },
    },
    orderBy: [{ sku: "asc" }, { name: "asc" }],
    select: {
      id: true,
      sku: true,
      siteSlug: true,
      name: true,
      priceKop: true,
      weightGrams: true,
      unit: true,
      description: true,
      composition: true,
      allergens: true,
      nutrition: true,
      shelfLifeHours: true,
      storage: true,
      category: { select: { name: true } },
      stockItem: { select: { id: true } },
    },
  });

  const balances = await computeBalances([outlet.legalEntityId], undefined, outlet.id);
  const balByItem = new Map<string, number>();
  for (const b of balances) {
    balByItem.set(b.itemId, (balByItem.get(b.itemId) ?? 0) + b.qtyMilli);
  }

  return {
    outlet: { id: outlet.id, name: outlet.name, address: outlet.address },
    eveningDiscount,
    products: products.map((p) => {
      const stock = p.stockItem
        ? Math.max(0, Math.floor((balByItem.get(p.stockItem.id) ?? 0) / 1000))
        : 10;
      const inStock = stock > 0;
      const status = stock <= 0 ? "out" : stock <= 3 ? "low" : "in";
      const catName = p.category?.name ?? "Витрина";
      const priced = applyEveningDiscountKop(p.priceKop ?? BigInt(0), catName, eveningConfig, mskClock);
      return {
        id: p.id,
        slug: p.siteSlug ?? p.id,
        sku: p.sku,
        name: p.name,
        category: catName,
        price: Math.round(Number(priced.unitPriceKop) / 100),
        originalPrice: Math.round(Number(priced.originalPriceKop) / 100),
        priceKop: Number(priced.unitPriceKop),
        eveningDiscountApplied: priced.applied,
        eveningDiscountPct: priced.discountPct,
        stock,
        inStock,
        status,
        weightGrams: p.weightGrams,
        unit: p.unit,
        description: p.description ?? null,
        composition: p.composition ?? null,
        allergens: p.allergens ?? null,
        nutrition: parseSiteNutrition(p.nutrition),
        shelfLifeHours: p.shelfLifeHours ?? null,
        storage: p.storage ?? null,
      };
    }),
  };
}

// ── 2. Клиенты и авторизация ──

const registerSchema = z.object({
  name: z.string().trim().min(1, "Укажите имя").max(80),
  email: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  password: z.string().min(6, "Пароль должен быть не короче 6 символов").max(128),
});

export async function registerSiteAccount(raw: unknown) {
  const input = registerSchema.parse(raw);
  const email = input.email ? normalizeContact("email", input.email) : null;
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (!email && !phone) throw badRequest("Укажите email или телефон");

  const existing = await db.storefrontAccount.findFirst({
    where: {
      OR: [
        ...(email ? [{ email }] : []),
        ...(phone ? [{ phone }] : []),
      ],
    },
    select: { id: true, email: true, phone: true },
  });
  if (existing) {
    if (email && existing.email === email) throw conflict("Этот email уже зарегистрирован");
    throw conflict("Этот телефон уже зарегистрирован");
  }

  const passwordHash = await hashPassword(input.password);
  const token = randomBytes(32).toString("base64url");
  const cardNumber = "LD-" + randomBytes(4).toString("hex").toUpperCase();
  const now = new Date();

  const acc = await db.$transaction(async (tx) => {
    const created = await tx.storefrontAccount.create({
      data: {
        email,
        phone,
        passwordHash,
        cardNumber,
        consentVersion: "qa-2026-12",
        customer: {
          create: {
            name: input.name,
            email,
            phone,
            pdConsent: true,
            pdConsentAt: now,
            bonusBalance: WELCOME_BONUS,
            totalSpentKop: BigInt(0),
            tags: "сайт",
          },
        },
      },
      select: accountSelect,
    });
    await tx.storefrontSession.create({
      data: {
        accountId: created.id,
        tokenHash: tokenHash(token),
        expiresAt: new Date(Date.now() + SITE_SESSION_TTL_SEC * 1000),
      },
    });
    return created;
  });

  return { token, user: await formatSiteUserFull(acc), welcomeBonus: WELCOME_BONUS };
}

const loginSchema = z.object({
  login: z.string().trim().optional(),
  email: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  password: z.string().min(1, "Введите пароль").max(128),
});

export async function loginSiteAccount(raw: unknown) {
  const input = loginSchema.parse(raw);
  const identifier = (input.login || input.email || input.phone || "").trim();
  if (!identifier) throw badRequest("Укажите email или телефон");

  const acc = identifier.includes("@")
    ? await db.storefrontAccount.findUnique({ where: { email: normalizeContact("email", identifier) }, select: accountSelect })
    : await findStorefrontAccountByNormalizedPhone(db, normalizePhone(identifier));
  if (!acc || !acc.passwordHash) {
    await dummyVerify(input.password);
    throw unauthorized("Неверный логин или пароль");
  }
  const ok = await verifyPassword(input.password, acc.passwordHash);
  if (!ok) throw unauthorized("Неверный логин или пароль");
  if (!acc.customer.pdConsent) throw forbidden("Доступ к аккаунту отозван");

  const token = randomBytes(32).toString("base64url");
  await db.storefrontSession.create({
    data: {
      accountId: acc.id,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + SITE_SESSION_TTL_SEC * 1000),
    },
  });

  return { token, user: await formatSiteUserFull(acc) };
}


async function findCustomerByNormalizedPhone(
  tx: Prisma.TransactionClient | typeof db,
  normalizedPhone: string,
) {
  const exact = await tx.customer.findFirst({
    where: { phone: normalizedPhone },
    select: { id: true, name: true, email: true, phone: true, pdConsent: true, bonusBalance: true, totalSpentKop: true },
  });
  if (exact) return exact;
  const last10 = normalizedPhone.replace(/\D/g, "").slice(-10);
  if (last10.length !== 10) return null;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Customer"
    WHERE right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = ${last10}
    ORDER BY "createdAt" ASC
    LIMIT 1
  `;
  if (!rows[0]?.id) return null;
  return tx.customer.findUnique({
    where: { id: rows[0].id },
    select: { id: true, name: true, email: true, phone: true, pdConsent: true, bonusBalance: true, totalSpentKop: true },
  });
}

async function findStorefrontAccountByNormalizedPhone(
  tx: Prisma.TransactionClient | typeof db,
  normalizedPhone: string,
) {
  const exact = await tx.storefrontAccount.findUnique({
    where: { phone: normalizedPhone },
    select: accountSelect,
  });
  if (exact) return exact;
  const last10 = normalizedPhone.replace(/\D/g, "").slice(-10);
  if (last10.length !== 10) return null;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "StorefrontAccount"
    WHERE right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = ${last10}
    ORDER BY "createdAt" ASC
    LIMIT 1
  `;
  if (!rows[0]?.id) return null;
  return tx.storefrontAccount.findUnique({
    where: { id: rows[0].id },
    select: accountSelect,
  });
}

const phoneLoginSchema = z.object({
  phone: z.string().trim().min(1, "Укажите телефон"),
  code: z.string().trim().min(1, "Введите код").max(12),
  name: z.string().trim().max(80).optional().nullable(),
});

export async function loginSiteByPhone(raw: unknown) {
  if (process.env.SITE_TG_BOT_TOKEN?.trim()) {
    const { verifySiteTelegramCode } = await import("@/server/site/telegram-auth");
    return verifySiteTelegramCode(raw);
  }

  const input = phoneLoginSchema.parse(raw);
  const rawEnv = process.env.SITE_DEMO_SMS_CODE;
  const expectedCode = rawEnv !== undefined ? rawEnv.trim() : "1234";
  if (!expectedCode || expectedCode.toLowerCase() === "disabled") {
    throw forbidden("Вход по демо-коду отключён");
  }
  if (input.code !== expectedCode) {
    throw unauthorized("Неверный код. Для демо введите " + expectedCode);
  }

  const phone = normalizePhone(input.phone);
  const cleanName = input.name?.trim() || "";
  return issueSitePhoneSession(phone, cleanName);
}

export async function issueSitePhoneSession(phone: string, cleanName: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();

  const { acc, created } = await db.$transaction(async (tx) => {
    let account = await findStorefrontAccountByNormalizedPhone(tx, phone);
    let isNew = false;

    if (!account) {
      const existingCust = await findCustomerByNormalizedPhone(tx, phone);
      if (existingCust) {
        if (!existingCust.pdConsent) throw forbidden("Доступ к аккаунту отозван");
        const byCust = await tx.storefrontAccount.findUnique({
          where: { customerId: existingCust.id },
          select: accountSelect,
        });
        if (byCust) {
          if (!byCust.phone) {
            account = await tx.storefrontAccount.update({
              where: { id: byCust.id },
              data: { phone },
              select: accountSelect,
            });
          } else {
            account = byCust;
          }
        } else {
          account = await tx.storefrontAccount.create({
            data: {
              customerId: existingCust.id,
              email: existingCust.email || null,
              phone,
              cardNumber: "LD-" + randomBytes(4).toString("hex").toUpperCase(),
              consentVersion: "qa-2026-12",
            },
            select: accountSelect,
          });
        }
      } else {
        isNew = true;
        account = await tx.storefrontAccount.create({
          data: {
            phone,
            cardNumber: "LD-" + randomBytes(4).toString("hex").toUpperCase(),
            consentVersion: "qa-2026-12",
            customer: {
              create: {
                name: cleanName || "Гость",
                phone,
                pdConsent: true,
                pdConsentAt: now,
                bonusBalance: WELCOME_BONUS,
                totalSpentKop: BigInt(0),
                tags: "сайт",
              },
            },
          },
          select: accountSelect,
        });
      }
    }

    if (!account.customer.pdConsent) throw forbidden("Доступ к аккаунту отозван");

    if (cleanName && (!account.customer.name || account.customer.name === "Гость")) {
      await tx.customer.update({
        where: { id: account.customerId },
        data: { name: cleanName },
      });
      account = {
        ...account,
        customer: { ...account.customer, name: cleanName },
      };
    }

    await tx.storefrontSession.create({
      data: {
        accountId: account.id,
        tokenHash: tokenHash(token),
        expiresAt: new Date(Date.now() + SITE_SESSION_TTL_SEC * 1000),
      },
    });

    return { acc: account, created: isNew };
  });

  return {
    token,
    user: await formatSiteUserFull(acc),
    created,
    welcomeBonus: created ? WELCOME_BONUS : 0,
  };
}

const updateMeSchema = z.object({
  name: z.string().trim().min(2, "Введите имя").max(80),
});

export async function updateSiteAccountName(req: NextRequest, raw: unknown) {
  const acc = await getSiteSessionAccount(req);
  if (!acc) throw unauthorized("Войдите в аккаунт");
  const input = updateMeSchema.parse(raw);
  await db.customer.update({
    where: { id: acc.customerId },
    data: { name: input.name },
  });
  const updated = { ...acc, customer: { ...acc.customer, name: input.name } };
  return { ok: true, user: await formatSiteUserFull(updated) };
}

export async function logoutSiteAccount(req: NextRequest) {
  const token = bearerToken(req);
  if (token) {
    await db.storefrontSession.deleteMany({ where: { tokenHash: tokenHash(token) } });
  }
  return { ok: true };
}

// ── 3. Заказы и статусы ──

function computeOrderStatusMeta(status: string, isDelivery: boolean, needsKitchen: boolean): { label: string; stage: number } {
  switch (status) {
    case "NEW":
      return { label: "Оформлен", stage: 0 };
    case "CONFIRMED":
    case "IN_PRODUCTION":
      return { label: needsKitchen ? "Печём" : "Собираем", stage: 1 };
    case "READY":
      return isDelivery
        ? { label: "Собран", stage: 1 }
        : { label: "Готов к выдаче", stage: 2 };
    case "DELIVERING":
      return { label: "В пути", stage: 2 };
    case "DONE":
      return { label: isDelivery ? "Доставлен" : "Выдан", stage: 3 };
    case "CANCELLED":
      return { label: "Отменён", stage: -1 };
    default:
      return { label: status, stage: 0 };
  }
}

const orderSelect = {
  id: true,
  number: true,
  status: true,
  paymentStatus: true,
  dueAt: true,
  dueEndAt: true,
  isDelivery: true,
  address: true,
  addressLat: true,
  addressLng: true,
  outlet: {
    select: {
      name: true,
      address: true,
      lat: true,
      lng: true,
    },
  },
  delivery: {
    select: {
      status: true,
      carrier: true,
      lastLat: true,
      lastLng: true,
      lastLocatedAt: true,
    },
  },
  recipientName: true,
  recipientPhone: true,
  deliveryFeeKop: true,
  discountKop: true,
  totalKop: true,
  bonusRedeemed: true,
  bonusEarned: true,
  bonusCredited: true,
  trackingToken: true,
  comment: true,
  createdAt: true,
  updatedAt: true,
  customerId: true,
  review: {
    select: {
      id: true,
      score: true,
      tags: true,
      comment: true,
      createdAt: true,
    },
  },
  lines: {
    select: {
      productId: true,
      name: true,
      qtyMilli: true,
      priceKop: true,
      amountKop: true,
      product: { select: { siteSlug: true, needsKitchen: true } },
    },
  },
} as const;

type LoadedOrder = NonNullable<
  Awaited<ReturnType<typeof db.order.findUnique<{ where: { id: string }; select: typeof orderSelect }>>>
>;

function formatSiteReview(r: { id: string; score: number; tags: string[]; comment: string | null; createdAt: Date }) {
  return {
    id: r.id,
    score: r.score,
    tags: r.tags,
    comment: r.comment,
    createdAt: r.createdAt.toISOString(),
  };
}

export function formatSiteOrder(o: LoadedOrder) {
  const needsKitchen = o.lines.some((l) => Boolean(l.product?.needsKitchen));
  const meta = computeOrderStatusMeta(o.status, o.isDelivery, needsKitchen);
  const statusLabel = meta.label;
  const total = Math.round(Number(o.totalKop) / 100);
  const deliveryFee = Math.round(Number(o.deliveryFeeKop) / 100);
  const discount = Math.round(Number(o.discountKop) / 100);
  const subtotal = total - deliveryFee + discount;
  return {
    id: o.id,
    number: o.number,
    code: "LD-" + o.number,
    status: o.status,
    statusLabel,
    stage: meta.stage,
    needsKitchen,
    paymentStatus: o.paymentStatus,
    method: o.isDelivery ? "delivery" : "pickup",
    address: o.address,
    name: o.recipientName,
    phone: o.recipientPhone,
    comment: o.comment,
    subtotal,
    deliveryFee,
    discount,
    total,
    bonusRedeemed: o.bonusRedeemed,
    bonusEarned: o.bonusEarned,
    bonusCredited: o.bonusCredited,
    trackingToken: o.trackingToken,
    tracking: buildSiteOrderTracking(o),
    dueAt: o.dueAt ? o.dueAt.toISOString() : null,
    dueEndAt: o.dueEndAt ? o.dueEndAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    review: o.review ? formatSiteReview(o.review) : null,
    items: o.lines.map((l) => ({
      productId: l.productId,
      slug: l.product?.siteSlug ?? l.productId ?? "",
      title: l.name,
      qty: Math.max(1, Math.round(l.qtyMilli / 1000)),
      price: Math.round(Number(l.priceKop) / 100),
      amount: Math.round(Number(l.amountKop) / 100),
    })),
  };
}


const PAY_LABELS: Record<string, string> = {
  card: "Оплата картой при получении",
  sbp: "Оплата по СБП при получении",
  cash: "Оплата наличными при получении",
};

export async function createSiteOrder(buyer: LoadedAccount | null, raw: unknown, qaTimeRaw?: string | null) {
  const input = parseAndValidateSiteOrder(raw);
  const [outlet, eveningConfig] = await Promise.all([
    resolveSiteOutlet(),
    getEveningDiscountConfig(),
  ]);
  const mskClock = resolveEffectiveMskClock(qaTimeRaw);
  const phone = normalizePhone(input.phone);
  const isDelivery = input.isDelivery;

  // Merge duplicate keys safely
  const merged = new Map<string, { slug?: string; productId?: string; qty: number }>();
  for (const it of input.items) {
    const k = it.slug || it.productId;
    if (!k) throw badRequest("Не указан товар");
    const prev = merged.get(k);
    if (prev) prev.qty += it.qty;
    else merged.set(k, { slug: it.slug, productId: it.productId, qty: it.qty });
  }

  const slugs = [...merged.values()].map((i) => i.slug).filter((x): x is string => !!x);
  const ids = [...merged.values()].map((i) => i.productId).filter((x): x is string => !!x);

  const dbProducts = await db.product.findMany({
    where: {
      isActive: true,
      showOnSite: true,
      priceKop: { gt: 0 },
      OR: [
        ...(slugs.length ? [{ siteSlug: { in: slugs } }] : []),
        ...(ids.length ? [{ id: { in: ids } }] : []),
      ],
    },
    select: { id: true, siteSlug: true, name: true, priceKop: true, category: { select: { name: true } } },
  });

  const byKey = new Map<string, (typeof dbProducts)[number]>();
  for (const p of dbProducts) {
    byKey.set(p.id, p);
    if (p.siteSlug) byKey.set(p.siteSlug, p);
  }

  const lines: { productId: string; name: string; priceKop: bigint; qtyMilli: number; amountKop: bigint }[] = [];
  let subtotalKop = BigInt(0);
  let eveningDiscountAppliedPct = 0;
  for (const [k, reqItem] of merged.entries()) {
    const p = byKey.get(k);
    if (!p || !p.priceKop) throw badRequest(`Товар «${k}» недоступен для заказа`);
    const priced = applyEveningDiscountKop(p.priceKop, p.category?.name, eveningConfig, mskClock);
    if (priced.applied) eveningDiscountAppliedPct = priced.discountPct;
    const amountKop = priced.unitPriceKop * BigInt(reqItem.qty);
    subtotalKop += amountKop;
    lines.push({
      productId: p.id,
      name: p.name,
      priceKop: priced.unitPriceKop,
      qtyMilli: reqItem.qty * 1000,
      amountKop,
    });
  }

  if (isDelivery && subtotalKop < BigInt(MIN_DELIVERY_KOP)) {
    throw badRequest("Минимальная сумма доставки — 700 ₽");
  }

  const deliveryFeeKop = isDelivery
    ? (subtotalKop >= BigInt(FREE_DELIVERY_KOP) ? BigInt(0) : BigInt(DELIVERY_FEE_KOP))
    : BigInt(0);

  let dueAt: Date | null = null;
  let dueEndAt: Date | null = null;
  if (input.dueAt) {
    const parsed = new Date(input.dueAt);
    if (Number.isNaN(parsed.getTime())) throw badRequest("Некорректное время выдачи");
    const nowMs = Date.now();
    if (parsed.getTime() < nowMs - 5 * 60_000) throw badRequest("Выбранное время уже прошло — выберите более поздний слот");
    if (parsed.getTime() > nowMs + 7 * 86400_000) throw badRequest("Можно выбрать время в пределах 7 дней");
    dueAt = parsed;
    if (isDelivery) {
      // Интервал доставки: проверяем сетку 2-часовых интервалов, день и запас времени.
      const slot = validateDeliverySlot(input.dueAt, input.dueEndAt ?? null, new Date(nowMs));
      dueAt = slot.start;
      dueEndAt = slot.end;
    }
  }

  const payNote = PAY_LABELS[input.paymentMethod] ?? PAY_LABELS.card;
  const eveningNote = eveningDiscountAppliedPct > 0 ? `Спасаем выпечку −${eveningDiscountAppliedPct}%` : "";
  const fullComment = [payNote, eveningNote, input.comment?.trim()].filter(Boolean).join(" · ");

  const created = await db.$transaction(async (tx) => {
    let customerId: string;
    let bonusRedeemed = 0;
    let bonusEarned = 0;
    const wantsBonuses = !!input.useBonuses || (input.bonusAmount != null && input.bonusAmount > 0);
    if (!buyer && wantsBonuses) {
      resolveSiteBonusRedeem({ loggedIn: false, useBonuses: !!input.useBonuses, bonusAmount: input.bonusAmount, balance: 0, subtotalRub: 0 });
    }

    if (buyer) {
      customerId = buyer.customerId;
      const freshCust = await tx.customer.findUnique({
        where: { id: customerId },
        select: { id: true, bonusBalance: true, totalSpentKop: true, name: true },
      });
      if (!freshCust) throw unauthorized("Аккаунт не найден");
      if (!freshCust.name && input.name) {
        await tx.customer.update({ where: { id: customerId }, data: { name: input.name } });
      }
      const tier = computeLoyaltyTier(freshCust.totalSpentKop);
      const subtotalRub = Math.floor(Number(subtotalKop) / 100);
      if (wantsBonuses) {
        // Сервер сам считает допустимый максимум и отклоняет завышенную сумму от клиента.
        bonusRedeemed = resolveSiteBonusRedeem({
          loggedIn: true,
          useBonuses: !!input.useBonuses,
          bonusAmount: input.bonusAmount ?? null,
          balance: freshCust.bonusBalance,
          subtotalRub,
        });
        if (bonusRedeemed > 0) {
          const dec = await tx.customer.updateMany({
            where: { id: customerId, bonusBalance: { gte: bonusRedeemed } },
            data: { bonusBalance: { decrement: bonusRedeemed } },
          });
          if (!dec.count) throw conflict("Недостаточно бонусов — обновите страницу");
        }
      }
      const paidGoodsRub = Math.max(0, subtotalRub - bonusRedeemed);
      bonusEarned = Math.floor(paidGoodsRub * (tier.pct / 100));
    } else {
      const existingGuest = await findCustomerByNormalizedPhone(tx, phone);
      if (existingGuest) {
        customerId = existingGuest.id;
        const tier = computeLoyaltyTier(existingGuest.totalSpentKop);
        const subtotalRub = Math.floor(Number(subtotalKop) / 100);
        bonusEarned = Math.floor(subtotalRub * (tier.pct / 100));
      } else {
        const guest = await tx.customer.create({
          data: {
            name: input.name,
            phone,
            email: input.email ? normalizeContact("email", input.email) : null,
            pdConsent: true,
            pdConsentAt: new Date(),
            tags: "сайт, гость",
          },
          select: { id: true },
        });
        customerId = guest.id;
      }
    }

    const discountKop = BigInt(bonusRedeemed * 100);
    const totalKop = subtotalKop - discountKop + deliveryFeeKop;

    const order = await tx.order.create({
      data: {
        source: "SITE",
        status: "NEW",
        paymentStatus: "UNPAID",
        legalEntityId: outlet.legalEntityId,
        outletId: outlet.id,
        customerId,
        recipientName: input.name,
        recipientPhone: phone,
        isDelivery,
        address: isDelivery ? input.address?.trim() ?? null : (outlet.address ?? "Самовывоз — ладно."),
        addressLat: isDelivery && input.addressLat != null && input.addressLng != null ? input.addressLat : null,
        addressLng: isDelivery && input.addressLat != null && input.addressLng != null ? input.addressLng : null,
        deliveryFeeKop,
        discountKop,
        totalKop,
        bonusRedeemed,
        bonusEarned,
        bonusCredited: false,
        dueAt,
        dueEndAt,
        trackingToken: newTrackingToken(),
        comment: fullComment,
        lines: { create: lines },
        // Заказ с доставкой сразу попадает в раздел «Доставка»; наложенный платёж — только при оплате наличными.
        ...(isDelivery
          ? { delivery: { create: { carrier: "OWN", status: "PLANNED", cashToCollectKop: BigInt(0) } } }
          : {}),
      },
      select: orderSelect,
    });
    return order;
  });

  await syncOrderTelegramStatus(created.id);

  const updatedAccount = buyer
    ? await db.storefrontAccount.findUnique({ where: { id: buyer.id }, select: accountSelect })
    : null;

  return {
    order: formatSiteOrder(created),
    user: updatedAccount ? await formatSiteUserFull(updatedAccount) : null,
  };
}

export async function listSiteOrders(buyer: LoadedAccount) {
  const rows = await db.order.findMany({
    where: { source: "SITE", customerId: buyer.customerId, deliverySimulation: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
    select: orderSelect,
  });
  return {
    orders: rows.map(formatSiteOrder),
    user: await formatSiteUserFull(buyer),
  };
}

export async function getSiteOrderById(
  idOrNumber: string,
  buyer: LoadedAccount | null,
  opts: { token?: string | null; phone?: string | null }
) {
  const num = /^\d+$/.test(idOrNumber) ? Number(idOrNumber) : null;
  const order = await db.order.findFirst({
    where: num != null ? { number: num, deliverySimulation: false } : { id: idOrNumber, deliverySimulation: false },
    select: orderSelect,
  });
  if (!order) throw notFound("Заказ не найден");

  const ownsByAccount = !!(buyer && order.customerId && order.customerId === buyer.customerId);
  const ownsByToken = !!(opts.token && order.trackingToken && opts.token === order.trackingToken);
  let ownsByPhone = false;
  if (opts.phone && order.recipientPhone) {
    try {
      ownsByPhone = normalizePhone(opts.phone) === normalizePhone(order.recipientPhone);
    } catch {
      ownsByPhone = false;
    }
  }
  if (!ownsByAccount && !ownsByToken && !ownsByPhone) {
    throw unauthorized("Нет доступа к этому заказу");
  }

  return { order: formatSiteOrder(order), user: buyer ? await formatSiteUserFull(buyer) : null };
}

/**
 * Начисляет бонусы клиенту при переводе заказа в статус DONE (идемпотентно).
 * Вызывается внутри транзакции смены статуса заказа / доставки в OS.
 */
export async function creditOrderBonusesTx(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      customerId: true,
      bonusEarned: true,
      bonusCredited: true,
      totalKop: true,
      deliveryFeeKop: true,
    },
  });
  if (!order || !order.customerId || order.bonusCredited || order.status === "CANCELLED") return;

  let earned = order.bonusEarned;
  if (earned <= 0 && order.totalKop > BigInt(0)) {
    const cust = await tx.customer.findUnique({
      where: { id: order.customerId },
      select: { totalSpentKop: true },
    });
    if (cust) {
      const tier = computeLoyaltyTier(cust.totalSpentKop);
      const goodsKop = order.totalKop > order.deliveryFeeKop ? order.totalKop - order.deliveryFeeKop : BigInt(0);
      const goodsRub = Math.floor(Number(goodsKop) / 100);
      earned = Math.floor(goodsRub * (tier.pct / 100));
    }
  }

  const marked = await tx.order.updateMany({
    where: { id: orderId, bonusCredited: false },
    data: { bonusCredited: true, ...(earned > order.bonusEarned ? { bonusEarned: earned } : {}) },
  });
  if (!marked.count) return;

  await tx.customer.update({
    where: { id: order.customerId },
    data: {
      ...(earned > 0 ? { bonusBalance: { increment: earned } } : {}),
      ...(order.totalKop > BigInt(0) ? { totalSpentKop: { increment: order.totalKop } } : {}),
    },
  });
}

const submitReviewSchema = z.object({
  score: z.number().int("Оценка должна быть целым числом").min(1, "Оценка от 1 до 5").max(5, "Оценка от 1 до 5"),
  tags: z.array(z.string().trim().min(1).max(64, "Слишком длинный тег")).max(10, "Максимум 10 тегов").optional().default([]),
  comment: z.string().trim().max(500, "Комментарий до 500 символов").optional().nullable(),
});

export async function submitSiteOrderReview(
  idOrNumber: string,
  buyer: LoadedAccount | null,
  opts: { token?: string | null },
  raw: unknown
) {
  const input = submitReviewSchema.parse(raw);
  const num = /^\d+$/.test(idOrNumber) ? Number(idOrNumber) : null;
  const order = await db.order.findFirst({
    where: num != null ? { number: num, deliverySimulation: false } : { id: idOrNumber, deliverySimulation: false },
    select: {
      id: true,
      number: true,
      legalEntityId: true,
      customerId: true,
      status: true,
      trackingToken: true,
      review: { select: { id: true, score: true, tags: true, comment: true, createdAt: true } },
      delivery: { select: { id: true, ratingScore: true } },
    },
  });
  if (!order) throw notFound("Заказ не найден");

  if (buyer) {
    if (!order.customerId || order.customerId !== buyer.customerId) {
      throw forbidden("Нет доступа к этому заказу");
    }
  } else if (!(opts.token && order.trackingToken && opts.token === order.trackingToken)) {
    throw unauthorized("Требуется вход в аккаунт");
  }

  if (order.status !== "DONE") {
    throw badRequest("Оценить можно только доставленный или выданный заказ");
  }

  if (order.review) {
    throw new AppError(409, "Отзыв уже отправлен", "already_reviewed", {
      review: formatSiteReview(order.review),
    });
  }

  const tags = [...new Set(input.tags)];
  const comment = input.comment && input.comment.length > 0 ? input.comment : null;

  try {
    const created = await db.$transaction(async (tx) => {
      const rev = await tx.orderReview.create({
        data: {
          orderId: order.id,
          customerId: order.customerId,
          score: input.score,
          tags,
          comment,
        },
        select: { id: true, score: true, tags: true, comment: true, createdAt: true },
      });
      if (order.delivery && order.delivery.ratingScore == null) {
        await tx.delivery.update({
          where: { id: order.delivery.id },
          data: { ratingScore: input.score, ratingAt: new Date() },
        });
      }
      return rev;
    });
    return { ok: true, review: formatSiteReview(created) };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002") {
      const existing = await db.orderReview.findUnique({
        where: { orderId: order.id },
        select: { id: true, score: true, tags: true, comment: true, createdAt: true },
      });
      throw new AppError(409, "Отзыв уже отправлен", "already_reviewed", {
        review: existing ? formatSiteReview(existing) : null,
      });
    }
    throw err;
  }
}

/** Карта ладно. для показа на кассе: непрозрачный идентификатор без персональных данных. */
export async function getSiteLoyaltyCard(buyer: LoadedAccount) {
  const tier = computeLoyaltyTier(buyer.customer.totalSpentKop);
  return {
    ok: true,
    card: {
      cardId: buyer.cardNumber,
      qrPayload: siteCardQrPayload(buyer.cardNumber),
      shortCode: siteCardShortCode(buyer.cardNumber),
      bonusBalance: buyer.customer.bonusBalance,
      tier: { id: tier.id, name: tier.name, pct: tier.pct },
    },
  };
}
