"use client";

import { useState } from "react";
import Link from "next/link";
import { ChartNoAxesCombined, MessageSquareHeart } from "lucide-react";
import { EmptyState, Metric, PageHeader, Pill, Section } from "@/components/kit/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarsChart } from "@/components/charts/charts";
import { formatBp, formatRub } from "@/lib/money";
import { formatDate, formatDateTime, formatMonth } from "@/lib/dates";

const SCORE_META: Record<number, { emoji: string; label: string; tone: "olive" | "warning" | "danger" }> = {
  5: { emoji: "😍", label: "Отлично", tone: "olive" },
  4: { emoji: "🙂", label: "Хорошо", tone: "olive" },
  3: { emoji: "😐", label: "Нормально", tone: "warning" },
  2: { emoji: "😕", label: "Так себе", tone: "danger" },
  1: { emoji: "😣", label: "Плохо", tone: "danger" },
};

interface ReviewsData {
  total: number;
  avgScore: number | null;
  positiveCount: number;
  positivePct: number | null;
  negativeCount: number;
  distribution: { score: number; count: number }[];
  topPositiveTags: { tag: string; count: number }[];
  topNegativeTags: { tag: string; count: number }[];
  items: {
    id: string;
    orderId: string;
    orderNumber: number;
    isDelivery: boolean;
    customerName: string;
    score: number;
    tags: string[];
    comment: string | null;
    createdAt: string;
  }[];
}

interface Data {
  period: { from: string; to: string };
  sales?: {
    months: { month: string; kop: number }[];
    forecastNextKop: number | null;
    hasData: boolean;
    categories: { name: string; kop: number }[];
    byOutlet: { id: string; name: string; status: string; netKop: number; checks: number; avgCheckKop: number | null; returnsKop: number }[];
  };
  purchases?: { name: string; kop: number; orders: number }[];
  production?: { name: string; planned: number; actual: number; defect: number; defectBp: number | null; planBp: number | null }[];
  reviews?: ReviewsData;
}

