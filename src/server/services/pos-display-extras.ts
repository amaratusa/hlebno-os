import { assignedOutlet, assertOutlet } from "../auth/outlet-scope";
import type { Prisma } from "@/generated/prisma/client";
import { addDays, todayMsk } from "@/lib/dates";
import {
  DEFAULT_DISPLAY_SETTINGS, buildSlides, displaySettingsSchema, normalizeScore, qrLinkSchema, isPlaceholderUrl,
  type DisplayContent, type DisplaySettings, type ProductSlide,
} from "@/lib/pos/display-content";
import { db } from "../db";
import { assertAnyPerm, assertPerm, can, type AuthCtx } from "../auth/context";
import { audit } from "../audit";
import { badRequest, forbidden, notFound } from "../errors";
import { readStoredFile } from "./media-storage";

const keyRe = /^[\w-]{8,64}$/;
const mskStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

// ── Настройки ──

function parseSettings(row: { slideshowEnabled: boolean; slideSeconds: number; newDays: number; maxProducts: number; upsellEnabled: boolean; ratingEnabled: boolean; ratingScale: number; ratingSeconds: number; qrLinks: unknown } | null): DisplaySettings {
  if (!row) return DEFAULT_DISPLAY_SETTINGS;
  const links = Array.isArray(row.qrLinks) ? row.qrLinks.flatMap((l) => { const r = qrLinkSchema.safeParse(l); return r.success ? [r.data] : []; }) : [];
  return {
    slideshowEnabled: row.slideshowEnabled, slideSeconds: row.slideSeconds, newDays: row.newDays, maxProducts: row.maxProducts,
    upsellEnabled: row.upsellEnabled, ratingEnabled: row.ratingEnabled, ratingScale: row.ratingScale === 3 ? 3 : 5, ratingSeconds: row.ratingSeconds, qrLinks: links,
  };
}

async function outletOf(ctx: AuthCtx, outletId: string) {
  const o = await db.outlet.findUnique({ where: { id: outletId } });
  if (!o) throw notFound("Точка не найдена");
  await assertOutlet(ctx, o.id, o.legalEntityId);
  return o;
}

/** Настройки экрана покупателя точки для менеджера. Пока строки нет — значения по умолчанию с демо-заглушками ссылок. */
export async function getDisplaySettings(ctx: AuthCtx, outletId: string) {
  assertPerm(ctx, "settings.manage");
  const o = await outletOf(ctx, outletId);
  const row = await db.posDisplaySettings.findUnique({ where: { outletId } });
  return { outletId, outletName: o.name, saved: !!row, settings: parseSettings(row) };
}

export async function saveDisplaySettings(ctx: AuthCtx, outletId: string, input: unknown) {
  assertPerm(ctx, "settings.manage");
  const o = await outletOf(ctx, outletId);
  const s = displaySettingsSchema.parse(input);
  const ids = new Set<string>();
  for (const l of s.qrLinks) { if (ids.has(l.id)) throw badRequest("Повторяющийся идентификатор ссылки"); ids.add(l.id); }
  const data = { ...s, qrLinks: s.qrLinks as unknown as Prisma.InputJsonValue, updatedById: ctx.user.id };
  const row = await db.posDisplaySettings.upsert({
    where: { outletId },
    create: { legalEntityId: o.legalEntityId, outletId, ...data },
    update: data,
  });
  cache.delete(outletId);
  await audit(ctx, "posDisplay.settings", "outlet", outletId, { summary: `Экран покупателя: настройки точки «${o.name}»` });
  return { outletId, outletName: o.name, saved: true, settings: parseSettings(row) };
}

// ── Экран по ссылке или ключу терминала ──

/** Кто спрашивает: экран по секрету ссылки или по ключу терминала браузера кассы. Возвращает точку этого экрана. */
export async function resolveDisplay(opts: { token?: string | null; terminalKey?: string | null }) {
  let row = null;
  if (opts.token && keyRe.test(opts.token)) row = await db.posDisplay.findUnique({ where: { pairToken: opts.token }, include: { outlet: true } });
  else if (opts.terminalKey && keyRe.test(opts.terminalKey)) row = await db.posDisplay.findUnique({ where: { terminalKey: opts.terminalKey }, include: { outlet: true } });
  else throw badRequest("Укажите ссылку экрана");
  if (!row || row.pairExpiresAt <= new Date()) throw notFound("Ссылка на экран истекла или неверна. Откройте новый код в меню кассы.");
  return row;
}

// ── Контент: слайды ──

const cache = new Map<string, { at: number; value: DisplayContent }>();
const CACHE_MS = 60_000;

