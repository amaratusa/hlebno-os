import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { currentOutletId } from "@/server/auth/outlet";
import { financeReport } from "@/server/services/finance";
import { PageHeader, Section, Metric, EmptyState } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { BarsChart } from "@/components/charts/charts";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { PeriodPicker } from "../period-picker";
import { BreakEven } from "./break-even";
import { Download } from "lucide-react";

export const metadata: Metadata = { title: "P&L и Cash Flow" };

const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const monthLabel = (p: string) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(2, 4)}`;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("finance.view");
  const sp = await searchParams;
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const outletId = await currentOutletId();
  const r = await financeReport(ctx, { from: valid(sp.from), to: valid(sp.to), outletId: outletId ?? undefined });
  const p = r.pnl;
  const exp = (type: string, format: string) => `/api/v1/export/${type}?from=${r.period.from}&to=${r.period.to}&format=${format}`;

  const rows: { label: string; value: number; strong?: boolean; sub?: boolean; margin?: number | null }[] = [
    { label: "Выручка", value: p.revenue, strong: true },
    { label: "Себестоимость (сырьё, закупки)", value: -p.cogs, sub: true },
    { label: "Валовая прибыль", value: p.grossProfit, strong: true, margin: p.grossMargin },
    { label: "Операционные расходы", value: -p.opex, sub: true },
    { label: "Фонд оплаты труда", value: -p.payroll, sub: true },
    { label: "Операционная прибыль", value: p.operatingProfit, strong: true, margin: p.operatingMargin },
    { label: "Прочие доходы", value: p.otherIncome, sub: true },
    { label: "Прочие расходы", value: -p.otherExpense, sub: true },
    { label: "Налоги", value: -p.tax, sub: true },
    { label: "Чистая прибыль", value: p.netProfit, strong: true, margin: p.netMargin },
  ];

  return (
    <>
      <PageHeader
        title="P&L и движение денег"
        description={`Период ${formatDate(r.period.from)} — ${formatDate(r.period.to)}. Кассовый метод, только проведённые операции${outletId ? ", выбранная точка" : ""}.`}
        actions={
          <>
            <PeriodPicker from={r.period.from} to={r.period.to} />
            {can(ctx, "finance.export") && (
              <>
                <Button variant="outline" size="sm" asChild><a href={exp("pnl", "xlsx")}><Download /> P&L Excel</a></Button>
                <Button variant="outline" size="sm" asChild><a href={exp("pnl", "pdf")}>PDF</a></Button>
                <Button variant="outline" size="sm" asChild><a href={exp("cashflow", "xlsx")}><Download /> Cash Flow</a></Button>
              </>
            )}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Деньги на счетах сейчас" value={formatRub(r.totalBalance)} empty={!r.hasAccounts} hint={r.hasAccounts ? `${r.balances.length} счетов` : "Счета не заведены"} />
        <Metric label="Чистая прибыль за период" value={formatRub(p.netProfit, { sign: true })} tone={p.netProfit < 0 ? "danger" : "olive"} empty={!p.hasData} />
        <Metric label="Ожидаемые поступления" value={formatRub(r.debts.receivable)} hint="Плановые доходы" />
        <Metric label="Предстоящие платежи" value={formatRub(r.debts.payable)} hint="Плановые расходы и заявки" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Section padded title="Отчёт о прибылях и убытках" className="lg:col-span-3">
          {!p.hasData ? (
            <EmptyState title="Нет данных за период" description="P&L появится после проведённых операций с категориями." />
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className={cn("border-b last:border-0", row.strong && "bg-muted/40")}>
                    <td className={cn("py-2 pr-2", row.sub && "pl-4 text-muted-foreground", row.strong && "font-medium")}>{row.label}</td>
                    <td className="num py-2 text-right text-xs text-muted-foreground">{row.margin != null ? `${row.margin.toLocaleString("ru-RU")}%` : ""}</td>
                    <td className={cn("num w-40 py-2 pl-3 text-right", row.strong && "font-semibold", row.strong && row.value < 0 && "text-destructive")}>{formatRub(row.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(p.capex > 0 || p.financingIn > 0 || p.financingOut > 0 || p.uncategorizedCount > 0) && (
            <div className="mt-3 space-y-1 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">Справочно, не входит в P&L</div>
              {p.capex > 0 && <div>Капитальные вложения: <span className="num">{formatRub(p.capex)}</span></div>}
              {p.financingIn > 0 && <div>Поступления от участников (взносы, займы): <span className="num">{formatRub(p.financingIn)}</span></div>}
              {p.financingOut > 0 && <div>Возвраты и выплаты участникам: <span className="num">{formatRub(p.financingOut)}</span></div>}
              {p.uncategorizedCount > 0 && <div className="text-warning">Операций без статьи: {p.uncategorizedCount} — учтены как прочие доходы/расходы.</div>}
            </div>
          )}
        </Section>
        <div className="space-y-4 lg:col-span-2">
          <Section padded title="Остатки по счетам">
            {r.balances.length === 0 ? (
              <EmptyState title="Нет счетов" />
            ) : (
              <ul className="divide-y text-sm">
                {r.balances.map((b) => (
                  <li key={b.id} className="flex justify-between py-2"><span>{b.name}</span><span className={cn("num font-medium", b.balanceKop < 0 && "text-destructive")}>{formatRub(b.balanceKop)}</span></li>
                ))}
              </ul>
            )}
          </Section>
          <Section padded title="Точка безубыточности" description="Сценарный расчёт, ничего не сохраняет.">
            <BreakEven fixedDefaultKop={p.hasData ? p.opex + p.payroll : 0} marginDefault={p.revenue > 0 ? Math.round(((p.revenue - p.cogs) / p.revenue) * 1000) / 10 : null} />
          </Section>
        </div>
      </div>

      <Section padded title="Движение денежных средств по месяцам" className="mt-4">
        {r.cashFlow.every((c) => c.inflow === 0 && c.outflow === 0) ? (
          <EmptyState title="Нет данных" description="Нет проведённых поступлений и платежей за период." />
        ) : (
          <>
            <BarsChart
              data={r.cashFlow.map((c) => ({ label: monthLabel(c.period), inflow: c.inflow, outflow: c.outflow }))}
              bars={[{ key: "inflow", name: "Поступления", color: "var(--chart-1)" }, { key: "outflow", name: "Платежи", color: "var(--chart-3)" }]}
            />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b"><th className="py-2 text-left font-normal">Месяц</th><th className="text-right font-normal">Поступления</th><th className="text-right font-normal">Платежи</th><th className="text-right font-normal">Операционный</th><th className="text-right font-normal">Инвестиционный</th><th className="text-right font-normal">Финансовый</th><th className="text-right font-normal">Итого</th></tr>
                </thead>
                <tbody className="num">
                  {r.cashFlow.map((c) => (
                    <tr key={c.period} className="border-b last:border-0">
                      <td className="py-2">{monthLabel(c.period)}</td>
                      <td className="text-right">{formatRub(c.inflow)}</td>
                      <td className="text-right">{formatRub(c.outflow)}</td>
                      <td className="text-right">{formatRub(c.operating)}</td>
                      <td className="text-right">{formatRub(c.investing)}</td>
                      <td className="text-right">{formatRub(c.financing)}</td>
                      <td className={cn("text-right font-medium", c.net < 0 && "text-destructive")}>{formatRub(c.net, { sign: true })}</td>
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
