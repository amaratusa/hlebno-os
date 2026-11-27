import { addDays, addMonths, monthKey, monthsBetween } from "../dates";
import type { Kopecks } from "../money";

export type TxKind = "INCOME" | "EXPENSE" | "TRANSFER";
export type TxStatus = "PENDING_APPROVAL" | "PLANNED" | "COMPLETED" | "CANCELLED";
export type CategoryGroup =
  | "REVENUE" | "COGS" | "OPEX" | "PAYROLL" | "TAX" | "OTHER_INCOME" | "OTHER_EXPENSE"
  | "CAPEX" | "FINANCING_IN" | "FINANCING_OUT";
export type Recurrence = "NONE" | "WEEKLY" | "MONTHLY" | "QUARTERLY";

export interface TxInput {
  id: string;
  kind: TxKind;
  status: TxStatus;
  amountKop: Kopecks;
  date: string; // YYYY-MM-DD
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  categoryGroup?: CategoryGroup | null;
  categoryName?: string | null;
  description?: string;
  recurrence?: Recurrence;
  recurrenceUntil?: string | null;
  /** Неденежная операция (списание ТМЦ) — в P&L есть, в Cash Flow нет. */
  nonCash?: boolean;
}

export interface AccountInput {
  id: string;
  name: string;
  openingBalanceKop: Kopecks;
  openingDate: string;
}

/** Остатки на счетах на дату: начальный остаток + проведённые операции с даты открытия. */
export function accountBalances(accounts: AccountInput[], txs: TxInput[], asOf: string): Map<string, Kopecks> {
  const balances = new Map<string, Kopecks>();
  const opening = new Map<string, string>();
  for (const a of accounts) {
    balances.set(a.id, a.openingBalanceKop);
    opening.set(a.id, a.openingDate);
  }
  for (const t of txs) {
    if (t.status !== "COMPLETED" || t.date > asOf) continue;
    const fromOpen = opening.get(t.accountId);
    if (fromOpen !== undefined && t.date >= fromOpen) {
      const cur = balances.get(t.accountId)!;
      if (t.kind === "INCOME") balances.set(t.accountId, cur + t.amountKop);
      else balances.set(t.accountId, cur - t.amountKop);
    }
    if (t.kind === "TRANSFER" && t.toAccountId) {
      const toOpen = opening.get(t.toAccountId);
      if (toOpen !== undefined && t.date >= toOpen) {
        balances.set(t.toAccountId, balances.get(t.toAccountId)! + t.amountKop);
      }
    }
  }
  return balances;
}

export type CashFlowSection = "operating" | "investing" | "financing";

export function cashFlowSection(group: CategoryGroup | null | undefined): CashFlowSection {
  if (group === "CAPEX") return "investing";
  if (group === "FINANCING_IN" || group === "FINANCING_OUT") return "financing";
  return "operating";
}

export interface CashFlowRow {
  period: string; // YYYY-MM
  inflow: Kopecks;
  outflow: Kopecks;
  net: Kopecks;
  operating: Kopecks;
  investing: Kopecks;
  financing: Kopecks;
}

/** Движение денежных средств по месяцам. Только проведённые операции, переводы между счетами не учитываются. */
export function cashFlowByMonth(txs: TxInput[], from: string, to: string): CashFlowRow[] {
  const rows = new Map<string, CashFlowRow>();
  for (const p of monthsBetween(from, to)) {
    rows.set(p, { period: p, inflow: 0, outflow: 0, net: 0, operating: 0, investing: 0, financing: 0 });
  }
  for (const t of txs) {
    if (t.status !== "COMPLETED" || t.kind === "TRANSFER" || t.nonCash || t.date < from || t.date > to) continue;
    const row = rows.get(monthKey(t.date));
    if (!row) continue;
    const signed = t.kind === "INCOME" ? t.amountKop : -t.amountKop;
    if (signed >= 0) row.inflow += signed;
    else row.outflow += -signed;
    row.net += signed;
    row[cashFlowSection(t.categoryGroup)] += signed;
  }
  return [...rows.values()];
}

export interface PnL {
  revenue: Kopecks;
  cogs: Kopecks;
  grossProfit: Kopecks;
  opex: Kopecks;
  payroll: Kopecks;
  operatingProfit: Kopecks;
  otherIncome: Kopecks;
  otherExpense: Kopecks;
  tax: Kopecks;
  netProfit: Kopecks;
  grossMargin: number | null;
  operatingMargin: number | null;
  netMargin: number | null;
  /** Операции без категории — попадают в прочие доходы/расходы. */
  uncategorizedCount: number;
  /** Капвложения и финансирование не входят в P&L, показываются справочно. */
  capex: Kopecks;
  financingIn: Kopecks;
  financingOut: Kopecks;
  hasData: boolean;
}

