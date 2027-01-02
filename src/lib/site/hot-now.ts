/**
 * Логика блока «Горячее сейчас» (пункт 8).
 * Берёт завершённые производственные партии (ProductionTask status=DONE) за последние windowMinutes.
 */

export const DEFAULT_HOT_NOW_WINDOW_MIN = 90;

export interface HotNowRawTask {
  completedAt: Date | null;
  batchCode: string | null;
  comment: string | null;
  product: {
    id: string;
    siteSlug: string | null;
    name: string;
    priceKop: bigint | null;
    categoryName: string | null;
  };
}

export interface HotNowItem {
  productId: string;
  slug: string;
  name: string;
  category: string;
  price: number;
  completedAt: string;
  minutesAgo: number;
  label: string;
  batchCode: string | null;
  isTest: boolean;
}

export function formatHotNowLabel(minutesAgo: number): string {
  const m = Math.max(1, Math.round(minutesAgo));
  return `из печи ${m} мин назад`;
}

export function buildHotNowItems(
  tasks: HotNowRawTask[],
  now: Date = new Date(),
  windowMinutes: number = DEFAULT_HOT_NOW_WINDOW_MIN,
): HotNowItem[] {
  const nowMs = now.getTime();
  const minMs = nowMs - windowMinutes * 60_000;
  const maxMs = nowMs + 5 * 60_000;

  // Берём самую свежую партию для каждого товара
  const byProduct = new Map<string, HotNowRawTask & { completedMs: number }>();
  for (const t of tasks) {
    if (!t.completedAt) continue;
    const ms = t.completedAt.getTime();
    if (ms < minMs || ms > maxMs) continue;
    if (!t.product.priceKop || t.product.priceKop <= BigInt(0)) continue;
    const prev = byProduct.get(t.product.id);
    if (!prev || ms > prev.completedMs) {
      byProduct.set(t.product.id, { ...t, completedMs: ms });
    }
  }

  return [...byProduct.values()]
    .sort((a, b) => b.completedMs - a.completedMs)
    .map((t) => {
      const minutesAgo = Math.max(1, Math.round((nowMs - t.completedMs) / 60_000));
      const isTest = Boolean(
        (t.batchCode && /QA|DEMO|TEST/i.test(t.batchCode)) ||
        (t.comment && /тест|демо|qa/i.test(t.comment)),
      );
      return {
        productId: t.product.id,
        slug: t.product.siteSlug ?? t.product.id,
        name: t.product.name,
        category: t.product.categoryName ?? "Витрина",
        price: Math.round(Number(t.product.priceKop ?? 0) / 100),
        completedAt: t.completedAt!.toISOString(),
        minutesAgo,
        label: formatHotNowLabel(minutesAgo),
        batchCode: t.batchCode,
        isTest,
      };
    });
}
