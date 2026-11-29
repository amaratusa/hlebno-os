"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Metric, PageHeader, Pill, Progress, Section } from "@/components/kit/page";
import { ResourceManager } from "@/components/kit/resource-manager";
import { formatBp, formatRub } from "@/lib/money";
import { addMonths, formatMonth } from "@/lib/dates";

type Opt = { value: string; label: string; legalEntityId?: string };
interface Report {
  month: string;
  rows: { categoryId: string; categoryName: string; kind: "INCOME" | "EXPENSE"; plannedKop: number; actualKop: number; varianceKop: number; completionBp: number | null; over: boolean }[];
  unplanned: { categoryId: string; categoryName: string; actualKop: number }[];
  totals: { incomePlan: number; incomeFact: number; expensePlan: number; expenseFact: number };
}
interface Line { id: string; month: string; categoryId: string; legalEntityId: string; outletId: string | null; plannedKop: number; comment: string | null; category: { name: string; kind: string }; [k: string]: unknown }

export function BudgetView({ month, report, lines, opts, canEdit }: { month: string; report: Report; lines: Line[]; opts: { cats: (Opt & { kind: string })[]; entities: Opt[]; outlets: Opt[] }; canEdit: boolean }) {
  const shift = (n: number) => addMonths(`${month}-01`, n).slice(0, 7);
  const t = report.totals;
  return (
    <>
      <PageHeader
        title={`Бюджет: ${formatMonth(month)}`}
        description="План доходов и расходов по статьям и факт по проведённым операциям. Перерасход по статье расходов подсвечивается."
        actions={
          <>
            <Button size="icon" variant="outline" aria-label="Предыдущий месяц" asChild><Link href={`/finance/budget?month=${shift(-1)}`}><ChevronLeft /></Link></Button>
            <Button size="sm" variant="outline" asChild><Link href="/finance/budget">Текущий</Link></Button>
            <Button size="icon" variant="outline" aria-label="Следующий месяц" asChild><Link href={`/finance/budget?month=${shift(1)}`}><ChevronRight /></Link></Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Доходы: план" value={formatRub(t.incomePlan)} />
        <Metric label="Доходы: факт" value={formatRub(t.incomeFact)} tone="olive" />
        <Metric label="Расходы: план" value={formatRub(t.expensePlan)} />
        <Metric label="Расходы: факт" value={formatRub(t.expenseFact)} tone={t.expenseFact > t.expensePlan && t.expensePlan > 0 ? "danger" : "default"} />
      </div>
      <Section title="План-факт" className="mb-4">
        {report.rows.length === 0 && report.unplanned.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Бюджет на месяц не задан и операций нет. Добавьте плановые суммы по статьям ниже.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="border-b">
                <th className="px-3 py-2 text-left font-medium">Статья</th><th className="px-3 py-2 text-right font-medium">План</th><th className="px-3 py-2 text-right font-medium">Факт</th>
                <th className="hidden w-48 px-3 py-2 font-medium sm:table-cell">Исполнение</th><th className="px-3 py-2 text-right font-medium">Отклонение</th>
              </tr></thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.categoryId} className="border-b">
                    <td className="px-3 py-2">{r.categoryName} <span className="text-xs text-muted-foreground">{r.kind === "INCOME" ? "доход" : "расход"}</span>{r.over && <Pill tone="danger" className="ml-1.5">перерасход</Pill>}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(r.plannedKop)}</td>
                    <td className="num px-3 py-2 text-right">{formatRub(r.actualKop)}</td>
                    <td className="hidden px-3 py-2 sm:table-cell"><div className="flex items-center gap-2"><Progress value={r.completionBp === null ? null : Math.min(100, r.completionBp / 100)} tone={r.over ? "danger" : "olive"} /><span className="num w-12 text-right text-xs">{formatBp(r.completionBp)}</span></div></td>
                    <td className={`num px-3 py-2 text-right ${r.varianceKop < 0 ? "text-destructive" : "text-olive"}`}>{formatRub(r.varianceKop, { sign: true })}</td>
                  </tr>
                ))}
                {report.unplanned.map((u) => (
                  <tr key={u.categoryId} className="border-b text-muted-foreground">
                    <td className="px-3 py-2">{u.categoryName} <Pill tone="warning" className="ml-1">вне бюджета</Pill></td><td className="num px-3 py-2 text-right">—</td>
                    <td className="num px-3 py-2 text-right">{formatRub(u.actualKop)}</td><td className="hidden sm:table-cell" /><td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <ResourceManager<Line>
        hideHeader
        title="Строки бюджета"
        apiPath="/finance-budgets"
        entityLabel="Строка бюджета"
        newLabel="Плановая сумма"
        rows={lines}
        canEdit={canEdit}
        createInitial={{ month, legalEntityId: opts.entities[0]?.value }}
        fields={[
          { name: "categoryId", label: "Статья", type: "select", required: true, options: opts.cats, wide: true },
          { name: "plannedKop", label: "Плановая сумма", type: "money", required: true },
          { name: "month", label: "Месяц (ГГГГ-ММ)", type: "text", required: true },
          { name: "legalEntityId", label: "Юрлицо", type: "select", required: true, options: opts.entities, hidden: opts.entities.length <= 1 },
          { name: "outletId", label: "Точка", type: "select", options: opts.outlets, allowEmpty: true, emptyLabel: "Вся сеть" },
          { name: "comment", label: "Комментарий", type: "text", wide: true },
        ]}
        empty={{ icon: <Target />, title: "Плановых сумм нет", description: "Добавьте план по статьям доходов и расходов на месяц." }}
        columns={[
          { key: "c", header: "Статья", sort: (r) => r.category.name, cell: (r) => <span>{r.category.name} <span className="text-xs text-muted-foreground">{r.category.kind === "INCOME" ? "доход" : "расход"}</span></span> },
          { key: "o", header: "Точка", hideSm: true, cell: (r) => opts.outlets.find((o) => o.value === r.outletId)?.label ?? <span className="text-muted-foreground">вся сеть</span> },
          { key: "p", header: "План", align: "right", sort: (r) => r.plannedKop, cell: (r) => <span className="num">{formatRub(r.plannedKop)}</span> },
          { key: "cm", header: "Комментарий", hideSm: true, cell: (r) => <span className="text-muted-foreground">{r.comment ?? ""}</span> },
        ]}
      />
    </>
  );
}
