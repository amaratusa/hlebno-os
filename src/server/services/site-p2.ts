import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import {
  DEFAULT_EVENING_DISCOUNT_CONFIG,
  applyEveningDiscountKop,
  buildEveningDiscountPayload,
  getMskClock,
  normalizeEveningDiscountConfig,
  parseQaTimeOverride,
  type EveningDiscountConfig,
  type MskClock,
} from "@/lib/site/evening-discount";
import { DEFAULT_HOT_NOW_WINDOW_MIN, buildHotNowItems } from "@/lib/site/hot-now";
import {
  WEEKDAY_LABELS,
  computeNextDeliveryDate,
  computeSubscriptionPricing,
  createSubscriptionSchema,
  isBreadCategory,
  normalizeWeekdays,
  planDueSubscriptionOrders,
  updateSubscriptionSchema,
} from "@/lib/site/subscription";

export const EVENING_DISCOUNT_SETTING_KEY = "site.evening_discount.config";
export const HOT_NOW_SETTING_KEY = "site.hot_now.config";

export interface StorySlide {
  image: string;
  title: string;
  text: string;
  ctaLabel?: string;
  ctaHref?: string;
}

export const storySlideSchema = z.object({
  image: z.string().trim().min(1, "Укажите изображение слайда").max(300),
  title: z.string().trim().min(1, "Укажите заголовок слайда").max(120),
  text: z.string().trim().min(1, "Укажите текст слайда").max(400),
  ctaLabel: z.string().trim().max(60).optional(),
  ctaHref: z.string().trim().max(200).optional(),
});

export const siteStoryInputSchema = z.object({
  title: z.string().trim().min(1, "Укажите название истории").max(48),
  badge: z.string().trim().max(24).optional().nullable(),
  coverImage: z.string().trim().min(1, "Укажите обложку").max(300),
  slides: z.array(storySlideSchema).min(1, "Добавьте хотя бы один слайд").max(8),
  sortOrder: z.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
  isDemo: z.boolean().default(false),
});

export const DEFAULT_DEMO_STORIES: Array<{
  id: string;
  title: string;
  badge: string | null;
  coverImage: string;
  slides: StorySlide[];
  sortOrder: number;
  isDemo: boolean;
}> = [
  {
    id: "demo-story-baking",
    title: "Как мы печём",
    badge: "Демо",
    coverImage: "img/sourdough.jpg",
    sortOrder: 1,
    isDemo: true,
    slides: [
      {
        image: "img/sourdough.jpg",
        title: "Хлеб на живой закваске",
        text: "Тесто отдыхает в холодной расстойке, поэтому у буханки тонкая хрустящая корочка и лёгкий мякиш.",
        ctaLabel: "Смотреть хлеб",
        ctaHref: "catalog.html#bread",
      },
      {
        image: "img/hero-loaf.jpg",
        title: "Выпечка с самого утра",
        text: "Первые партии выходят к открытию пекарни в 08:00 — следите за блоком «Горячее сейчас» на главной.",
        ctaLabel: "В каталог",
        ctaHref: "catalog.html",
      },
    ],
  },
  {
    id: "demo-story-pastry",
    title: "Свежая выпечка",
    badge: "Демо",
    coverImage: "img/croissant.jpg",
    sortOrder: 2,
    isDemo: true,
    slides: [
      {
        image: "img/croissant-pistachio.jpg",
        title: "Слоёные круассаны",
        text: "Классический и фисташковый круассаны — печём небольшими партиями в течение дня.",
        ctaLabel: "Выбрать выпечку",
        ctaHref: "catalog.html#bakery",
      },
      {
        image: "img/focaccia.jpg",
        title: "Фокачча с томатами",
        text: "Воздушное тесто на оливковом масле с вялеными томатами и травами.",
        ctaLabel: "Открыть выпечку",
        ctaHref: "catalog.html#bakery",
      },
    ],
  },
  {
    id: "demo-story-card",
    title: "карта ладно.",
    badge: "Демо",
    coverImage: "img/gift.jpg",
    sortOrder: 3,
    isDemo: true,
    slides: [
      {
        image: "img/gift.jpg",
        title: "200 бонусов на старт",
        text: "Уровни Старт 3%, Свой 5% и Про 10%. Бонусами можно оплатить до 25% стоимости товаров.",
        ctaLabel: "Открыть карту",
        ctaHref: "profile.html",
      },
      {
        image: "img/breakfast.jpg",
        title: "QR-код в личном кабинете",
        text: "Нажмите «Показать код» в кабинете или меню, чтобы быстро показать номер карты на кассе.",
        ctaLabel: "В кабинет",
        ctaHref: "profile.html",
      },
    ],
  },
  {
    id: "demo-story-delivery",
    title: "Доставка и самовывоз",
    badge: "Демо",
    coverImage: "img/breakfast.jpg",
    sortOrder: 4,
    isDemo: true,
    slides: [
      {
        image: "img/breakfast.jpg",
        title: "Быстро или ко времени",
        text: "Быстрая доставка 30–60 минут или удобный двухчасовой интервал на сегодня и завтра.",
        ctaLabel: "Условия доставки",
        ctaHref: "delivery.html",
      },
      {
        image: "img/bread-collection/bauernbrot.webp",
        title: "Самовывоз с Парашютной",
        text: "г. Санкт-Петербург, ул. Парашютная, д. 23 к. 2. Работаем ежедневно с 08:00 до 21:00.",
        ctaLabel: "Подписка на хлеб",
        ctaHref: "subscription.html",
      },
    ],
  },
];