/** Упрощённый управленческий P&L по кассовому методу (по проведённым операциям). */
export function profitAndLoss(txs: TxInput[], from: string, to: string): PnL {
  const r = {
    revenue: 0, cogs: 0, opex: 0, payroll: 0, otherIncome: 0, otherExpense: 0, tax: 0,
    capex: 0, financingIn: 0, financingOut: 0, uncategorizedCount: 0, count: 0,
  };
  for (const t of txs) {
    if (t.status !== "COMPLETED" || t.kind === "TRANSFER" || t.date < from || t.date > to) continue;
    r.count++;
    const a = t.amountKop;
    const sign = t.kind === "INCOME" ? 1 : -1;
    switch (t.categoryGroup) {
      case "REVENUE": r.revenue += sign * a; break;
      case "COGS": r.cogs += -sign * a; break;
      case "OPEX": r.opex += -sign * a; break;
      case "PAYROLL": r.payroll += -sign * a; break;
      case "TAX": r.tax += -sign * a; break;
      case "OTHER_INCOME": r.otherIncome += sign * a; break;
      case "OTHER_EXPENSE": r.otherExpense += -sign * a; break;
      case "CAPEX": r.capex += -sign * a; break;
      case "FINANCING_IN": r.financingIn += sign * a; break;
      case "FINANCING_OUT": r.financingOut += -sign * a; break;
      default:
        r.uncategorizedCount++;
        if (t.kind === "INCOME") r.otherIncome += a;
        else r.otherExpense += a;
    }
  }
  const grossProfit = r.revenue - r.cogs;
  const operatingProfit = grossProfit - r.opex - r.payroll;
  const netProfit = operatingProfit + r.otherIncome - r.otherExpense - r.tax;
  const m = (x: number) => (r.revenue > 0 ? Math.round((x / r.revenue) * 1000) / 10 : null);
  return {
    revenue: r.revenue, cogs: r.cogs, grossProfit, opex: r.opex, payroll: r.payroll, operatingProfit,
    otherIncome: r.otherIncome, otherExpense: r.otherExpense, tax: r.tax, netProfit,
    grossMargin: m(grossProfit), operatingMargin: m(operatingProfit), netMargin: m(netProfit),
    uncategorizedCount: r.uncategorizedCount, capex: r.capex, financingIn: r.financingIn,
    financingOut: r.financingOut, hasData: r.count > 0,
  };
}

export interface CalendarEntry {
  txId: string;
  date: string;
  kind: TxKind;
  status: TxStatus;
  amountKop: Kopecks;
  signed: Kopecks;
  description: string;
  recurring: boolean;
  overdue: boolean;
  projectedBalance: Kopecks;
}

function nextOccurrence(date: string, rec: Recurrence, n: number, anchorDay: number): string {
  if (rec === "WEEKLY") return addDays(date, 7 * n);
  if (rec === "MONTHLY") return addMonths(date, n, anchorDay);
  if (rec === "QUARTERLY") return addMonths(date, 3 * n, anchorDay);
  return date;
}

/**
 * Платёжный календарь: запланированные и ожидающие согласования операции в окне [from, to],
 * регулярные разворачиваются по периодичности. Просроченные (до from) неоплаченные разовые операции
 * включаются с отметкой «просрочено». Прогноз остатка считается от startBalance.
 */
export function paymentCalendar(txs: TxInput[], from: string, to: string, today: string, startBalance: Kopecks): CalendarEntry[] {
  const out: Omit<CalendarEntry, "projectedBalance">[] = [];
  for (const t of txs) {
    if (t.status !== "PLANNED" && t.status !== "PENDING_APPROVAL") continue;
    if (t.kind === "TRANSFER") continue;
    const signed = t.kind === "INCOME" ? t.amountKop : -t.amountKop;
    const rec = t.recurrence ?? "NONE";
    const base = { txId: t.id, kind: t.kind, status: t.status, amountKop: t.amountKop, signed, description: t.description ?? "" };
    if (rec === "NONE") {
      if (t.date > to) continue;
      out.push({ ...base, date: t.date, recurring: false, overdue: t.date < today });
      continue;
    }
    const anchorDay = Number(t.date.slice(8, 10));
    const until = t.recurrenceUntil && t.recurrenceUntil < to ? t.recurrenceUntil : to;
    for (let n = 0; n < 1000; n++) {
      const d = nextOccurrence(t.date, rec, n, anchorDay);
      if (d > until) break;
      if (d < from) continue;
      out.push({ ...base, date: d, recurring: true, overdue: d < today });
    }
  }
  out.sort((a, b) => (a.date === b.date ? a.signed - b.signed : a.date < b.date ? -1 : 1));
  let bal = startBalance;
  return out.map((e) => {
    bal += e.signed;
    return { ...e, projectedBalance: bal };
  });
}

/** Ожидаемые поступления (дебиторка) и платежи (кредиторка) по незавершённым плановым операциям. */
export function receivablesPayables(txs: TxInput[]): { receivable: Kopecks; payable: Kopecks } {
  let receivable = 0, payable = 0;
  for (const t of txs) {
    if (t.status !== "PLANNED" && t.status !== "PENDING_APPROVAL") continue;
    if ((t.recurrence ?? "NONE") !== "NONE") continue;
    if (t.kind === "INCOME") receivable += t.amountKop;
    else if (t.kind === "EXPENSE") payable += t.amountKop;
  }
  return { receivable, payable };
}

/**
 * Точка безубыточности: выручка, при которой маржинальный доход покрывает постоянные расходы.
 * marginPercent — доля маржинального дохода в выручке (0–100).
 */
export function breakEvenRevenue(fixedCostsKop: Kopecks, marginPercent: number): Kopecks | null {
  if (!(marginPercent > 0 && marginPercent <= 100) || fixedCostsKop < 0) return null;
  return Math.ceil((fixedCostsKop * 100) / marginPercent);
}
