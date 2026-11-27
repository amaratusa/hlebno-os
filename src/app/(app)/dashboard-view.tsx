"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, ListChecks, Settings2, Store, Truck, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, Metric, PageHeader, Pill, Progress, Section } from "@/components/kit/page";
import { PROJECT_TONE, TASK_TONE } from "@/components/kit/tones";
import { BarsChart } from "@/components/charts/charts";
import { PROJECT_STATUS_LABELS, TASK_STATUS_LABELS } from "@/lib/labels";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { api } from "@/lib/api-client";
import type { dashboardData } from "@/server/services/misc";
import type { financeReport } from "@/server/services/finance";
import { cn } from "@/lib/utils";
import { OnboardingBanner, SalesWidget, StockWidget, TodayWidget, type Onboarding, type Ops } from "./ops-widgets";

type Data = Awaited<ReturnType<typeof dashboardData>>;
type Finance = Awaited<ReturnType<typeof financeReport>> | null;

const WIDGETS = [
  { key: "opening", label: "Статус открытия точек" },
  { key: "cashflow", label: "Динамика денежного потока" },
  { key: "payments", label: "Предстоящие платежи" },
  { key: "tasks", label: "Задачи" },
  { key: "deliveries", label: "Ближайшие поставки" },
  { key: "sales", label: "Продажи по категориям и топ товаров" },
  { key: "stock", label: "Критические остатки" },
  { key: "today", label: "Сегодня: заказы, производство, мои задачи" },
] as const;

