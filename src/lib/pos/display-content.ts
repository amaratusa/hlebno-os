import { z } from "zod";
import { crossSell, upsell, type CoStats, type ProductLite } from "./insights";

/** Тип QR-ссылки на экране покупателя. */
export const QR_KINDS = ["preorder", "social", "other"] as const;
export type QrKind = (typeof QR_KINDS)[number];
export const QR_KIND_LABEL: Record<QrKind, string> = { preorder: "Предзаказ", social: "Соцсеть", other: "Другое" };

const httpUrl = z.string().trim().min(1).max(500).refine((v) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}, "Ссылка должна начинаться с https://");

export const qrLinkSchema = z.object({
  id: z.string().trim().min(1).max(40),
  kind: z.enum(QR_KINDS),
  label: z.string().trim().min(1).max(60),
  caption: z.string().trim().max(120).default(""),
  url: httpUrl,
  /** Маленький QR в углу товарных слайдов. */
  corner: z.boolean().default(false),
});
export type QrLink = z.infer<typeof qrLinkSchema>;

export const displaySettingsSchema = z.object({
  slideshowEnabled: z.boolean(),
  slideSeconds: z.number().int().min(4).max(30),
  newDays: z.number().int().min(1).max(90),
  maxProducts: z.number().int().min(0).max(20),
  upsellEnabled: z.boolean(),
  ratingEnabled: z.boolean(),
  ratingScale: z.union([z.literal(3), z.literal(5)]),
  ratingSeconds: z.number().int().min(8).max(60),
  qrLinks: z.array(qrLinkSchema).max(6),
});
export type DisplaySettings = z.infer<typeof displaySettingsSchema>;

/**
 * Заглушки для демо: ни одна ссылка не настоящая (example.com зарезервирован для примеров).
 * Менеджер заменяет их своими в «Настройки → Экран покупателя».
 */
export const DEMO_QR_LINKS: QrLink[] = [
  { id: "demo-preorder", kind: "preorder", label: "Предзаказ тортов", caption: "Оформите торт заранее: заберёте в день события", url: "https://example.com/hlebno/preorder", corner: true },
  { id: "demo-social", kind: "social", label: "Мы в соцсетях", caption: "Новинки и акции раньше всех", url: "https://example.com/hlebno/social", corner: false },
];

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  slideshowEnabled: true,
  slideSeconds: 8,
  newDays: 14,
  maxProducts: 8,
  upsellEnabled: true,
  ratingEnabled: true,
  ratingScale: 5,
  ratingSeconds: 15,
  qrLinks: DEMO_QR_LINKS,
};

/** Ссылка-заглушка (example.com): на слайде помечается как демо. */
export function isPlaceholderUrl(url: string) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === "example.com" || h.endsWith(".example.com");
  } catch {
    return false;
  }
}

// ── Слайды ──

export interface ProductSlide {
  slide: "product";
  id: string;
  tag: "hit" | "new";
  name: string;
  group: string | null;
  priceKop: number;
  unit: string;
  color: string | null;
  /** Есть ли фото (адрес собирает экран). */
  photoId: string | null;
}
export interface QrSlide { slide: "qr"; id: string; qrKind: QrKind; label: string; caption: string; url: string; placeholder: boolean }
export type Slide = ProductSlide | QrSlide;

export interface DisplayContent {
  outlet: string;
  settings: Pick<DisplaySettings, "slideshowEnabled" | "slideSeconds" | "upsellEnabled" | "ratingEnabled" | "ratingScale" | "ratingSeconds">;
  slides: Slide[];
  corner: { label: string; url: string; placeholder: boolean } | null;
  generatedAt: string;
}

/** Чередуем товарные и QR-слайды: после каждых двух-трёх товаров — QR. */
export function buildSlides(products: ProductSlide[], links: QrLink[]): Slide[] {
  const qr: QrSlide[] = links.map((l) => ({ slide: "qr", id: l.id, qrKind: l.kind, label: l.label, caption: l.caption, url: l.url, placeholder: isPlaceholderUrl(l.url) }));
  if (!qr.length) return products;
  if (!products.length) return qr;
  const out: Slide[] = [];
  const step = Math.max(2, Math.ceil(products.length / qr.length));
  let qi = 0;
  products.forEach((p, i) => {
    out.push(p);
    if ((i + 1) % step === 0 && qi < qr.length) out.push(qr[qi++]);
  });
  while (qi < qr.length) out.push(qr[qi++]);
  return out;
}

// ── Подсказка к чеку ──

export interface DisplayHint { eyebrow: string; name: string; priceKop: number }
export const displayHintSchema = z.object({ eyebrow: z.string().max(120), name: z.string().max(160), priceKop: z.number().int().min(0).max(1_000_000_00) });

/** Одна подсказка для экрана покупателя: тот же подбор, что в помощнике продавца («К чеку» и «Больше»). */
export function displaySuggestion(cartIds: string[], stats: CoStats | undefined, products: ProductLite[]): DisplayHint | null {
  if (!cartIds.length || !stats) return null;
  const byId = new Map(products.map((p) => [p.id, p]));
  const big = upsell(cartIds, products)[0];
  if (big?.productId && byId.get(big.productId)) {
    const to = byId.get(big.productId)!;
    return { eyebrow: "Можно взять побольше", name: to.name, priceKop: to.priceKop };
  }
  // Весовой товар не предлагаем: цена за кг на экране выглядела бы ценой порции.
  const cross = crossSell(cartIds, stats, products, 6).find((h) => h.productId && byId.get(h.productId) && !byId.get(h.productId)!.isWeighted);
  if (cross?.productId && byId.get(cross.productId)) {
    const to = byId.get(cross.productId)!;
    const from = cross.fromId ? byId.get(cross.fromId) : null;
    return { eyebrow: from ? `К «${from.name}» подойдёт` : "Хорошо дополнит заказ", name: to.name, priceKop: to.priceKop };
  }
  return null;
}

// ── Оценка ──

export const RATING_FACES: Record<3 | 5, { score: number; face: string; label: string }[]> = {
  3: [
    { score: 1, face: "🙁", label: "Не понравилось" },
    { score: 2, face: "😐", label: "Нормально" },
    { score: 3, face: "😀", label: "Отлично" },
  ],
  5: [
    { score: 1, face: "😡", label: "Ужасно" },
    { score: 2, face: "🙁", label: "Плохо" },
    { score: 3, face: "😐", label: "Нормально" },
    { score: 4, face: "🙂", label: "Хорошо" },
    { score: 5, face: "😍", label: "Отлично" },
  ],
};

/** Средняя оценка в долях пятибалльной шкалы (трёхбалльная приводится к пяти). */
export function normalizeScore(score: number, scale: number) {
  return scale === 5 ? score : 1 + ((score - 1) * 4) / (scale - 1);
}