async function buildContent(outletId: string, outletName: string, legalEntityId: string, settings: DisplaySettings): Promise<DisplayContent> {
  const base = {
    outlet: outletName,
    settings: { slideshowEnabled: settings.slideshowEnabled, slideSeconds: settings.slideSeconds, upsellEnabled: settings.upsellEnabled, ratingEnabled: settings.ratingEnabled, ratingScale: settings.ratingScale, ratingSeconds: settings.ratingSeconds },
    generatedAt: new Date().toISOString(),
  };
  const corner = settings.qrLinks.find((l) => l.corner);
  const cornerOut = corner ? { label: corner.label, url: corner.url, placeholder: isPlaceholderUrl(corner.url) } : null;
  if (!settings.slideshowEnabled) return { ...base, slides: [], corner: null };

  const where = { isActive: true, priceKop: { not: null }, OR: [{ outletIds: { isEmpty: true } }, { outletIds: { has: outletId } }] } satisfies Prisma.ProductWhereInput;
  const products = await db.product.findMany({ where, include: { category: true } });
  const byId = new Map(products.map((p) => [p.id, p]));

  // Хиты — по реальным продажам точки за 30 дней (чаще всего попадали в чеки), без возвратов.
  const since = new Date(Date.now() - 30 * 86_400_000);
  const grouped = await db.saleLine.groupBy({
    by: ["productId"],
    where: { productId: { not: null }, sale: { outletId, isReturn: false, soldAt: { gte: since } } },
    _count: { _all: true },
    orderBy: { _count: { productId: "desc" } },
    take: 40,
  });
  const hitIds = grouped.map((g) => g.productId!).filter((id) => byId.has(id));
  const max = settings.maxProducts;
  const hitCount = Math.min(hitIds.length, Math.max(0, Math.ceil(max * 0.6)));
  const hits = hitIds.slice(0, hitCount);
  const newSince = new Date(Date.now() - settings.newDays * 86_400_000);
  const news = products.filter((p) => p.createdAt >= newSince && !hits.includes(p.id)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((p) => p.id).slice(0, Math.max(0, max - hits.length));
  // Если новинок мало — добираем хитами.
  const more = hitIds.slice(hitCount).filter((id) => !news.includes(id)).slice(0, Math.max(0, max - hits.length - news.length));

  const imgs = await db.attachment.findMany({ where: { entityType: { in: ["product-cover", "product"] }, entityId: { in: [...hits, ...news, ...more] }, mimeType: { startsWith: "image/" } }, orderBy: { createdAt: "asc" }, select: { id: true, entityId: true, entityType: true } });
  const photo = new Map<string, string>();
  const fromCover = new Set<string>();
  for (const a of imgs) {
    if (a.entityType === "product-cover") {
      if (!fromCover.has(a.entityId)) { photo.set(a.entityId, a.id); fromCover.add(a.entityId); }
    } else if (!photo.has(a.entityId)) {
      photo.set(a.entityId, a.id);
    }
  }

  const slide = (id: string, tag: "hit" | "new"): ProductSlide => {
    const p = byId.get(id)!;
    return { slide: "product", id, tag, name: p.name, group: p.category?.name ?? null, priceKop: Number(p.priceKop), unit: p.unit, color: p.posColor, photoId: photo.get(id) ?? null };
  };
  // Новинки и хиты вперемешку: хит, новинка, хит…
  const ordered: ProductSlide[] = [];
  const h = [...hits, ...more], n = [...news];
  while (h.length || n.length) {
    const a = h.shift(); if (a) ordered.push(slide(a, "hit"));
    const b = n.shift(); if (b) ordered.push(slide(b, "new"));
  }
  void legalEntityId;
  return { ...base, slides: buildSlides(ordered, settings.qrLinks), corner: cornerOut };
}

export async function displayContent(row: { outletId: string; legalEntityId: string; outlet: { name: string } }): Promise<DisplayContent> {
  const hit = cache.get(row.outletId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const settings = parseSettings(await db.posDisplaySettings.findUnique({ where: { outletId: row.outletId } }));
  const value = await buildContent(row.outletId, row.outlet.name, row.legalEntityId, settings);
  cache.set(row.outletId, { at: Date.now(), value });
  return value;
}

/** Фото товара для слайда: только изображение товара, который может продаваться на точке этого экрана. */
export async function displayPhoto(row: { outletId: string }, attachmentId: string) {
  const a = await db.attachment.findUnique({ where: { id: attachmentId } });
  if (!a || (a.entityType !== "product" && a.entityType !== "product-cover") || !a.mimeType.startsWith("image/")) throw notFound("Фото не найдено");
  const p = await db.product.findUnique({ where: { id: a.entityId }, select: { isActive: true, outletIds: true } });
  if (!p || !p.isActive || (p.outletIds.length && !p.outletIds.includes(row.outletId))) throw notFound("Фото не найдено");
  const data = await readStoredFile(a.storageKey);
  if (!data) throw notFound("Фото отсутствует в хранилище");
  return { mimeType: a.mimeType, data };
}

// ── Оценка покупки ──

const RATE_WINDOW_MS = 10 * 60_000;

/** Покупатель оценил покупку на экране. Один чек — одна оценка; только свежий чек своей точки. */
export async function rateReceipt(row: { outletId: string; legalEntityId: string }, receiptId: string, score: number) {
  const settings = parseSettings(await db.posDisplaySettings.findUnique({ where: { outletId: row.outletId } }));
  if (!settings.ratingEnabled) throw forbidden("Оценка отключена в настройках экрана");
  if (!Number.isInteger(score) || score < 1 || score > settings.ratingScale) throw badRequest("Некорректная оценка");
  const r = await db.posReceipt.findUnique({ where: { id: receiptId }, select: { id: true, outletId: true, legalEntityId: true, type: true, payKind: true, status: true, soldAt: true, cashierId: true, shiftId: true, saleId: true, rating: { select: { id: true } } } });
  if (!r || r.outletId !== row.outletId) throw notFound("Чек не найден");
  if (r.type !== "SALE" || (r.payKind !== "SALE" && r.payKind !== "SETTLEMENT") || r.status === "CANCELLED" || r.status === "FAILED") throw badRequest("Этот чек оценить нельзя");
  if (Date.now() - r.soldAt.getTime() > RATE_WINDOW_MS) throw badRequest("Время для оценки вышло");
  if (r.rating) return { ok: true, already: true };
  try {
    await db.posRating.create({ data: { legalEntityId: r.legalEntityId, outletId: r.outletId, receiptId: r.id, saleId: r.saleId, cashierId: r.cashierId, shiftId: r.shiftId, score, scale: settings.ratingScale } });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return { ok: true, already: true };
    throw e;
  }
  return { ok: true, already: false };
}

// ── Отчёт по оценкам ──

export interface RatingStat { count: number; avg: number | null; distribution: Record<number, number> }

function stat(rows: { score: number; scale: number }[]): RatingStat {
  const dist: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  for (const r of rows) {
    const n = normalizeScore(r.score, r.scale);
    sum += n;
    dist[Math.min(5, Math.max(1, Math.round(n)))]++;
  }
  return { count: rows.length, avg: rows.length ? Math.round((sum / rows.length) * 100) / 100 : null, distribution: dist };
}

/**
 * Оценки покупателей. Руководитель (мотивация или итоги точки) — по всей точке: общий итог, по кассирам, по дням.
 * Продавец — только свои оценки. Шкалы 3 и 5 приводятся к пятибалльной.
 */
export async function ratingsReport(ctx: AuthCtx, opts: { outletId?: string | null; from?: string | null; to?: string | null; mine?: boolean }) {
  assertAnyPerm(ctx, "earnings.manage", "pos.outletStats", "earnings.own");
  const wide = !opts.mine && (can(ctx, "earnings.manage") || can(ctx, "pos.outletStats"));
  const today = todayMsk();
  const to = opts.to && /^\d{4}-\d{2}-\d{2}$/.test(opts.to) ? opts.to : today;
  const from = opts.from && /^\d{4}-\d{2}-\d{2}$/.test(opts.from) ? opts.from : addDays(to, -29);
  if (opts.outletId) await outletOf(ctx, opts.outletId);
  const point = await assignedOutlet(ctx);
  const outletId = point?.id ?? ctx.terminal?.outletId ?? opts.outletId ?? undefined;
  const rows = await db.posRating.findMany({
    where: {
      legalEntityId: { in: ctx.legalEntityIds },
      outletId,
      ...(wide ? {} : { cashierId: ctx.user.id }),
      createdAt: { gte: mskStart(from), lt: mskStart(addDays(to, 1)) },
    },
    select: { score: true, scale: true, createdAt: true, cashierId: true, cashier: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
    take: 20000,
  });
  const dayKey = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  const byDay = new Map<string, { score: number; scale: number }[]>();
  const byCashier = new Map<string, { name: string; rows: { score: number; scale: number }[] }>();
  for (const r of rows) {
    const k = dayKey(r.createdAt);
    (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(r);
    const c = byCashier.get(r.cashierId) ?? byCashier.set(r.cashierId, { name: r.cashier.name, rows: [] }).get(r.cashierId)!;
    c.rows.push(r);
  }
  return {
    scope: wide ? "outlet" as const : "personal" as const,
    from, to,
    total: stat(rows),
    byDay: [...byDay.entries()].map(([date, rs]) => ({ date, ...stat(rs) })),
    // Руководитель видит кассиров по именам; продавец — только себя.
    byCashier: [...byCashier.entries()].map(([userId, c]) => ({ userId, name: c.name, ...stat(c.rows) })).sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0) || b.count - a.count),
  };
}

