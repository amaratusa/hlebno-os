import { describe, expect, it } from "vitest";
import { budgetSummary, itemFigures, type BudgetItemInput } from "@/lib/calc/budget";

const item = (o: Partial<BudgetItemInput>): BudgetItemInput => ({
  id: o.id ?? "i1", name: o.name ?? "Позиция", categoryId: o.categoryId ?? "c1", categoryName: o.categoryName ?? "Категория",
  plannedKop: o.plannedKop ?? 0, actualCostKop: o.actualCostKop ?? null, status: o.status ?? "PLANNED", payments: o.payments ?? [],
});

describe("itemFigures", () => {
  it("плановая позиция без оплат — не оплачена, факт 0, отклонения нет", () => {
    const f = itemFigures(item({ plannedKop: 300_000_000 }));
    expect(f).toMatchObject({ planned: 300_000_000, fact: 0, paid: 0, remaining: 300_000_000, paymentStatus: "UNPAID", overBudget: 0, variance: 0 });
  });
  it("неподтверждённые оплаты не считаются оплаченными", () => {
    const f = itemFigures(item({ plannedKop: 1000, payments: [{ amountKop: 400, confirmed: false }] }));
    expect(f.paid).toBe(0);
    expect(f.unconfirmed).toBe(400);
    expect(f.paymentStatus).toBe("UNPAID");
  });
  it("частичная и полная оплата", () => {
    expect(itemFigures(item({ plannedKop: 1000, payments: [{ amountKop: 400, confirmed: true }] })).paymentStatus).toBe("PARTIAL");
    expect(itemFigures(item({ plannedKop: 1000, payments: [{ amountKop: 1000, confirmed: true }] })).paymentStatus).toBe("PAID");
  });
  it("фактическая стоимость по документу задаёт факт и остаток", () => {
    const f = itemFigures(item({ plannedKop: 1000, actualCostKop: 1200, payments: [{ amountKop: 500, confirmed: true }] }));
    expect(f.fact).toBe(1200);
    expect(f.remaining).toBe(700);
    expect(f.overBudget).toBe(200);
    expect(f.variance).toBe(200);
  });
  it("отменённая позиция — статус «отменено», остаток 0", () => {
    const f = itemFigures(item({ plannedKop: 1000, status: "CANCELLED" }));
    expect(f.paymentStatus).toBe("CANCELLED");
    expect(f.remaining).toBe(0);
  });
});

describe("budgetSummary", () => {
  it("суммирует, исключает отменённые и формирует предупреждения", () => {
    const s = budgetSummary(
      [
        item({ id: "a", name: "Покупка бизнеса", plannedKop: 300_000_000 }),
        item({ id: "b", name: "Печь", categoryId: "c2", categoryName: "Оборудование", plannedKop: 1000, actualCostKop: 1500, payments: [{ amountKop: 1500, confirmed: true }] }),
        item({ id: "c", name: "Миксер", categoryId: "c2", categoryName: "Оборудование", plannedKop: 1000, payments: [{ amountKop: 1200, confirmed: true }] }),
        item({ id: "d", name: "Отменено", plannedKop: 999_999, status: "CANCELLED" }),
      ],
      300_001_000,
    );
    expect(s.itemCount).toBe(3);
    expect(s.planned).toBe(300_002_000);
    expect(s.paid).toBe(2700);
    expect(s.fact).toBe(2700);
    expect(s.limitLeft).toBe(-1000);
    const types = s.warnings.map((w) => w.type);
    expect(types).toContain("ITEM_OVER_PLAN");
    expect(types).toContain("CATEGORY_OVER_PLAN");
    expect(types).toContain("PLAN_OVER_LIMIT");
    expect(types).toContain("PAID_OVER_DUE");
    expect(types).not.toContain("FACT_OVER_LIMIT");
  });
  it("пустая смета — без процентов и предупреждений", () => {
    const s = budgetSummary([], null);
    expect(s.paidPercent).toBeNull();
    expect(s.warnings).toEqual([]);
  });
});