// ── Вечерняя скидка «Спасаем выпечку» ──

export async function getEveningDiscountConfig(): Promise<EveningDiscountConfig> {
  const row = await db.appSetting.findUnique({ where: { key: EVENING_DISCOUNT_SETTING_KEY } });
  return normalizeEveningDiscountConfig(row?.value);
}

export async function saveEveningDiscountConfig(raw: unknown): Promise<EveningDiscountConfig> {
  const schema = z.object({
    enabled: z.boolean(),
    discountPct: z.number().int().min(0).max(70),
    startHourMsk: z.number().int().min(0).max(23).default(20),
    endHourMsk: z.number().int().min(1).max(24).default(21),
  });
  const parsed = schema.parse(raw);
  if (parsed.endHourMsk <= parsed.startHourMsk) {
    throw badRequest("Час окончания должен быть позже часа начала");
  }
  const normalized = normalizeEveningDiscountConfig(parsed);
  await db.appSetting.upsert({
    where: { key: EVENING_DISCOUNT_SETTING_KEY },
    create: { key: EVENING_DISCOUNT_SETTING_KEY, value: normalized as never },
    update: { value: normalized as never },
  });
  return normalized;
}

/**
 * Определяет текущее время МСК.
 * QA-override (параметр qaTime / заголовок X-QA-Time) работает ТОЛЬКО при
 * SITE_QA_TIME_OVERRIDE_ENABLED=1 (в production всегда выключено).
 */
export function resolveEffectiveMskClock(qaTimeRaw?: string | null): MskClock {
  if (process.env.SITE_QA_TIME_OVERRIDE_ENABLED === "1" && qaTimeRaw) {
    const parsed = parseQaTimeOverride(qaTimeRaw);
    if (parsed) return parsed;
  }
  return getMskClock(new Date());
}

export { applyEveningDiscountKop, buildEveningDiscountPayload, DEFAULT_EVENING_DISCOUNT_CONFIG };

// ── Истории сайта ──

