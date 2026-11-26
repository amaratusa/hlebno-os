import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { can } from "@/server/auth/context";
import { calendar } from "@/server/services/finance";
import { PageHeader, Section, EmptyState, Pill, Metric } from "@/components/kit/page";
import { Button } from "@/components/ui/button";
import { formatRub } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { TX_STATUS_LABELS } from "@/lib/labels";
import { TX_STATUS_TONE } from "@/components/kit/tones";
import { cn } from "@/lib/utils";
import { PeriodPicker } from "../period-picker";

export const metadata: Metadata = { title: "Платёжный календарь" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePagePerm("finance.view");
  const sp = await searchParams;
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const c = await calendar(ctx, { from: valid(sp.from), to: valid(sp.to) });
  const minBal = c.entries.reduce((m, e) => Math.min(m, e.projectedBalance), c.startBalance);
  const gap = c.entries.find((e) => e.projectedBalance < 0);
  const outflow = c.entries.filter((e) => e.signed < 0).reduce((s, e) => s - e.signed, 0);
  const inflow = c.entries.filter((e) => e.signed > 0).reduce((s, e) => s + e.signed, 0);
  const overdue = c.entries.filter((e) => e.overdue).length;
  return (
    <>
      <PageHeader
        title="Платёжный календарь"
        description="Плановые платежи и поступления, регулярные развёрнуты по периодичности. Прогноз остатка — от текущих денег на всех счетах."
        actions={
          <>
            <PeriodPicker from={c.from} to={c.to} />
            {can(ctx, "finance.export") && <Button size="sm" variant="outline" asChild><a href={`/api/v1/export/calendar?from=${c.from}&to=${c.to}&format=xlsx`}><Download /> Excel</a></Button>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Остаток сейчас" value={formatRub(c.startBalance)} />
        <Metric label="Плановые поступления" value={formatRub(inflow)} tone="olive" />
        <Metric label="Плановые платежи" value={formatRub(outflow)} />
        <Metric label="Минимальный прогнозный остаток" value={formatRub(minBal)} tone={minBal < 0 ? "danger" : "default"} hint={gap ? `Кассовый разрыв с ${formatDate(gap.date)}` : overdue ? `Просрочено: ${overdue}` : undefined} />
      </div>
      <Section padded>
        {c.entries.length === 0 ? (
          <EmptyState title="Плановых операций нет" description={<>Добавьте операцию со статусом «Запланировано» в разделе <Link className="underline" href="/finance">Операции</Link>.</>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b"><th className="py-2 text-left font-normal">Дата</th><th className="text-left font-normal">Операция</th><th className="text-left font-normal">Статус</th><th className="text-right font-normal">Сумма</th><th className="text-right font-normal">Прогноз остатка</th></tr>
              </thead>
              <tbody>
                {c.entries.map((e, i) => (
                  <tr key={`${e.txId}-${e.date}-${i}`} className="border-b last:border-0">
                    <td className={cn("num py-2 text-xs", e.overdue && "text-destructive")}>{formatDate(e.date)}{e.overdue && " · просрочено"}</td>
                    <td>{e.description}{e.recurring && <span className="ml-1.5 text-xs text-muted-foreground">(регулярная)</span>}</td>
                    <td><Pill tone={TX_STATUS_TONE[e.status]}>{TX_STATUS_LABELS[e.status]}</Pill></td>
                    <td className={cn("num text-right", e.signed > 0 && "text-olive")}>{formatRub(e.signed, { sign: true })}</td>
                    <td className={cn("num text-right font-medium", e.projectedBalance < 0 && "text-destructive")}>{formatRub(e.projectedBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
