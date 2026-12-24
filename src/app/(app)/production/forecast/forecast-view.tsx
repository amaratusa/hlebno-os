"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChefHat, RefreshCw, Sparkles, ArrowRight } from "lucide-react";
import { PageHeader, Section, Metric, Pill } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BakeRiskBadges, ContextFactorBanner } from "@/components/ops/bake-risk-badges";
import type { getSmartBakePlan } from "@/server/ops/forecast";

type PlanData = Awaited<ReturnType<typeof getSmartBakePlan>>;

export function ForecastView({ initial }: { initial: PlanData }) {
  const [data, setData] = useState<PlanData>(initial);
  const [date, setDate] = useState(initial.targetDate);
  const [bufferPct, setBufferPct] = useState(String(initial.bufferPct));
  const [warehouseId, setWarehouseId] = useState(initial.warehouses[0]?.id ?? "");
  const [planned, setPlanned] = useState<Record<string, number>>(() =>
    Object.fromEntries(initial.rows.map((r) => [r.productId, r.plannedQty])),
  );
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdCount, setCreatedCount] = useState<number | null>(null);

  async function recalc(nextDate = date, nextBuffer = bufferPct) {
    setLoading(true);
    setCreatedCount(null);
    try {
      const sp = new URLSearchParams({ date: nextDate, bufferPct: nextBuffer });
      const res = await fetch(`/api/ops/forecast?${sp.toString()}`);
      if (!res.ok) throw new Error("Не удалось пересчитать план");
      const next: PlanData = await res.json();
      setData(next);
      setPlanned(Object.fromEntries(next.rows.map((r) => [r.productId, r.plannedQty])));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка расчёта");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateTasks() {
    const items = data.rows
      .filter((r) => (r.recipeId || data.defaultRecipeId) && (planned[r.productId] ?? 0) > 0)
      .map((r) => ({
        recipeId: r.recipeId ?? data.defaultRecipeId!,
        plannedQty: planned[r.productId] ?? 0,
        productName: r.productName,
      }));
    if (!items.length) {
      toast.error("Укажите количество больше 0 хотя бы для одной позиции с техкартой");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/ops/forecast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: data.targetDate, warehouseId, items }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Ошибка создания заданий");
      setCreatedCount(j.createdCount);
      toast.success(`Создано производственных заданий на ${data.targetDate}: ${j.createdCount}`);
      await recalc();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setCreating(false);
    }
  }

  const totalPlanQty = data.rows.reduce((acc, r) => acc + (planned[r.productId] ?? 0), 0);
  const withRecipesCount = data.rows.filter((r) => r.recipeId && (planned[r.productId] ?? 0) > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Производство · Прогноз спроса"
        title="Умный план выпечки"
        description={`Расчёт на ${data.targetDate} (${data.weekdayLabel}) по реальным продажам кассы и сайта за последние ${data.historyDays} дней с учётом дня недели, остатков и запаса +${data.bufferPct}%.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/production">
                К заданиям цеха
                <ArrowRight className="ml-1.5 size-3.5" />
              </Link>
            </Button>
            <Button size="sm" onClick={handleCreateTasks} disabled={creating || totalPlanQty === 0}>
              <ChefHat className="mr-1.5 size-4" />
              {creating ? "Создание…" : "Создать задания на производство"}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Целевой день" value={data.targetDate} hint={data.weekdayLabel} />
        <Metric label="Всего к выпечке (план)" value={`${totalPlanQty} шт`} tone="olive" hint={`Позиций с техкартой: ${withRecipesCount}`} />
        <Metric label="Коэффициент запаса" value={`+${data.bufferPct}%`} hint="Настраивается ниже" />
        <Metric label="Заданий уже в цеху" value={data.existingTasksCount} hint={`На дату ${data.targetDate}`} />
      </div>

      <ContextFactorBanner context={data.contextFactors} weatherAvailable={data.weather.available} />

      {createdCount !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-olive/40 bg-olive-soft/40 px-4 py-3 text-sm">
          <span>Создано заданий на производство: <strong>{createdCount}</strong> на дату {data.targetDate}.</span>
          <Button size="sm" variant="outline" asChild>
            <Link href="/production">Открыть план производства</Link>
          </Button>
        </div>
      )}

      {/* Параметры расчёта */}
      <Section title="Параметры прогноза" padded>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <Label>Дата выпечки</Label>
            <div className="relative mt-1">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>Коэффициент запаса, %</Label>
            <Input
              type="number"
              min={0}
              max={100}
              value={bufferPct}
              onChange={(e) => setBufferPct(e.target.value)}
              className="mt-1"
            />
          </div>
          <div>
            <Label>Склад цеха</Label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
            >
              {data.warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <Button variant="outline" className="w-full" onClick={() => void recalc()} disabled={loading}>
              <RefreshCw className={`mr-1.5 size-4 ${loading ? "animate-spin" : ""}`} />
              Пересчитать
            </Button>
          </div>
        </div>
      </Section>

      {/* Таблица позиций */}
      <Section
        title={`Рекомендации на ${data.targetDate} (${data.weekdayLabel})`}
        description="Если за последние 28 дней по позиции мало продаж в этот день недели, система честно показывает «Базовый минимум» — количество можно скорректировать вручную."
      >
        <ul className="divide-y md:hidden">
          {data.rows.map((r) => (
            <li key={r.productId} className="space-y-2 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="break-words text-sm font-medium">{r.productName}</div>
                  <div className="break-words text-xs text-muted-foreground">{r.recipeName ?? `Без отдельной техкарты · ${r.categoryName}`}</div>
                </div>
                <label className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
                  План, шт
                  <Input
                    type="number"
                    min={0}
                    max={9999}
                    value={planned[r.productId] ?? 0}
                    onChange={(e) =>
                      setPlanned((prev) => ({ ...prev, [r.productId]: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="num h-8 w-20 text-right"
                    aria-label={`План, шт: ${r.productName}`}
                  />
                </label>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div><dt className="text-muted-foreground">Среднее</dt><dd className="num">{r.isBaseMinimum ? "баз. мин." : `${r.weekdayAvg} шт`}</dd></div>
                <div><dt className="text-muted-foreground">Остаток</dt><dd className="num">{r.onHand} шт</dd></div>
                <div><dt className="text-muted-foreground">Рекомендуем</dt><dd className="num font-medium text-olive">{r.recommendedQty} шт</dd></div>
              </dl>
              <BakeRiskBadges row={r} />
              <p className="break-words text-xs text-muted-foreground">{r.explanation}</p>
              {r.surplusRiskLevel !== "low" && <p className="break-words text-xs text-muted-foreground">{r.surplusRiskNote}</p>}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Позиция / техкарта</th>
                <th className="px-4 py-2.5 font-medium">Среднее за {data.weekdayLabel}</th>
                <th className="px-4 py-2.5 font-medium">Остаток сейчас</th>
                <th className="px-4 py-2.5 font-medium">Рекомендуем выпечь</th>
                <th className="px-4 py-2.5 text-right font-medium">План (шт)</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.rows.map((r) => (
                <tr key={r.productId} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{r.productName}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.recipeName ? (
                        <span className="text-olive">{r.recipeName}</span>
                      ) : (
                        <span>Без отдельной техкарты · {r.categoryName}</span>
                      )}
                    </div>
                    <BakeRiskBadges row={r} className="mt-1.5" />
                    <p className="mt-1 max-w-md text-xs text-muted-foreground">{r.explanation}</p>
                    {r.surplusRiskLevel !== "low" && <p className="mt-0.5 max-w-md text-xs text-muted-foreground">{r.surplusRiskNote}</p>}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.isBaseMinimum ? (
                      <Pill tone="warning">Базовый минимум</Pill>
                    ) : (
                      <span className="num text-xs">
                        <strong>{r.weekdayAvg} шт</strong>{" "}
                        <span className="text-muted-foreground">({r.samples} нед.)</span>
                      </span>
                    )}
                  </td>
                  <td className="num px-4 py-2.5 text-xs text-muted-foreground">{r.onHand} шт</td>
                  <td className="num px-4 py-2.5 font-medium text-olive">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="size-3.5" />
                      {r.recommendedQty} шт
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Input
                      type="number"
                      min={0}
                      max={9999}
                      value={planned[r.productId] ?? 0}
                      onChange={(e) =>
                        setPlanned((prev) => ({ ...prev, [r.productId]: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className="num ml-auto h-8 w-24 text-right"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
