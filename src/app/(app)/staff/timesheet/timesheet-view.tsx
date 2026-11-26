"use client";

import { ClipboardList } from "lucide-react";
import { EmptyState, PageHeader, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { PeriodPicker } from "@/components/kit/period-picker";
import { ExportMenu } from "@/components/kit/export-menu";
import { formatRub } from "@/lib/money";
import { PAY_TYPE_LABELS } from "@/lib/labels";

interface Row { employeeId: string; fullName: string; position: string; planned: number; done: number; absent: number; minutes: number; plannedMinutes: number; accrualKop: number | null; payType: keyof typeof PAY_TYPE_LABELS }
const h = (m: number) => (m / 60).toLocaleString("ru-RU", { maximumFractionDigits: 1 });

export function TimesheetView({ rows, period, canPay }: { rows: Row[]; period: { from: string; to: string }; canPay: boolean }) {
  const total = rows.reduce((s, r) => s + (r.accrualKop ?? 0), 0);
  return (
    <>
      <PageHeader
        title="Табель"
        description={`Фактически отработанные смены за период.${canPay ? ` Начисления — оценка по ставкам (без налогов и удержаний): ${formatRub(total)}.` : ""} Оклад начисляет бухгалтерия — здесь не считается.`}
        actions={<><PeriodPicker from={period.from} to={period.to} /><ExportMenu kind="timesheet" params={period} /></>}
      />
      <Section>
        <DataTable
          rows={rows.map((r) => ({ ...r, id: r.employeeId }))}
          empty={<EmptyState icon={<ClipboardList />} title="Смен за период нет" description="Составьте график во вкладке «График смен» и отмечайте отработанные смены." />}
          columns={[
            { key: "n", header: "Сотрудник", sort: (r) => r.fullName, cell: (r) => <div><div className="font-medium">{r.fullName}</div><div className="text-xs text-muted-foreground">{r.position} · {PAY_TYPE_LABELS[r.payType]}</div></div> },
            { key: "done", header: "Отработано смен", align: "right", sort: (r) => r.done, cell: (r) => <span className="num">{r.done}</span> },
            { key: "hours", header: "Часы", align: "right", sort: (r) => r.minutes, cell: (r) => <span className="num">{h(r.minutes)}</span> },
            { key: "plan", header: "Ещё в плане", align: "right", hideSm: true, cell: (r) => <span className="num text-muted-foreground">{r.planned} ({h(r.plannedMinutes)} ч)</span> },
            { key: "abs", header: "Неявки", align: "right", hideSm: true, cell: (r) => <span className={r.absent ? "num text-destructive" : "num text-muted-foreground"}>{r.absent}</span> },
            ...(canPay ? [{ key: "acc", header: "Начислено", align: "right" as const, sort: (r: Row) => r.accrualKop, cell: (r: Row) => <span className="num">{r.accrualKop === null ? "—" : formatRub(r.accrualKop)}</span> }] : []),
          ]}
        />
      </Section>
    </>
  );
}