export async function getSiteStories() {
  const now = new Date();
  const rows = await db.siteStory.findMany({
    where: {
      isActive: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });

  if (rows.length === 0) {
    return { stories: DEFAULT_DEMO_STORIES };
  }

  return {
    stories: rows.map((r) => ({
      id: r.id,
      title: r.title,
      badge: r.badge,
      coverImage: r.coverImage,
      slides: Array.isArray(r.slides) ? (r.slides as unknown as StorySlide[]) : [],
      sortOrder: r.sortOrder,
      isDemo: r.isDemo,
    })),
  };
}

export async function listOpsSiteStories() {
  const rows = await db.siteStory.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    badge: r.badge,
    coverImage: r.coverImage,
    slides: Array.isArray(r.slides) ? (r.slides as unknown as StorySlide[]) : [],
    sortOrder: r.sortOrder,
    isActive: r.isActive,
    isDemo: r.isDemo,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createOpsSiteStory(raw: unknown) {
  const input = siteStoryInputSchema.parse(raw);
  const row = await db.siteStory.create({
    data: {
      title: input.title,
      badge: input.badge || null,
      coverImage: input.coverImage,
      slides: input.slides as never,
      sortOrder: input.sortOrder,
      isActive: input.isActive,
      isDemo: input.isDemo,
    },
  });
  return row;
}

export async function updateOpsSiteStory(id: string, raw: unknown) {
  const existing = await db.siteStory.findUnique({ where: { id } });
  if (!existing) throw notFound("История не найдена");
  const input = siteStoryInputSchema.partial().parse(raw);
  const row = await db.siteStory.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.badge !== undefined ? { badge: input.badge || null } : {}),
      ...(input.coverImage !== undefined ? { coverImage: input.coverImage } : {}),
      ...(input.slides !== undefined ? { slides: input.slides as never } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.isDemo !== undefined ? { isDemo: input.isDemo } : {}),
    },
  });
  return row;
}

export async function deleteOpsSiteStory(id: string) {
  const existing = await db.siteStory.findUnique({ where: { id } });
  if (!existing) throw notFound("История не найдена");
  await db.siteStory.delete({ where: { id } });
  return { ok: true };
}

// ── «Горячее сейчас» (данные из ProductionTask OS) ──

export async function getSiteHotNow() {
  const settingRow = await db.appSetting.findUnique({ where: { key: HOT_NOW_SETTING_KEY } });
  const rawMin = settingRow?.value && typeof settingRow.value === "object"
    ? Number((settingRow.value as Record<string, unknown>).windowMinutes)
    : NaN;
  const windowMinutes = Number.isFinite(rawMin) && rawMin >= 15 && rawMin <= 240
    ? Math.round(rawMin)
    : DEFAULT_HOT_NOW_WINDOW_MIN;

  const now = new Date();
  const since = new Date(now.getTime() - windowMinutes * 60_000);

  const tasks = await db.productionTask.findMany({
    where: {
      status: "DONE",
      completedAt: { gte: since },
      recipe: {
        product: {
          isActive: true,
          showOnSite: true,
          priceKop: { gt: 0 },
        },
      },
    },
    orderBy: { completedAt: "desc" },
    take: 40,
    select: {
      completedAt: true,
      batchCode: true,
      comment: true,
      recipe: {
        select: {
          product: {
            select: {
              id: true,
              siteSlug: true,
              name: true,
              priceKop: true,
              category: { select: { name: true } },
            },
          },
        },
      },
    },
  });

  const mapped = tasks
    .filter((t) => t.recipe.product !== null)
    .map((t) => ({
      completedAt: t.completedAt,
      batchCode: t.batchCode,
      comment: t.comment,
      product: {
        id: t.recipe.product!.id,
        siteSlug: t.recipe.product!.siteSlug,
        name: t.recipe.product!.name,
        priceKop: t.recipe.product!.priceKop,
        categoryName: t.recipe.product!.category?.name ?? null,
      },
    }));

  const items = buildHotNowItems(mapped, now, windowMinutes);
  return { windowMinutes, items };
}

// ── Подписка «Утренний хлеб» ──

type StoredSubItem = {
  productId: string;
  slug: string;
  name: string;
  qty: number;
  unitPriceKop: number;
};