export function AnalyticsView({
  data,
  embedded = false,
  initialSubTab = "overview",
}: {
  data: Data;
  embedded?: boolean;
  initialSubTab?: "overview" | "reviews";
}) {
  const [tab, setTab] = useState<"overview" | "reviews">(initialSubTab);

  const s = data.sales;
  const rev = data.reviews;
  const empty = !s?.hasData && !data.purchases?.length && !data.production?.length;
  const ytd = s?.months.reduce((a, m) => a + m.kop, 0) ?? 0;

  return (
    <>
      {embedded ? (
        <p className="text-xs text-muted-foreground">
          Факт за {formatDate(data.period.from)} — {formatDate(data.period.to)} по данным системы. Прогноз отмечен отдельно и рассчитан как скользящее среднее трёх последних полных месяцев.
        </p>
      ) : (
        <PageHeader
          title="Аналитика сети"
          description={`Факт за ${formatDate(data.period.from)} — ${formatDate(data.period.to)} по данным системы. Прогноз отмечен отдельно и рассчитан как скользящее среднее трёх последних полных месяцев.`}
        />
      )}
      <Tabs value={tab} onValueChange={(v) => setTab(v as "overview" | "reviews")} className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">Обзор</TabsTrigger>
          <TabsTrigger value="reviews">
            Отзывы
            {rev && rev.total > 0 && <span className="num ml-1.5 text-muted-foreground">{rev.total}</span>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {empty ? (
            <Section padded>
              <EmptyState
                icon={<ChartNoAxesCombined />}
                title="Данных для аналитики пока нет"
                description="Аналитика строится по продажам, закупкам и производству. Загрузите отчёты кассы или начните вести производство и закупки."
              />
            </Section>
          ) : (
            <div className="space-y-4">
              {s && (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <Metric label="Выручка за 12 мес." value={formatRub(ytd)} tone="olive" hint="факт" />
                    <Metric label="Текущий месяц" value={formatRub(s.months.at(-1)?.kop ?? 0)} hint="факт, неполный месяц" />
                    <Metric
                      label="Прогноз на следующий месяц"
                      value={s.forecastNextKop === null ? "—" : formatRub(s.forecastNextKop)}
                      empty={s.forecastNextKop === null}
                      hint={s.forecastNextKop === null ? "нужно ≥ 3 полных месяцев продаж" : "прогноз, не факт"}
                    />
                    <Metric label="Точек с продажами" value={String(s.byOutlet.filter((o) => o.checks > 0).length)} />
                  </div>
                  <Section padded title="Выручка по месяцам">
                    <BarsChart
                      data={s.months.map((m) => ({ label: formatMonth(m.month).replace(/ \d{4}$/, ""), v: m.kop }))}
                      bars={[{ key: "v", name: "Выручка", color: "var(--chart-1)" }]}
                      height={240}
                    />
                  </Section>
                  <Section title="Сравнение точек">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-xs text-muted-foreground">
                          <tr className="border-b">
                            <th className="px-3 py-2 text-left font-medium">Точка</th>
                            <th className="px-3 py-2 text-right font-medium">Выручка</th>
                            <th className="px-3 py-2 text-right font-medium">Чеков</th>
                            <th className="px-3 py-2 text-right font-medium">Средний чек</th>
                            <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Возвраты</th>
                          </tr>
                        </thead>
                        <tbody>
                          {s.byOutlet.map((o) => (
                            <tr key={o.id} className="border-b last:border-0">
                              <td className="px-3 py-2">{o.name}</td>
                              <td className="num px-3 py-2 text-right">{formatRub(o.netKop)}</td>
                              <td className="num px-3 py-2 text-right">{o.checks}</td>
                              <td className="num px-3 py-2 text-right">{o.avgCheckKop === null ? "—" : formatRub(o.avgCheckKop)}</td>
                              <td className="num hidden px-3 py-2 text-right sm:table-cell">{formatRub(o.returnsKop)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Section>
                </>
              )}
              <div className="grid gap-4 lg:grid-cols-2">
                {data.production && (
                  <Section padded title="Производство: выполнение плана и брак">
                    {data.production.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Выпусков ещё не было.</p>
                    ) : (
                      <ul className="divide-y text-sm">
                        {data.production.map((p) => (
                          <li key={p.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <span>{p.name}</span>
                            <span className="flex items-center gap-1.5">
                              <span className="num text-muted-foreground">
                                {p.actual} шт · план {formatBp(p.planBp)}
                              </span>
                              <Pill tone={p.defectBp !== null && p.defectBp > 300 ? "danger" : "neutral"}>брак {formatBp(p.defectBp)}</Pill>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                )}
                {data.purchases && (
                  <Section padded title="Закупки по поставщикам" description="Принятые заявки за 12 месяцев.">
                    {data.purchases.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Принятых закупок нет.</p>
                    ) : (
                      <ul className="divide-y text-sm">
                        {data.purchases.map((p) => (
                          <li key={p.name} className="flex justify-between gap-2 py-2">
                            <span>
                              {p.name} <span className="text-xs text-muted-foreground">· заявок {p.orders}</span>
                            </span>
                            <span className="num">{formatRub(p.kop)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                )}
                {s && s.categories.length > 0 && (
                  <Section padded title="Категории (12 мес.)">
                    <ul className="divide-y text-sm">
                      {s.categories.map((c) => (
                        <li key={c.name} className="flex justify-between gap-2 py-2">
                          <span>{c.name}</span>
                          <span className="num">{formatRub(c.kop)}</span>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="reviews" className="space-y-4">
          {!rev || rev.total === 0 ? (
            <Section padded>
              <EmptyState
                icon={<MessageSquareHeart />}
                title="Отзывов с сайта пока нет"
                description="Когда гости оценят доставленные заказы на сайте, здесь появятся средняя оценка, распределение по смайликам, частые теги и лента комментариев."
              />
            </Section>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Metric
                  label="Средняя оценка"
                  value={rev.avgScore !== null ? `${rev.avgScore.toFixed(1)} / 5` : "—"}
                  tone={rev.avgScore !== null && rev.avgScore >= 4 ? "olive" : "warning"}
                  hint="по всем отзывам сайта"
                />
                <Metric label="Всего отзывов" value={String(rev.total)} />
                <Metric
                  label="Оценки 4–5"
                  value={rev.positivePct !== null ? `${rev.positivePct}%` : "—"}
                  tone="olive"
                  hint={`${rev.positiveCount} шт`}
                />
                <Metric
                  label="Оценки 1–3"
                  value={String(rev.negativeCount)}
                  tone={rev.negativeCount > 0 ? "danger" : "default"}
                  hint="требуют внимания"
                />
              </div>

              <Section padded title="Распределение оценок">
                <div className="space-y-2.5">
                  {rev.distribution.map((row) => {
                    const meta = SCORE_META[row.score] ?? { emoji: "⭐", label: String(row.score), tone: "olive" as const };
                    const pct = rev.total > 0 ? Math.round((row.count / rev.total) * 100) : 0;
                    return (
                      <div key={row.score} className="flex items-center gap-3 text-sm">
                        <div className="flex w-28 shrink-0 items-center gap-2">
                          <span className="text-lg leading-none">{meta.emoji}</span>
                          <span className="font-medium num">{row.score}</span>
                          <span className="hidden text-xs text-muted-foreground sm:inline">{meta.label}</span>
                        </div>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className={row.score >= 4 ? "h-full rounded-full bg-emerald-600" : row.score === 3 ? "h-full rounded-full bg-amber-500" : "h-full rounded-full bg-rose-500"}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="num w-20 shrink-0 text-right text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">{row.count}</span> · {pct}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Section>

              <div className="grid gap-4 lg:grid-cols-2">
                <Section padded title="Что хвалят" description="Теги из оценок 4–5">
                  {rev.topPositiveTags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Тегов пока нет.</p>
                  ) : (
                    <ul className="divide-y text-sm">
                      {rev.topPositiveTags.map((t) => (
                        <li key={t.tag} className="flex items-center justify-between gap-2 py-2">
                          <span>{t.tag}</span>
                          <Pill tone="olive">{t.count}</Pill>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section padded title="Что улучшить" description="Теги из оценок 1–3">
                  {rev.topNegativeTags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Замечаний пока нет.</p>
                  ) : (
                    <ul className="divide-y text-sm">
                      {rev.topNegativeTags.map((t) => (
                        <li key={t.tag} className="flex items-center justify-between gap-2 py-2">
                          <span>{t.tag}</span>
                          <Pill tone="danger">{t.count}</Pill>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>

              <Section padded title="Последние отзывы">
                <ul className="divide-y">
                  {rev.items.map((item) => {
                    const meta = SCORE_META[item.score] ?? { emoji: "⭐", label: String(item.score), tone: "olive" as const };
                    return (
                      <li key={item.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <Pill tone={meta.tone}>
                              {meta.emoji} {item.score}/5 · {meta.label}
                            </Pill>
                            <Link href={`/orders/${item.orderId}`} className="font-medium text-olive hover:underline">
                              Заказ LD-{item.orderNumber}
                            </Link>
                            <span className="text-muted-foreground">· {item.customerName}</span>
                          </div>
                          <span className="num text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</span>
                        </div>
                        {item.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {item.tags.map((tag) => (
                              <Pill key={tag} tone="neutral">
                                {tag}
                              </Pill>
                            ))}
                          </div>
                        )}
                        {item.comment && <p className="text-sm text-foreground">{item.comment}</p>}
                      </li>
                    );
                  })}
                </ul>
              </Section>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
