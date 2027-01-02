"use client";

import { useCallback, useEffect, useState, type ComponentProps, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowRight, ChefHat, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { PageHeader, Section, Metric, Pill, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarsChart } from "@/components/charts/charts";
import { BakeRiskBadges, ContextFactorBanner, factorLabel } from "@/components/ops/bake-risk-badges";
import { formatRub } from "@/lib/money";
import { formatQtyHuman } from "@/lib/labels";
import { SignalsPanel, WhatIfPanel } from "../ai/ai-panels";
import { AiView } from "../ai/ai-view";
import { AnalyticsView } from "../analytics/analytics-view";
import type { getIntelligenceOverview } from "@/server/ops/intelligence";

type Overview = Awaited<ReturnType<typeof getIntelligenceOverview>>;
type BakePlan = NonNullable<Overview["bakePlan"]>;

export interface IntelligencePerms {
  production: boolean;
  sales: boolean;
  purchasing: boolean;
  analytics: boolean;
  ai: boolean;
}

const dm = (d: string) => d.split("-").reverse().slice(0, 2).join(".");
const q = (n: number) => {
  const v = Math.round(n * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
};

const TABS = [
  { id: "overview", label: "Сводка" },
  { id: "bake", label: "План выпечки" },
  { id: "weather", label: "Погода и выручка" },
  { id: "purchases", label: "Закупки" },
  { id: "signals", label: "Сигналы и «что если»" },
  { id: "analytics", label: "Аналитика" },
  { id: "assistant", label: "AI-чат" },
] as const;

type TabId = (typeof TABS)[number]["id"];
const VALID_TABS = new Set<string>(TABS.map((t) => t.id));

type AnalyticsDataProp = ComponentProps<typeof AnalyticsView>["data"];
interface AiDataProp {
  status: ComponentProps<typeof AiView>["status"];
  history: ComponentProps<typeof AiView>["history"];
  summary: ComponentProps<typeof AiView>["summary"];
  canManage: boolean;
}

function canAccessTab(id: TabId, perms: IntelligencePerms, hasSignals: boolean): boolean {
  switch (id) {
    case "overview":
    case "weather":
      return true;
    case "bake":
      return perms.production;
    case "purchases":
      return perms.purchasing;
    case "signals":
      return perms.ai || hasSignals;
    case "analytics":
      return perms.analytics;
    case "assistant":
      return perms.ai;
  }
}

function resolveInitialTab(rawTab: string | undefined, perms: IntelligencePerms, hasSignals: boolean): TabId {
  if (rawTab && VALID_TABS.has(rawTab) && canAccessTab(rawTab as TabId, perms, hasSignals)) {
    return rawTab as TabId;
  }
  if (perms.production || perms.sales || perms.purchasing) return "overview";
  if (perms.analytics) return "analytics";
  if (perms.ai) return "assistant";
  return "overview";
}

function NoAccess({ what }: { what: string }) {
  return <Section padded><EmptyState title="Нет доступа" description={`Для раздела «${what}» у вашей роли недостаточно прав.`} /></Section>;
}

export function IntelligenceView({
  initial,
  analyticsData,
  aiData,
  initialTab,
  analyticsSection = "overview",
  perms,
}: {
  initial: Overview;
  analyticsData: AnalyticsDataProp | null;
  aiData: AiDataProp | null;
  initialTab?: string;
  analyticsSection?: "overview" | "reviews";
  perms: IntelligencePerms;
}) {
  const [data, setData] = useState<Overview>(initial);
  const hasSignals = Boolean(initial.signals);
  const [tab, setTab] = useState<TabId>(() => resolveInitialTab(initialTab, perms, hasSignals));

  const selectTab = useCallback((next: string) => {
    if (!VALID_TABS.has(next)) return;
    const nextTab = next as TabId;
    setTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      if (nextTab !== "analytics") url.searchParams.delete("section");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const sp = new URLSearchParams(window.location.search);
      setTab(resolveInitialTab(sp.get("tab") ?? undefined, perms, hasSignals));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [perms, hasSignals]);
  const [date, setDate] = useState(initial.targetDate);
  const [bufferPct, setBufferPct] = useState(String(initial.bakePlan?.bufferPct ?? 10));
  const [planned, setPlanned] = useState<Record<string, number>>(() =>
    Object.fromEntries((initial.bakePlan?.rows ?? []).map((r) => [r.productId, r.plannedQty])),
  );
  const [warehouseId, setWarehouseId] = useState(initial.bakePlan?.warehouses[0]?.id ?? "");
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdCount, setCreatedCount] = useState<number | null>(null);

  const plan = data.bakePlan;

  async function recalc() {
    setLoading(true);
    setCreatedCount(null);
    try {
      const sp = new URLSearchParams({ date, bufferPct });
      const res = await fetch(`/api/ops/intelligence?${sp.toString()}`);
      if (!res.ok) throw new Error("Не удалось пересчитать");
      const next: Overview = await res.json();
      setData(next);
      setPlanned(Object.fromEntries((next.bakePlan?.rows ?? []).map((r) => [r.productId, r.plannedQty])));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка расчёта");
    } finally {
      setLoading(false);
    }
  }

  async function createTasks() {
    if (!plan) return;
    const items = plan.rows
      .filter((r) => (r.recipeId || plan.defaultRecipeId) && (planned[r.productId] ?? 0) > 0)
      .map((r) => ({ recipeId: r.recipeId ?? plan.defaultRecipeId!, plannedQty: planned[r.productId] ?? 0, productName: r.productName }));
    if (!items.length) {
      toast.error("Укажите количество больше 0 хотя бы для одной позиции с техкартой");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/ops/forecast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: plan.targetDate, warehouseId, items }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка создания заданий");
      setCreatedCount(j.createdCount);
      toast.success(`Создано производственных заданий на ${plan.targetDate}: ${j.createdCount}`);
      await recalc();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setCreating(false);
    }
  }

  const totalPlan = plan ? plan.rows.reduce((a, r) => a + (planned[r.productId] ?? 0), 0) : null;
  const revenue7 = data.revenueForecast ? data.revenueForecast.reduce((a, r) => a + r.forecastKop, 0) : null;
  const aiOn = data.aiStatus.mode === "model";

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        eyebrow="Система · Аналитика"
        title="ладно. Intelligence"
        description={data.principle + " Учитываются день недели, погода СПб, календарь праздников РФ, предзаказы на дату, остатки сырья и сроки годности. Рекомендации утверждает управляющий."}
        actions={
          <Pill tone={aiOn ? "olive" : "neutral"} className="whitespace-normal">
            <Sparkles className="size-3" aria-hidden />
            {aiOn ? "ИИ подключён — объясняет расчёты" : "Режим точных расчётов"}
          </Pill>
        }
      />

      <Tabs value={tab} onValueChange={selectTab} className="min-w-0 gap-4">
        <div className="max-w-full">
          <TabsList aria-label="Разделы ладно. Intelligence" className="group-data-horizontal/tabs:h-auto min-h-9 w-full sm:w-fit max-w-full flex-wrap justify-start gap-1 p-1">
            {TABS.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="h-7 flex-none px-2.5">{t.label}</TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* ── Сводка ── */}
        <TabsContent value="overview" className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric label="Прогноз выручки на 7 дн." value={revenue7 !== null ? formatRub(revenue7) : "—"} empty={data.revenueForecast === null} hint="с учётом погоды" tone="olive" />
            <Metric label={`К выпечке на ${dm(data.targetDate)}`} value={totalPlan !== null ? `${q(totalPlan)} шт` : "—"} empty={totalPlan === null} hint={plan ? `${plan.weekdayLabel}, позиций: ${plan.rows.length}` : undefined} />
            <Metric label="Дефициты сырья (7 дн.)" value={data.purchaseRecommendations ? data.purchaseRecommendations.length : "—"} empty={data.purchaseRecommendations === null} hint="В топе рекомендаций" tone={data.purchaseRecommendations?.length ? "warning" : "default"} />
            <Metric label="Активные сигналы" value={data.signals ? data.signals.signals.length : "—"} empty={data.signals === null} hint={data.signals ? `Критичных: ${data.signals.signals.filter((s) => s.level === "critical").length}` : undefined} tone={data.signals?.signals.some((s) => s.level === "critical") ? "danger" : "default"} />
          </div>

          <Section padded title="Выводы системы" description="Автоматические пояснения по расчётам — работают и без ИИ-модели.">
            <ul className="space-y-1.5 text-sm">
              {data.summary.map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-olive" aria-hidden />
                  <span className="min-w-0 break-words">{s}</span>
                </li>
              ))}
            </ul>
            {!aiOn && (
              <p className="mt-3 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Режим точных расчётов — для текстовых объяснений задайте AI_API_KEY и включите ai.allowExternal. Все числа и пояснения выше рассчитаны системой.
                {data.aiStatus.providerConfigured && !data.aiStatus.externalAllowed ? " Ключ AI-провайдера задан, но передача данных во внешнюю модель не разрешена." : ""}
              </p>
            )}
          </Section>

          <ContextFactorBanner context={data.contextFactors} weatherAvailable={data.weather.available} />

          <Section padded title="Связанные разделы">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {perms.ai && (
                <button type="button" onClick={() => selectTab("assistant")} className="group flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left hover:bg-muted/50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">AI-чат</span>
                    <span className="block truncate text-xs text-muted-foreground">Вопросы простым языком</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </button>
              )}
              {perms.production && (
                <Link href="/production/forecast" className="group flex items-center justify-between gap-2 rounded-lg border px-3 py-2 hover:bg-muted/50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">Умный план выпечки</span>
                    <span className="block truncate text-xs text-muted-foreground">Задания в цех</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </Link>
              )}
              {perms.purchasing && (
                <Link href="/purchasing/recommendations" className="group flex items-center justify-between gap-2 rounded-lg border px-3 py-2 hover:bg-muted/50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">Рекомендации по закупкам</span>
                    <span className="block truncate text-xs text-muted-foreground">Заявки поставщикам</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </Link>
              )}
              {perms.analytics && (
                <button type="button" onClick={() => selectTab("analytics")} className="group flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left hover:bg-muted/50">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">Аналитика сети</span>
                    <span className="block truncate text-xs text-muted-foreground">Выручка, точки, отзывы</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </button>
              )}
            </div>
          </Section>
        </TabsContent>

        {/* ── План выпечки ── */}
        <TabsContent value="bake" className="min-w-0 space-y-4">
          {!plan ? <NoAccess what="План выпечки" /> : (
            <BakeTab
              plan={plan}
              weatherAvailable={data.weather.available}
              date={date} setDate={setDate}
              bufferPct={bufferPct} setBufferPct={setBufferPct}
              planned={planned} setPlanned={setPlanned}
              warehouseId={warehouseId} setWarehouseId={setWarehouseId}
              loading={loading} recalc={recalc}
              creating={creating} createTasks={createTasks}
              createdCount={createdCount}
              totalPlan={totalPlan ?? 0}
            />
          )}
        </TabsContent>

        {/* ── Погода и выручка ── */}
        <TabsContent value="weather" className="min-w-0 space-y-4">
          <Section
            title="Погода в Санкт-Петербурге и календарь РФ — 7 дней"
            description={`Источник погоды: Open-Meteo${data.weather.available ? "" : " (сейчас недоступен — коэффициенты погоды 1,00)"}. Координаты: ${data.weather.coordsSource === "outlet" ? "точка продаж" : "ул. Парашютная, д. 23 к. 2"}.`}
          >
            <ul className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-7">
              {data.weatherStrip.map((d) => {
                const day = d.day;
                return (
                  <li key={d.date} className="min-w-0 rounded-lg border px-2.5 py-2">
                    <div className="text-[11px] text-muted-foreground">{dm(d.date)} · {d.weekdayLabel}</div>
                    <div className="num mt-0.5 text-sm font-medium">
                      {day && day.tempMaxC !== null ? `${day.tempMinC !== null ? Math.round(day.tempMinC) + "…" : ""}${Math.round(day.tempMaxC)} °C` : "нет данных"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {day && day.precipitationMm !== null ? `осадки ${q(day.precipitationMm)} мм` : "осадки —"}
                      {day && day.precipitationProbabilityPct !== null ? ` · ${day.precipitationProbabilityPct}%` : ""}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      <Pill tone={d.weatherFactor !== 1 ? "info" : "neutral"}>Погода {factorLabel(d.weatherFactor)}</Pill>
                      <Pill tone={d.combinedFactor !== d.weatherFactor ? "info" : "neutral"}>Итого {factorLabel(d.combinedFactor)}</Pill>
                    </div>
                    <p className="mt-1 break-words text-[11px] text-muted-foreground">{d.weatherNote}</p>
                    {d.holiday.note && d.holiday.kind !== "workday" && <p className="break-words text-[11px] text-muted-foreground">{d.holiday.note}</p>}
                  </li>
                );
              })}
            </ul>
          </Section>

          {data.revenueForecast === null ? <NoAccess what="Прогноз выручки" /> : (
            <Section padded title="Прогноз выручки на 7 дней" description="Среднее по тому же дню недели за последние 8 недель, умноженное на коэффициенты погоды и календаря.">
              {data.revenueForecast.every((r) => !r.samples) ? (
                <EmptyState title="Нет истории продаж" description="Прогноз появится, когда в ОС будут продажи за прошлые недели." />
              ) : (
                <BarsChart
                  height={240}
                  data={data.revenueForecast.map((r) => ({ label: `${dm(r.date)} ${r.weekdayLabel.slice(0, 2)}`, forecast: r.forecastKop }))}
                  bars={[{ key: "forecast", name: "Прогноз выручки", color: "var(--olive)" }]}
                />
              )}
              <ul className="mt-3 divide-y text-sm">
                {data.revenueForecast.map((r) => (
                  <li key={r.date} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5">
                    <span>{dm(r.date)} · {r.weekdayLabel}</span>
                    <span className="num text-xs text-muted-foreground">база {r.samples ? formatRub(r.baseForecastKop) : "—"} · {factorLabel(r.contextFactor)}</span>
                    <span className="num font-medium">{r.samples ? formatRub(r.forecastKop) : "—"}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-muted-foreground">Коэффициенты погоды и праздников — прозрачные эвристические правила поверх среднего по дню недели, а не машинное обучение.</p>
            </Section>
          )}
        </TabsContent>

        {/* ── Закупки ── */}
        <TabsContent value="purchases" className="min-w-0 space-y-4">
          {data.purchaseRecommendations === null ? <NoAccess what="Закупки" /> : (
            <Section
              title="Топ дефицитов сырья на 7 дней"
              description="Потребность по плану производства, текущему и минимальному остатку и уже отправленным заявкам. Заявку утверждает человек."
              actions={perms.purchasing ? <Button variant="outline" size="sm" asChild><Link href="/purchasing/recommendations">Все рекомендации <ArrowRight className="ml-1 size-3.5" /></Link></Button> : undefined}
            >
              {data.purchaseRecommendations.length === 0 ? (
                <EmptyState title="Дефицитов нет" description="Сырья и упаковки хватает на ближайшие 7 дней." />
              ) : (
                <>
                  <ul className="divide-y md:hidden">
                    {data.purchaseRecommendations.map((s) => (
                      <li key={s.warehouse.id + s.itemId} className="px-4 py-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 break-words text-sm font-medium">{s.name}</span>
                          <span className="num shrink-0 text-sm font-medium text-olive">{formatQtyHuman(s.recommendMilli, s.unit)}</span>
                        </div>
                        <div className="mt-0.5 break-words text-xs text-muted-foreground">{s.supplier?.name ?? "Поставщик не указан"} · {s.warehouse.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">Остаток {formatQtyHuman(s.onHandMilli, s.unit)} · в пути {formatQtyHuman(s.onOrderMilli, s.unit)}</div>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:block">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                          <th className="px-4 py-2.5 font-medium">Сырьё</th>
                          <th className="px-4 py-2.5 font-medium">Поставщик</th>
                          <th className="px-4 py-2.5 font-medium">Склад</th>
                          <th className="px-4 py-2.5 text-right font-medium">Остаток</th>
                          <th className="px-4 py-2.5 text-right font-medium">Рекомендуем закупить</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {data.purchaseRecommendations.map((s) => (
                          <tr key={s.warehouse.id + s.itemId}>
                            <td className="px-4 py-2.5 font-medium">{s.name}</td>
                            <td className="px-4 py-2.5 text-muted-foreground">{s.supplier?.name ?? "—"}</td>
                            <td className="px-4 py-2.5 text-muted-foreground">{s.warehouse.name}</td>
                            <td className="num px-4 py-2.5 text-right text-muted-foreground">{formatQtyHuman(s.onHandMilli, s.unit)}</td>
                            <td className="num px-4 py-2.5 text-right font-medium text-olive">{formatQtyHuman(s.recommendMilli, s.unit)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Section>
          )}
        </TabsContent>

        {/* ── Сигналы ── */}
        <TabsContent value="signals" className="min-w-0 space-y-4">
          {perms.ai ? (
            <>
              <SignalsPanel />
              <WhatIfPanel />
            </>
          ) : data.signals ? (
            <Section padded title="Что требует внимания" description="Сигналы считает система по правилам — без модели.">
              {data.signals.signals.length === 0 ? <p className="text-sm text-muted-foreground">Сейчас всё в норме.</p> : (
                <ul className="grid gap-2 md:grid-cols-2">
                  {data.signals.signals.map((s) => (
                    <li key={s.id} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">{s.title}<Pill tone={s.level === "critical" ? "danger" : s.level === "warning" ? "warning" : "neutral"}>{s.level === "critical" ? "срочно" : s.level === "warning" ? "внимание" : "к сведению"}</Pill></div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{s.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">Сценарии «что если» доступны пользователям с доступом к AI-ассистенту.</p>
            </Section>
          ) : <NoAccess what="Сигналы" />}
          {perms.ai && (
            <Section padded>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Задайте вопрос простым языком в чате AI-ассистента — числа посчитает система, ИИ объяснит.</span>
                <Button variant="outline" size="sm" onClick={() => selectTab("assistant")}><Sparkles className="mr-1 size-3.5" /> Открыть AI-чат</Button>
              </div>
            </Section>
          )}
        </TabsContent>

        {/* ── Аналитика ── */}
        <TabsContent value="analytics" className="min-w-0 space-y-4">
          {perms.analytics && analyticsData ? (
            <AnalyticsView data={analyticsData} embedded initialSubTab={analyticsSection} />
          ) : (
            <NoAccess what="Аналитика" />
          )}
        </TabsContent>

        {/* ── AI-чат ── */}
        <TabsContent value="assistant" className="min-w-0 space-y-4">
          {perms.ai && aiData ? (
            <AiView
              status={aiData.status}
              history={aiData.history}
              summary={aiData.summary}
              canManage={aiData.canManage}
              embedded
            />
          ) : (
            <NoAccess what="AI-чат" />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BakeTab(p: {
  plan: BakePlan;
  weatherAvailable: boolean;
  date: string; setDate: (v: string) => void;
  bufferPct: string; setBufferPct: (v: string) => void;
  planned: Record<string, number>; setPlanned: Dispatch<SetStateAction<Record<string, number>>>;
  warehouseId: string; setWarehouseId: (v: string) => void;
  loading: boolean; recalc: () => Promise<void>;
  creating: boolean; createTasks: () => Promise<void>;
  createdCount: number | null;
  totalPlan: number;
}) {
  const { plan, planned, setPlanned } = p;
  const setQty = (id: string, v: string) => setPlanned((prev) => ({ ...prev, [id]: Math.max(0, Number(v) || 0) }));
  return (
    <>
      <ContextFactorBanner context={plan.contextFactors} weatherAvailable={p.weatherAvailable} />

      <Section title="Параметры расчёта" padded>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label htmlFor="intel-date">Дата выпечки</Label>
            <Input id="intel-date" type="date" value={p.date} onChange={(e) => p.setDate(e.target.value)} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="intel-buffer">Коэффициент запаса, %</Label>
            <Input id="intel-buffer" type="number" min={0} max={100} value={p.bufferPct} onChange={(e) => p.setBufferPct(e.target.value)} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="intel-wh">Склад цеха</Label>
            <select id="intel-wh" value={p.warehouseId} onChange={(e) => p.setWarehouseId(e.target.value)} className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm">
              {plan.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <Button variant="outline" className="w-full" onClick={() => void p.recalc()} disabled={p.loading}>
              {p.loading ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <RefreshCw className="mr-1.5 size-4" />}
              Пересчитать
            </Button>
          </div>
          <div className="flex items-end">
            <Button className="w-full" onClick={() => void p.createTasks()} disabled={p.creating || p.totalPlan === 0}>
              <ChefHat className="mr-1.5 size-4" />
              {p.creating ? "Создание…" : "Создать задания"}
            </Button>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          На {plan.targetDate} ({plan.weekdayLabel}): всего к выпечке <strong className="num">{q(p.totalPlan)} шт</strong>, заданий уже в цеху: {plan.existingTasksCount}. Кнопка создаёт задания на производство по указанным количествам.
        </p>
        {p.createdCount !== null && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-olive/40 bg-olive-soft/40 px-3 py-2 text-sm">
            <span>Создано заданий на производство: <strong>{p.createdCount}</strong> на дату {plan.targetDate}.</span>
            <Button size="sm" variant="outline" asChild><Link href="/production">Открыть план производства</Link></Button>
          </div>
        )}
      </Section>

      <Section title={`Рекомендации на ${plan.targetDate} (${plan.weekdayLabel})`} description={plan.formula}>
        {plan.rows.length === 0 ? <EmptyState title="Нет позиций для плана" /> : (
          <>
            {/* Мобильные карточки */}
            <ul className="divide-y md:hidden">
              {plan.rows.map((r) => (
                <li key={r.productId} className="space-y-2 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="break-words text-sm font-medium">{r.productName}</div>
                      <div className="break-words text-xs text-muted-foreground">{r.recipeName ?? `Без отдельной техкарты · ${r.categoryName}`}</div>
                    </div>
                    <label className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
                      План, шт
                      <Input type="number" min={0} max={9999} value={planned[r.productId] ?? 0} onChange={(e) => setQty(r.productId, e.target.value)} className="num h-8 w-20 text-right" aria-label={`План, шт: ${r.productName}`} />
                    </label>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-muted-foreground">Среднее</dt><dd className="num">{r.isBaseMinimum ? "баз. мин." : `${q(r.weekdayAvg)} шт`}</dd></div>
                    <div><dt className="text-muted-foreground">Остаток</dt><dd className="num">{q(r.onHand)} шт</dd></div>
                    <div><dt className="text-muted-foreground">Рекомендуем</dt><dd className="num font-medium text-olive">{q(r.recommendedQty)} шт</dd></div>
                  </dl>
                  <BakeRiskBadges row={r} />
                  <p className="break-words text-xs text-muted-foreground">{r.explanation}</p>
                  {r.surplusRiskLevel !== "low" && <p className="break-words text-xs text-muted-foreground">{r.surplusRiskNote}</p>}
                </li>
              ))}
            </ul>

            {/* Десктопная таблица */}
            <div className="hidden md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Позиция / техкарта</th>
                    <th className="px-4 py-2.5 font-medium">Среднее за {plan.weekdayLabel}</th>
                    <th className="px-4 py-2.5 text-right font-medium">Остаток</th>
                    <th className="px-4 py-2.5 text-right font-medium">Рекомендуем</th>
                    <th className="px-4 py-2.5 text-right font-medium">План (шт)</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {plan.rows.map((r) => (
                    <tr key={r.productId} className="align-top hover:bg-muted/20">
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{r.productName}</div>
                        <div className="text-xs text-muted-foreground">{r.recipeName ? <span className="text-olive">{r.recipeName}</span> : `Без отдельной техкарты · ${r.categoryName}`}</div>
                        <BakeRiskBadges row={r} className="mt-1.5" />
                        <p className="mt-1 max-w-xl text-xs text-muted-foreground">{r.explanation}</p>
                        {r.surplusRiskLevel !== "low" && <p className="mt-0.5 max-w-xl text-xs text-muted-foreground">{r.surplusRiskNote}</p>}
                      </td>
                      <td className="px-4 py-2.5">
                        {r.isBaseMinimum ? <Pill tone="warning">Базовый минимум</Pill> : <span className="num text-xs"><strong>{q(r.weekdayAvg)} шт</strong> <span className="text-muted-foreground">({r.samples} нед.)</span></span>}
                      </td>
                      <td className="num px-4 py-2.5 text-right text-xs text-muted-foreground">{q(r.onHand)} шт</td>
                      <td className="num px-4 py-2.5 text-right font-medium text-olive">{q(r.recommendedQty)} шт</td>
                      <td className="px-4 py-2.5 text-right">
                        <Input type="number" min={0} max={9999} value={planned[r.productId] ?? 0} onChange={(e) => setQty(r.productId, e.target.value)} className="num ml-auto h-8 w-24 text-right" aria-label={`План, шт: ${r.productName}`} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>
    </>
  );
}
