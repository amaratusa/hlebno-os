import { assertFreshFactor } from "../auth/privileged-policy";
import { assertPerm, type AuthCtx } from "../auth/context";
import { badRequest } from "../errors";
import type { TableDoc } from "../export";
import { budgetExportRows } from "./opening";
import { calendar, defaultPeriod, financeReport, listTransactions } from "./finance";
import {
  BUDGET_ITEM_STATUS_LABELS, CATEGORY_GROUP_LABELS, FUNDING_SOURCE_LABELS, PAYMENT_STATUS_LABELS, TX_KIND_LABELS, TX_STATUS_LABELS,
} from "@/lib/labels";
import { formatDate, formatMonth } from "@/lib/dates";
import { formatRub } from "@/lib/money";
import { warningText } from "@/lib/calc/budget";

export type ExportKind = "transactions" | "budget" | "pnl" | "cashflow" | "calendar";

export async function buildExport(ctx: AuthCtx, kind: ExportKind, q: URLSearchParams): Promise<{ doc: TableDoc; fileName: string }> {
  if (kind === "budget") {
    assertPerm(ctx, "opening.view");
    assertFreshFactor(ctx);
    const projectId = q.get("projectId");
    if (!projectId) throw badRequest("Не указан проект");
    const data = await budgetExportRows(ctx, projectId);
    const s = data.summary;
    return {
      fileName: `Смета ${new Date().toISOString().slice(0, 10)}`,
      doc: {
        title: data.title,
        subtitle: `План ${formatRub(s.planned)} · Факт ${formatRub(s.fact)} · Оплачено (подтверждено) ${formatRub(s.paid)} · Остаток к оплате ${formatRub(s.remaining)}`,
        columns: [
          { key: "category", header: "Категория", width: 16 },
          { key: "name", header: "Наименование", width: 26 },
          { key: "quantity", header: "Кол-во", type: "number", width: 6 },
          { key: "planned", header: "План", type: "money" },
          { key: "fact", header: "Факт", type: "money" },
          { key: "paid", header: "Оплачено", type: "money" },
          { key: "remaining", header: "Остаток", type: "money" },
          { key: "paymentStatus", header: "Оплата", width: 12 },
          { key: "status", header: "Статус", width: 10 },
          { key: "supplier", header: "Поставщик", width: 14 },
          { key: "fundingSource", header: "Источник", width: 14 },
          { key: "dueDate", header: "Срок", type: "date" },
        ],
        rows: data.rows.map((r) => ({
          ...r,
          paymentStatus: PAYMENT_STATUS_LABELS[r.paymentStatus],
          status: BUDGET_ITEM_STATUS_LABELS[r.status as keyof typeof BUDGET_ITEM_STATUS_LABELS],
          fundingSource: FUNDING_SOURCE_LABELS[r.fundingSource as keyof typeof FUNDING_SOURCE_LABELS],
        })),
        totals: { category: "Итого", planned: s.planned, fact: s.fact, paid: s.paid, remaining: s.remaining },
        notes: [
          "Факт — сумма по документу, если указана; иначе подтверждённые оплаты. Неподтверждённые оплаты в факт не входят.",
          ...s.warnings.map((w) => "⚠ " + warningText(w, (k) => formatRub(k))),
        ],
      },
    };
  }

  assertPerm(ctx, "finance.export");
  assertFreshFactor(ctx);
  const { from, to } = defaultPeriod(q.get("from") ?? undefined, q.get("to") ?? undefined);
  const period = `Период: ${formatDate(from)} — ${formatDate(to)}`;

  if (kind === "transactions") {
    const rows = await listTransactions(ctx, { from, to, outletId: q.get("outletId") ?? undefined, status: q.get("status") ?? undefined });
    let income = 0, expense = 0;
    for (const t of rows) if (t.status === "COMPLETED") { if (t.kind === "INCOME") income += t.amountKop; else if (t.kind === "EXPENSE") expense += t.amountKop; }
    return {
      fileName: `Операции ${from}_${to}`,
      doc: {
        title: "Финансовые операции",
        subtitle: period,
        columns: [
          { key: "date", header: "Дата", type: "date" },
          { key: "kind", header: "Тип", width: 10 },
          { key: "status", header: "Статус", width: 12 },
          { key: "description", header: "Описание", width: 30 },
          { key: "category", header: "Категория", width: 16 },
          { key: "account", header: "Счёт", width: 14 },
          { key: "counterparty", header: "Контрагент", width: 16 },
          { key: "amount", header: "Сумма", type: "money" },
        ],
        rows: rows.map((t) => ({
          date: t.date, kind: TX_KIND_LABELS[t.kind], status: TX_STATUS_LABELS[t.status], description: t.description,
          category: t.category?.name ?? "", account: t.account.name + (t.toAccount ? ` → ${t.toAccount.name}` : ""),
          counterparty: t.counterparty ?? t.supplier?.name ?? "", amount: t.kind === "EXPENSE" ? -t.amountKop : t.amountKop,
        })),
        notes: [`Проведено поступлений: ${formatRub(income)}; расходов: ${formatRub(expense)}.`],
      },
    };
  }

  const report = await financeReport(ctx, { from, to, outletId: q.get("outletId") ?? undefined });
  if (kind === "pnl") {
    const p = report.pnl;
    const line = (name: string, v: number, m?: number | null) => ({ name, amount: v, margin: m ?? null });
    return {
      fileName: `P&L ${from}_${to}`,
      doc: {
        title: "Отчёт о прибылях и убытках (управленческий)",
        subtitle: period + " · кассовый метод, по проведённым операциям",
        columns: [{ key: "name", header: "Показатель", width: 40 }, { key: "amount", header: "Сумма", type: "money", width: 18 }, { key: "margin", header: "% выручки", type: "percent", width: 12 }],
        rows: [
          line(CATEGORY_GROUP_LABELS.REVENUE, p.revenue), line(CATEGORY_GROUP_LABELS.COGS, -p.cogs), line("Валовая прибыль", p.grossProfit, p.grossMargin),
          line(CATEGORY_GROUP_LABELS.OPEX, -p.opex), line(CATEGORY_GROUP_LABELS.PAYROLL, -p.payroll), line("Операционная прибыль", p.operatingProfit, p.operatingMargin),
          line(CATEGORY_GROUP_LABELS.OTHER_INCOME, p.otherIncome), line(CATEGORY_GROUP_LABELS.OTHER_EXPENSE, -p.otherExpense), line(CATEGORY_GROUP_LABELS.TAX, -p.tax),
          line("Чистая прибыль", p.netProfit, p.netMargin),
        ],
        notes: [
          `Справочно, не входит в P&L: капвложения ${formatRub(p.capex)}, финансирование получено ${formatRub(p.financingIn)}, выплачено ${formatRub(p.financingOut)}.`,
          p.uncategorizedCount ? `Операций без категории: ${p.uncategorizedCount} (учтены в прочих доходах/расходах).` : "",
          "Отчёт не заменяет регламентированный бухгалтерский учёт.",
        ].filter(Boolean),
      },
    };
  }
  if (kind === "cashflow") {
    return {
      fileName: `Cash Flow ${from}_${to}`,
      doc: {
        title: "Движение денежных средств",
        subtitle: period,
        columns: [
          { key: "period", header: "Месяц", width: 12 }, { key: "inflow", header: "Поступления", type: "money" }, { key: "outflow", header: "Выплаты", type: "money" },
          { key: "operating", header: "Операционный", type: "money" }, { key: "investing", header: "Инвестиционный", type: "money" },
          { key: "financing", header: "Финансовый", type: "money" }, { key: "net", header: "Чистый поток", type: "money" },
        ],
        rows: report.cashFlow.map((r) => ({ ...r, period: formatMonth(r.period) })),
        totals: report.cashFlow.reduce(
          (a, r) => ({ ...a, inflow: Number(a.inflow) + r.inflow, outflow: Number(a.outflow) + r.outflow, operating: Number(a.operating) + r.operating, investing: Number(a.investing) + r.investing, financing: Number(a.financing) + r.financing, net: Number(a.net) + r.net }),
          { period: "Итого", inflow: 0, outflow: 0, operating: 0, investing: 0, financing: 0, net: 0 } as Record<string, string | number>,
        ),
      },
    };
  }
  if (kind === "calendar") {
    const cal = await calendar(ctx, { from: q.get("from") ?? undefined, to: q.get("to") ?? undefined });
    return {
      fileName: `Платёжный календарь ${cal.from}_${cal.to}`,
      doc: {
        title: "Платёжный календарь",
        subtitle: `${formatDate(cal.from)} — ${formatDate(cal.to)} · остаток на начало ${formatRub(cal.startBalance)}`,
        columns: [
          { key: "date", header: "Дата", type: "date" }, { key: "description", header: "Описание", width: 34 }, { key: "status", header: "Статус", width: 14 },
          { key: "amount", header: "Сумма", type: "money" }, { key: "balance", header: "Прогноз остатка", type: "money" },
        ],
        rows: cal.entries.map((e) => ({ date: e.date, description: e.description + (e.recurring ? " (регулярный)" : "") + (e.overdue ? " — просрочено" : ""), status: TX_STATUS_LABELS[e.status], amount: e.signed, balance: e.projectedBalance })),
      },
    };
  }
  throw badRequest("Неизвестный тип экспорта");
}