export function DashboardView(props: {
  userName: string;
  period: string;
  periods: { key: string; label: string }[];
  range: { from: string; to: string };
  data: Data;
  finance: Finance;
  canFinance: boolean;
  canOpening: boolean;
  widgets: string[] | null;
  deliveries: { id: string; name: string; date: string; supplier: string | null; projectId: string }[];
  ops: Ops;
  onboarding: Onboarding;
  budget: { expensePlan: number; expenseFact: number; incomePlan: number; incomeFact: number } | null;
}) {
  const { ops, budget } = props;
  const { data, finance, canFinance } = props;
  const router = useRouter();
  const [enabled, setEnabled] = useState<string[]>(props.widgets ?? WIDGETS.map((w) => w.key));
  const [customize, setCustomize] = useState(false);
  const [draft, setDraft] = useState<string[]>(enabled);
  const on = (k: string) => enabled.includes(k);
  const pnl = finance?.pnl;
  const has = !!pnl?.hasData;

  async function saveWidgets() {
    try {
      await api("PATCH", "/me/preferences", { dashboardWidgets: draft });
      setEnabled(draft);
      setCustomize(false);
      toast.success("Состав виджетов сохранён");
    } catch {
      toast.error("Не удалось сохранить");
    }
  }

  return (
    <>
      <PageHeader
        title="Главная"
        description={`Сводка по сохранённым данным · ${formatDate(props.range.from)} — ${formatDate(props.range.to)}`}
        actions={
          <>
            <div className="flex rounded-lg border bg-card p-0.5" role="tablist" aria-label="Период">
              {props.periods.map((p) => (
                <button
                  key={p.key}
                  role="tab"
                  aria-selected={props.period === p.key}
                  onClick={() => router.push(`/?period=${p.key}`)}
                  className={cn("rounded-md px-2.5 py-1 text-xs transition-colors", props.period === p.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" onClick={() => { setDraft(enabled); setCustomize(true); }}>
              <Settings2 /> Виджеты
            </Button>
          </>
        }
      />
      <OnboardingBanner o={props.onboarding} />

      {canFinance ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="Выручка" value={formatRub(pnl?.revenue ?? 0)} empty={!has} />
          <Metric label="Валовая прибыль" value={formatRub(pnl?.grossProfit ?? 0)} hint={pnl?.grossMargin != null ? `${pnl.grossMargin}% выручки` : undefined} empty={!has} />
          <Metric label="Операционная прибыль" value={formatRub(pnl?.operatingProfit ?? 0)} empty={!has} />
          <Metric label="Чистая прибыль" value={formatRub(pnl?.netProfit ?? 0)} tone={has && (pnl?.netProfit ?? 0) < 0 ? "danger" : "default"} empty={!has} />
          <Metric label="Расходы" value={formatRub((pnl?.cogs ?? 0) + (pnl?.opex ?? 0) + (pnl?.payroll ?? 0) + (pnl?.otherExpense ?? 0) + (pnl?.tax ?? 0))} hint="без капвложений" empty={!has} />
          <Metric label="Себестоимость продаж" value={formatRub(pnl?.cogs ?? 0)} empty={!has} />
          <Metric label="Денежные остатки" value={formatRub(finance?.totalBalance ?? 0)} hint={finance?.hasAccounts ? `${finance.balances.length} счетов` : "Счета не добавлены"} empty={!finance?.hasAccounts} />
          <Metric label="Дебиторка / кредиторка" value={`${formatRub(finance?.debts.receivable ?? 0)} / ${formatRub(finance?.debts.payable ?? 0)}`} hint="по плановым операциям" empty={!finance?.txCount} />
          <Metric label="Средний чек" value={ops.sales?.avgCheckKop != null ? formatRub(ops.sales.avgCheckKop) : ""} empty={ops.sales?.avgCheckKop == null} hint={ops.sales?.avgCheckKop != null ? "7 дней, по чекам" : "нужны данные кассы"} />
          <Metric label="Покупок сегодня" value={ops.sales?.hasData ? String(ops.sales.todayChecks) : ""} empty={!ops.sales?.hasData} hint={ops.sales?.hasData ? `выручка ${formatRub(ops.sales.todayKop)}` : "нужны данные кассы"} />
          <Metric label="Выполнение финплана" value={budget && budget.incomePlan > 0 ? `${Math.round((budget.incomeFact / budget.incomePlan) * 100)}%` : ""} empty={!budget || budget.incomePlan === 0}
            hint={budget && budget.incomePlan > 0 ? `доходы месяца; расходы ${budget.expensePlan ? Math.round((budget.expenseFact / budget.expensePlan) * 100) + "% плана" : "без плана"}` : "бюджет месяца не задан"} />
          <Metric label="На согласовании" value={String(finance?.pendingApproval ?? 0)} hint="расходов" />
        </div>
      ) : (
        <Section className="mb-0">
          <EmptyState icon={<Lock />} title="Финансовые показатели скрыты" description="У вашей роли нет доступа к финансам. Показаны только доступные вам разделы." />
        </Section>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {on("opening") && props.canOpening && (
          <Section title="Открытие точек" description="План-факт по сметам" className="lg:col-span-2" actions={<Button asChild variant="ghost" size="sm"><Link href="/opening">Все проекты</Link></Button>}>
            {data.projects.length === 0 ? (
              <EmptyState icon={<Store />} title="Проектов открытия нет" action={<Button asChild size="sm"><Link href="/opening">Создать проект</Link></Button>} />
            ) : (
              <ul className="divide-y">
                {data.projects.map((p) => {
                  const s = p.summary;
                  const pct = s.planned > 0 ? Math.round((s.paid / s.planned) * 100) : 0;
                  return (
                    <li key={p.id}>
                      <Link href={`/opening/${p.id}`} className="block px-4 py-3 hover:bg-muted/40">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 break-words font-medium">{p.name}</span>
                          <Pill tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS_LABELS[p.status as keyof typeof PROJECT_STATUS_LABELS]}</Pill>
                          {s.warnings.length > 0 && <Pill tone="warning">Предупреждений: {s.warnings.length}</Pill>}
                          <span className="w-full text-xs text-muted-foreground sm:ml-auto sm:w-auto">{p.targetDate ? `Открытие ${formatDate(p.targetDate)}` : "Дата открытия не задана"}</span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 sm:gap-x-6">
                          <div><span className="text-muted-foreground">План </span><span className="num font-medium">{formatRub(s.planned)}</span></div>
                          <div><span className="text-muted-foreground">Факт </span><span className="num font-medium">{formatRub(s.fact)}</span></div>
                          <div><span className="text-muted-foreground">Оплачено </span><span className="num font-medium">{formatRub(s.paid)}</span></div>
                          <div><span className="text-muted-foreground">Задачи </span><span className="num font-medium">{p.taskDone}/{p.taskTotal}</span></div>
                        </div>
                        <div className="mt-2"><Progress value={pct} tone={s.warnings.length ? "warning" : "olive"} /></div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        )}

        {on("payments") && canFinance && (
          <Section title="Предстоящие платежи" description="60 дней, по платёжному календарю" actions={<Button asChild variant="ghost" size="sm"><Link href="/finance/calendar">Календарь</Link></Button>}>
            {!finance?.calendar.length ? (
              <EmptyState icon={<CalendarClock />} title="Плановых платежей нет" description="Добавьте плановую операцию в «Финансах»." />
            ) : (
              <ul className="divide-y text-sm">
                {finance.calendar.slice(0, 7).map((e, i) => (
                  <li key={e.txId + i} className="flex items-center gap-3 px-4 py-2">
                    <span className={cn("num w-12 shrink-0 text-xs", e.overdue ? "text-destructive" : "text-muted-foreground")}>{formatDate(e.date).slice(0, 5)}</span>
                    <span className="min-w-0 flex-1 truncate">{e.description}</span>
                    <span className={cn("num shrink-0 font-medium", e.signed > 0 && "text-olive")}>{formatRub(e.signed, { sign: true })}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {on("cashflow") && canFinance && (
          <Section title="Денежный поток" description="Поступления и выплаты по месяцам" className="lg:col-span-2">
            {finance && finance.cashFlow.some((r) => r.inflow || r.outflow) ? (
              <div className="p-3">
                <BarsChart
                  data={finance.cashFlow.map((r) => ({ label: formatMonth(r.period), inflow: r.inflow, outflow: r.outflow }))}
                  bars={[{ key: "inflow", name: "Поступления", color: "var(--chart-1)" }, { key: "outflow", name: "Выплаты", color: "var(--chart-3)" }]}
                />
              </div>
            ) : (
              <EmptyState title="Нет проведённых операций за период" description="График строится только по сохранённым операциям." />
            )}
          </Section>
        )}

        {on("tasks") && props.canOpening && (
          <Section title="Задачи" description="Незавершённые, по сроку">
            {data.tasks.length === 0 ? (
              <EmptyState icon={<ListChecks />} title="Открытых задач нет" />
            ) : (
              <ul className="divide-y text-sm">
                {data.tasks.map((t) => (
                  <li key={t.id}>
                    <Link href={`/opening/${t.project.id}?tab=tasks`} className="flex items-center gap-2 px-4 py-2 hover:bg-muted/40">
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <Pill tone={TASK_TONE[t.status]}>{TASK_STATUS_LABELS[t.status as keyof typeof TASK_STATUS_LABELS]}</Pill>
                      <span className="num w-16 shrink-0 text-right text-xs text-muted-foreground">{t.dueDate ? formatDate(t.dueDate).slice(0, 5) : "без срока"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {on("deliveries") && props.canOpening && (
          <Section title="Ближайшие поставки" description="По срокам поставки в сметах">
            {props.deliveries.length === 0 ? (
              <EmptyState icon={<Truck />} title="Поставок не запланировано" />
            ) : (
              <ul className="divide-y text-sm">
                {props.deliveries.map((d) => (
                  <li key={d.id}>
                    <Link href={`/opening/${d.projectId}`} className="flex items-center gap-2 px-4 py-2 hover:bg-muted/40">
                      <span className="num w-12 text-xs text-muted-foreground">{formatDate(d.date).slice(0, 5)}</span>
                      <span className="min-w-0 flex-1 truncate">{d.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{d.supplier ?? ""}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {on("today") && (ops.orders || ops.production || ops.myTasks) && <TodayWidget ops={ops} />}
        {on("sales") && ops.sales && <SalesWidget s={ops.sales} />}
        {on("stock") && ops.criticalStock && <StockWidget items={ops.criticalStock} />}
      </div>

      <Dialog open={customize} onOpenChange={setCustomize}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Виджеты главной</DialogTitle></DialogHeader>
          <div className="grid gap-2.5">
            {WIDGETS.map((w) => (
              <label key={w.key} className="flex items-center gap-2 text-sm">
                <Checkbox checked={draft.includes(w.key)} onCheckedChange={(c) => setDraft((d) => (c ? [...d, w.key] : d.filter((x) => x !== w.key)))} />
                {w.label}
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomize(false)}>Отмена</Button>
            <Button onClick={saveWidgets}>Сохранить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
