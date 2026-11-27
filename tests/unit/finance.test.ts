import { describe, expect, it } from "vitest";
import { accountBalances, breakEvenRevenue, cashFlowByMonth, paymentCalendar, profitAndLoss, receivablesPayables, type TxInput } from "@/lib/calc/finance";

let n = 0;
const tx = (o: Partial<TxInput>): TxInput => ({
  id: o.id ?? `t${++n}`, kind: o.kind ?? "EXPENSE", status: o.status ?? "COMPLETED", amountKop: o.amountKop ?? 100,
  date: o.date ?? "2027-01-15", accountId: o.accountId ?? "acc1", toAccountId: o.toAccountId ?? null,
  categoryGroup: o.categoryGroup ?? null, description: o.description ?? "", recurrence: o.recurrence ?? "NONE", recurrenceUntil: o.recurrenceUntil ?? null, nonCash: o.nonCash,
});

describe("accountBalances", () => {
  it("учитывает начальный остаток, проведённые операции и переводы", () => {
    const b = accountBalances(
      [{ id: "acc1", name: "Р/с", openingBalanceKop: 10_000, openingDate: "2027-01-01" }, { id: "acc2", name: "Касса", openingBalanceKop: 0, openingDate: "2027-01-01" }],
      [
        tx({ kind: "INCOME", amountKop: 5000 }),
        tx({ kind: "EXPENSE", amountKop: 2000 }),
        tx({ kind: "EXPENSE", amountKop: 999, status: "PLANNED" }),
        tx({ kind: "EXPENSE", amountKop: 999, status: "CANCELLED" }),
        tx({ kind: "TRANSFER", amountKop: 3000, toAccountId: "acc2" }),
        tx({ kind: "INCOME", amountKop: 777, date: "2026-12-31" }), // до начала учёта
        tx({ kind: "INCOME", amountKop: 888, date: "2027-02-01" }), // после даты расчёта
      ],
      "2027-01-31",
    );
    expect(b.get("acc1")).toBe(10_000);
    expect(b.get("acc2")).toBe(3000);
  });
});

describe("profitAndLoss", () => {
  it("кассовый P&L без капвложений и финансирования", () => {
    const p = profitAndLoss(
      [
        tx({ kind: "INCOME", amountKop: 100_000, categoryGroup: "REVENUE" }),
        tx({ amountKop: 30_000, categoryGroup: "COGS" }),
        tx({ amountKop: 20_000, categoryGroup: "OPEX" }),
        tx({ amountKop: 25_000, categoryGroup: "PAYROLL" }),
        tx({ amountKop: 5_000, categoryGroup: "TAX" }),
        tx({ amountKop: 300_000_000, categoryGroup: "CAPEX" }),
        tx({ kind: "INCOME", amountKop: 1_000_000, categoryGroup: "FINANCING_IN" }),
        tx({ amountKop: 1_000 }), // без статьи → прочие расходы
        tx({ kind: "INCOME", amountKop: 50_000, categoryGroup: "REVENUE", status: "PLANNED" }),
        tx({ kind: "INCOME", amountKop: 50_000, categoryGroup: "REVENUE", date: "2027-03-01" }),
      ],
      "2027-01-01",
      "2027-01-31",
    );
    expect(p.revenue).toBe(100_000);
    expect(p.grossProfit).toBe(70_000);
    expect(p.operatingProfit).toBe(25_000);
    expect(p.otherExpense).toBe(1_000);
    expect(p.netProfit).toBe(19_000);
    expect(p.grossMargin).toBe(70);
    expect(p.capex).toBe(300_000_000);
    expect(p.financingIn).toBe(1_000_000);
    expect(p.uncategorizedCount).toBe(1);
  });
  it("без выручки маржа не определена", () => {
    const p = profitAndLoss([tx({ categoryGroup: "OPEX" })], "2027-01-01", "2027-12-31");
    expect(p.grossMargin).toBeNull();
    expect(p.hasData).toBe(true);
  });
});