function formatSiteSubscription(row: {
  id: string;
  number: number;
  status: string;
  items: unknown;
  weekdays: number[];
  slotStartHour: number;
  slotEndHour: number;
  address: string;
  comment: string | null;
  pricePerDeliveryKop: bigint;
  deliveryFeeKop: bigint;
  monthlyEstimateKop: bigint;
  paymentMode: string;
  nextDeliveryDate: Date | null;
  pausedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  customer?: { name: string; phone: string | null; email: string | null } | null;
}) {
  const items = Array.isArray(row.items) ? (row.items as StoredSubItem[]) : [];
  const goodsKop = items.reduce((acc, it) => acc + it.unitPriceKop * it.qty, 0);
  const slotLabel = `${String(row.slotStartHour).padStart(2, "0")}:00–${String(row.slotEndHour).padStart(2, "0")}:00`;
  return {
    id: row.id,
    number: row.number,
    code: `SUB-${row.number}`,
    status: row.status,
    items: items.map((it) => ({
      productId: it.productId,
      slug: it.slug,
      name: it.name,
      qty: it.qty,
      unitPrice: Math.round(it.unitPriceKop / 100),
      amount: Math.round((it.unitPriceKop * it.qty) / 100),
    })),
    weekdays: row.weekdays,
    weekdayLabels: row.weekdays.map((d) => WEEKDAY_LABELS[d] ?? String(d)),
    slotStartHour: row.slotStartHour,
    slotEndHour: row.slotEndHour,
    slotLabel,
    address: row.address,
    comment: row.comment,
    goodsPrice: Math.round(goodsKop / 100),
    deliveryFee: Math.round(Number(row.deliveryFeeKop) / 100),
    pricePerDelivery: Math.round(Number(row.pricePerDeliveryKop) / 100),
    deliveriesPerMonth: Math.max(1, row.weekdays.length) * 4,
    monthlyEstimate: Math.round(Number(row.monthlyEstimateKop) / 100),
    paymentMode: row.paymentMode,
    paymentLabel: "Мок-оплата Сбербанк (до подключения реальных ключей)",
    nextDeliveryDate: row.nextDeliveryDate ? row.nextDeliveryDate.toISOString() : null,
    pausedAt: row.pausedAt ? row.pausedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(row.customer
      ? {
          customer: {
            name: row.customer.name,
            phone: row.customer.phone,
            email: row.customer.email,
          },
        }
      : {}),
  };
}

export async function listSiteSubscriptions(accountId: string) {
  const rows = await db.siteSubscription.findMany({
    where: { accountId },
    orderBy: [{ createdAt: "desc" }],
  });
  return { subscriptions: rows.map(formatSiteSubscription) };
}

export async function createSiteSubscription(
  account: { id: string; customerId: string },
  raw: unknown,
) {
  const input = createSubscriptionSchema.parse(raw);
  const weekdays = normalizeWeekdays(input.weekdays);

  // Merge duplicates
  const merged = new Map<string, { slug?: string; productId?: string; qty: number }>();
  for (const it of input.items) {
    const key = it.slug || it.productId;
    if (!key) throw badRequest("Не указан товар");
    const prev = merged.get(key);
    if (prev) prev.qty = Math.min(10, prev.qty + it.qty);
    else merged.set(key, { slug: it.slug, productId: it.productId, qty: it.qty });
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
    select: {
      id: true,
      siteSlug: true,
      name: true,
      priceKop: true,
      category: { select: { name: true } },
    },
  });

  const byKey = new Map<string, (typeof dbProducts)[number]>();
  for (const p of dbProducts) {
    byKey.set(p.id, p);
    if (p.siteSlug) byKey.set(p.siteSlug, p);
  }

  const storedItems: StoredSubItem[] = [];
  const pricingInput: { unitPriceKop: bigint; qty: number }[] = [];

  for (const [k, reqItem] of merged.entries()) {
    const p = byKey.get(k);
    if (!p || !p.priceKop) throw badRequest(`Товар «${k}» недоступен`);
    if (!isBreadCategory(p.category?.name)) {
      throw badRequest(`Подписка «Утренний хлеб» действует только на категорию «Хлеб» (товар «${p.name}» не подходит)`);
    }
    storedItems.push({
      productId: p.id,
      slug: p.siteSlug ?? p.id,
      name: p.name,
      qty: reqItem.qty,
      unitPriceKop: Number(p.priceKop),
    });
    pricingInput.push({ unitPriceKop: p.priceKop, qty: reqItem.qty });
  }

  const pricing = computeSubscriptionPricing(pricingInput, weekdays.length);
  const slotEndHour = input.slotStartHour + 2;
  const nextDeliveryDate = computeNextDeliveryDate(weekdays, input.slotStartHour);

  const created = await db.siteSubscription.create({
    data: {
      accountId: account.id,
      customerId: account.customerId,
      status: "ACTIVE",
      items: storedItems as never,
      weekdays,
      slotStartHour: input.slotStartHour,
      slotEndHour,
      address: input.address,
      comment: input.comment?.trim() || null,
      pricePerDeliveryKop: pricing.pricePerDeliveryKop,
      deliveryFeeKop: pricing.deliveryFeeKop,
      monthlyEstimateKop: pricing.monthlyEstimateKop,
      paymentMode: "MOCK_SBERBANK",
      nextDeliveryDate,
    },
  });

  return { subscription: formatSiteSubscription(created) };
}

export async function updateSiteSubscription(
  accountId: string,
  id: string,
  raw: unknown,
) {
  const existing = await db.siteSubscription.findFirst({ where: { id, accountId } });
  if (!existing) throw notFound("Подписка не найдена");

  const input = updateSubscriptionSchema.parse(raw);
  if (existing.status === "CANCELLED" && input.status && input.status !== "CANCELLED") {
    throw badRequest("Отменённую подписку нельзя возобновить — оформите новую");
  }

  const weekdays = input.weekdays ? normalizeWeekdays(input.weekdays) : existing.weekdays;
  const slotStartHour = input.slotStartHour ?? existing.slotStartHour;
  const slotEndHour = slotStartHour + 2;
  const status = input.status ?? existing.status;

  const items = Array.isArray(existing.items) ? (existing.items as StoredSubItem[]) : [];
  const pricing = computeSubscriptionPricing(
    items.map((it) => ({ unitPriceKop: BigInt(it.unitPriceKop), qty: it.qty })),
    weekdays.length,
  );

  const nextDeliveryDate =
    status === "ACTIVE" ? computeNextDeliveryDate(weekdays, slotStartHour) : null;

  const updated = await db.siteSubscription.update({
    where: { id },
    data: {
      status,
      weekdays,
      slotStartHour,
      slotEndHour,
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.comment !== undefined ? { comment: input.comment?.trim() || null } : {}),
      pricePerDeliveryKop: pricing.pricePerDeliveryKop,
      deliveryFeeKop: pricing.deliveryFeeKop,
      monthlyEstimateKop: pricing.monthlyEstimateKop,
      nextDeliveryDate,
      ...(status === "PAUSED" ? { pausedAt: new Date() } : status === "ACTIVE" ? { pausedAt: null } : {}),
      ...(status === "CANCELLED" ? { cancelledAt: new Date() } : {}),
    },
  });

  return { subscription: formatSiteSubscription(updated) };
}

export async function listOpsSiteSubscriptions() {
  const rows = await db.siteSubscription.findMany({
    orderBy: [{ createdAt: "desc" }],
    include: {
      customer: { select: { name: true, phone: true, email: true } },
    },
  });
  return rows.map(formatSiteSubscription);
}

/**
 * Задокументированный job-stub генерации заказов по подпискам.
 * Реальные списания не выполняются — оплата является моком Сбербанка.
 */
export async function previewDueSubscriptionOrders(now: Date = new Date()) {
  const active = await db.siteSubscription.findMany({
    where: { status: "ACTIVE", nextDeliveryDate: { lte: now } },
    orderBy: { nextDeliveryDate: "asc" },
  });
  return planDueSubscriptionOrders(
    active.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      customerId: r.customerId,
      address: r.address,
      slotStartHour: r.slotStartHour,
      slotEndHour: r.slotEndHour,
      weekdays: r.weekdays,
      nextDeliveryDate: r.nextDeliveryDate,
      items: Array.isArray(r.items) ? (r.items as StoredSubItem[]) : [],
      pricePerDeliveryKop: r.pricePerDeliveryKop,
      deliveryFeeKop: r.deliveryFeeKop,
      paymentMode: r.paymentMode,
    })),
    now,
  );
}