describe("cashFlowByMonth", () => {
  it("разносит по месяцам и разделам", () => {
    const rows = cashFlowByMonth(
      [
        tx({ kind: "INCOME", amountKop: 1000, categoryGroup: "REVENUE", date: "2027-01-10" }),
        tx({ amountKop: 400, categoryGroup: "CAPEX", date: "2027-01-20" }),
        tx({ kind: "INCOME", amountKop: 5000, categoryGroup: "FINANCING_IN", date: "2027-02-01" }),
        tx({ kind: "TRANSFER", amountKop: 9999, toAccountId: "x", date: "2027-02-02" }),
      ],
      "2027-01-01",
      "2027-02-28",
    );
    expect(rows.map((r) => r.period)).toEqual(["2027-01", "2027-02"]);
    expect(rows[0]).toMatchObject({ inflow: 1000, outflow: 400, net: 600, operating: 1000, investing: -400 });
    expect(rows[1]).toMatchObject({ inflow: 5000, financing: 5000 });
  });

  it("неденежное списание входит в P&L, но не в Cash Flow", () => {
    const rows = [
      tx({ kind: "INCOME", amountKop: 10_000, categoryGroup: "REVENUE", date: "2027-01-10" }),
      tx({ amountKop: 2_000, categoryGroup: "OTHER_EXPENSE", date: "2027-01-11", nonCash: true }),
    ];
    const pnl = profitAndLoss(rows, "2027-01-01", "2027-01-31");
    expect(pnl.revenue).toBe(10_000);
    expect(pnl.otherExpense).toBe(2_000);
    expect(pnl.netProfit).toBe(8_000);
    const cf = cashFlowByMonth(rows, "2027-01-01", "2027-01-31");
    expect(cf[0]).toMatchObject({ inflow: 10_000, outflow: 0, net: 10_000 });
  });
});

describe("paymentCalendar", () => {
  it("разворачивает регулярные платежи, отмечает просрочку и считает прогноз остатка", () => {
    const entries = paymentCalendar(
      [
        tx({ id: "rent", amountKop: 1000, status: "PLANNED", date: "2027-01-31", recurrence: "MONTHLY" }),
        tx({ id: "late", amountKop: 50, status: "PLANNED", date: "2026-12-20" }),
        tx({ id: "in", kind: "INCOME", amountKop: 3000, status: "PENDING_APPROVAL", date: "2027-02-10" }),
        tx({ id: "done", amountKop: 1, status: "COMPLETED", date: "2027-02-01" }),
      ],
      "2027-01-01",
      "2027-03-31",
      "2027-01-05",
      2000,
    );
    expect(entries.map((e) => `${e.txId}@${e.date}`)).toEqual(["late@2026-12-20", "rent@2027-01-31", "in@2027-02-10", "rent@2027-02-28", "rent@2027-03-31"]);
    expect(entries[0].overdue).toBe(true);
    expect(entries[1].overdue).toBe(false);
    expect(entries.map((e) => e.projectedBalance)).toEqual([1950, 950, 3950, 2950, 1950]);
  });
  it("receivablesPayables не учитывает регулярные шаблоны", () => {
    expect(receivablesPayables([tx({ status: "PLANNED", amountKop: 10 }), tx({ status: "PLANNED", amountKop: 99, recurrence: "WEEKLY" }), tx({ kind: "INCOME", status: "PLANNED", amountKop: 7 })])).toEqual({ receivable: 7, payable: 10 });
  });
});

describe("breakEvenRevenue", () => {
  it("считает выручку безубыточности", () => {
    expect(breakEvenRevenue(600_000, 60)).toBe(1_000_000);
    expect(breakEvenRevenue(100, 0)).toBeNull();
    expect(breakEvenRevenue(100, 101)).toBeNull();
  });
});
