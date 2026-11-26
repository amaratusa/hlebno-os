import { describe, expect, it } from "vitest";
import { costRecipe, marginBp, markupBp, priceForMargin, scaleIngredients } from "@/lib/calc/recipe";
import { balances, purchaseNeed, weightedCost } from "@/lib/calc/stock";
import { abc, enoughForAbc, mskParts, summarize, xyz } from "@/lib/calc/sales";
import { accrual, shiftMinutes } from "@/lib/calc/payroll";
import { budgetVsActual, managementBalance } from "@/lib/calc/plan";
import { parseSalesTable, paymentOf } from "@/lib/sales-import";
import { movingAverageForecast } from "@/server/services/ops/analytics";
import { hit, resetRateLimits } from "@/server/rate-limit";

describe("техкарта", () => {
  const base = {
    yieldQty: 10, lossBp: null, packagingCostKop: null, directCostKop: null, targetMarginBp: null,
    ingredients: [
      { itemId: "f", name: "Мука", unit: "кг", qtyMilli: 1000, role: "FLOUR" as const, unitCostKop: 5000 },
      { itemId: "w", name: "Вода", unit: "л", qtyMilli: 700, role: "WATER" as const, unitCostKop: 0 },
      { itemId: "s", name: "Соль", unit: "кг", qtyMilli: 20, role: "OTHER" as const, unitCostKop: null },
    ],
  };
  it("пекарские проценты и гидратация", () => {
    const c = costRecipe(base);
    expect(c.hydrationBp).toBe(7000);
    expect(c.ingredients[0].bakersBp).toBe(10000);
    expect(c.ingredients[2].bakersBp).toBe(200);
    expect(c.doughMilli).toBe(1720);
  });
  it("позиции без цены отмечаются, себестоимость считается по известным", () => {
    const c = costRecipe(base);
    expect(c.missingPrices).toEqual(["Соль"]);
    expect(c.rawCostKop).toBe(5000);
    expect(c.unitCostKop).toBe(500);
  });
  it("технологические потери увеличивают себестоимость единицы", () => {
    expect(costRecipe({ ...base, lossBp: 2000 }).unitCostKop).toBe(625);
  });
  it("цена по целевой марже, маржа и наценка", () => {
    expect(priceForMargin(600, 4000)).toBe(1000);
    expect(priceForMargin(600, 10000)).toBeNull();
    expect(marginBp(1000, 600)).toBe(4000);
    expect(markupBp(1000, 600)).toBe(6667);
    expect(marginBp(0, 10)).toBeNull();
  });
  it("масштабирование рецептуры", () => {
    expect(scaleIngredients(base, 25)[0].qtyMilli).toBe(2500);
  });
});

describe("склад", () => {
  it("остатки с перемещениями и корректировками", () => {
    const b = balances([
      { type: "RECEIPT", warehouseId: "A", toWarehouseId: null, itemId: "x", qtyMilli: 1000 },
      { type: "TRANSFER", warehouseId: "A", toWarehouseId: "B", itemId: "x", qtyMilli: 300 },
      { type: "WRITE_OFF", warehouseId: "B", toWarehouseId: null, itemId: "x", qtyMilli: 100 },
      { type: "ADJUSTMENT", warehouseId: "A", toWarehouseId: null, itemId: "x", qtyMilli: -50 },
    ]);
    expect(b.get("A:x")).toBe(650);
    expect(b.get("B:x")).toBe(200);
  });
  it("средневзвешенная цена и потребность в закупке", () => {
    expect(weightedCost([{ qtyMilli: 1000, unitCostKop: 100 }, { qtyMilli: 3000, unitCostKop: 200 }, { qtyMilli: 5000, unitCostKop: null }])).toBe(175);
    expect(weightedCost([])).toBeNull();
    expect(purchaseNeed({ onHandMilli: 500, minMilli: 1000, plannedUseMilli: 2000, onOrderMilli: 1000 })).toBe(1500);
    expect(purchaseNeed({ onHandMilli: 5000, minMilli: 1000, plannedUseMilli: 0, onOrderMilli: 0 })).toBe(0);
  });
});

describe("продажи", () => {
  it("сводка: возвраты, средний чек, часы по Москве", () => {
    const s = summarize([
      { outletId: "o", soldAt: "2026-11-20T06:30:00Z", totalKop: 1000, discountKop: 100, paymentMethod: "CARD", isReturn: false, lines: [{ productId: "p", name: "Хлеб", category: null, qtyMilli: 1000, amountKop: 1000, costKop: 400 }] },
      { outletId: "o", soldAt: "2026-11-20T07:30:00Z", totalKop: 3000, discountKop: 0, paymentMethod: "CASH", isReturn: false, lines: [{ productId: "p", name: "Хлеб", category: null, qtyMilli: 3000, amountKop: 3000, costKop: 1200 }] },
      { outletId: "o", soldAt: "2026-11-20T08:00:00Z", totalKop: 1000, discountKop: 0, paymentMethod: "CARD", isReturn: true, lines: [{ productId: "p", name: "Хлеб", category: null, qtyMilli: 1000, amountKop: 1000, costKop: 400 }] },
    ]);
    expect(s.revenueKop).toBe(4000);
    expect(s.netKop).toBe(3000);
    expect(s.checks).toBe(2);
    expect(s.avgCheckKop).toBe(2000);
    expect(s.byHour[9]).toBe(1000);
    expect(s.grossProfitKop).toBe(3000 - 1200);
    expect(mskParts("2026-11-23T21:30:00Z").weekday).toBe(1);
  });
  it("ABC и XYZ", () => {
    const c = abc([{ key: "a", amountKop: 800 }, { key: "b", amountKop: 150 }, { key: "c", amountKop: 50 }]);
    expect([c.get("a"), c.get("b"), c.get("c")]).toEqual(["A", "B", "C"]);
    expect(xyz([10, 10, 10, 10])).toBe("X");
    expect(xyz([10, 30, 5, 20])).toBe("Z");
    expect(xyz([10, 10])).toBeNull();
    expect(enoughForAbc(29, 60)).toBe(false);
  });
  it("разбор отчёта кассы: объединение строк чека, возвраты, способы оплаты", () => {
    const r = parseSalesTable([
      ["Отчёт о продажах"],
      ["Дата", "Время", "Номер чека", "Наименование", "Кол-во", "Сумма", "Тип оплаты"],
      ["20.11.2026", "09:10", "1", "Хлеб", "2", "300,00", "Безналичные"],
      ["20.11.2026", "09:10", "1", "Кофе", "1", "200", "Безналичные"],
      ["20.11.2026", "11:00", "2", "Хлеб", "1", "-150", "Наличные"],
      ["кривая дата", "", "3", "Хлеб", "1", "100", ""],
    ]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0].totalKop).toBe(50_000);
    expect(r.rows[0].lines).toHaveLength(2);
    expect(r.rows[0].paymentMethod).toBe("CARD");
    expect(r.rows[1].isReturn).toBe(true);
    expect(r.rows[1].soldAt).toBe("2026-11-20T08:00:00.000Z");
    expect(r.errors).toHaveLength(1);
    expect(paymentOf("Наличные")).toBe("CASH");
    expect(paymentOf("СБП")).toBe("ONLINE");
  });
});

describe("табель, бюджет, баланс, прогноз", () => {
  it("часы смены, ночная смена, начисления", () => {
    expect(shiftMinutes("08:00", "17:00", 60)).toBe(480);
    expect(shiftMinutes("22:00", "06:00")).toBe(480);
    expect(accrual({ payType: "HOURLY", rateKop: 30000, minutes: 90, shifts: 1 })).toBe(45000);
    expect(accrual({ payType: "SHIFT", rateKop: 250000, minutes: 0, shifts: 3 })).toBe(750000);
    expect(accrual({ payType: "MONTHLY", rateKop: 1, minutes: 0, shifts: 0 })).toBeNull();
  });
  it("план-факт: перерасход и внеплановые статьи", () => {
    const r = budgetVsActual(
      [{ categoryId: "rent", categoryName: "Аренда", kind: "EXPENSE", plannedKop: 1000 }, { categoryId: "rev", categoryName: "Выручка", kind: "INCOME", plannedKop: 5000 }],
      [
        { id: "1", kind: "EXPENSE", status: "COMPLETED", amountKop: 1200, date: "2026-11-05", accountId: "a", categoryId: "rent" },
        { id: "2", kind: "INCOME", status: "COMPLETED", amountKop: 4000, date: "2026-11-05", accountId: "a", categoryId: "rev" },
        { id: "3", kind: "EXPENSE", status: "PLANNED", amountKop: 999, date: "2026-11-05", accountId: "a", categoryId: "rent" },
        { id: "4", kind: "EXPENSE", status: "COMPLETED", amountKop: 50, date: "2026-11-06", accountId: "a", categoryId: "misc" },
      ],
      "2026-11",
    );
    expect(r.rows[0].over).toBe(true);
    expect(r.rows[0].varianceKop).toBe(-200);
    expect(r.rows[1].completionBp).toBe(8000);
    expect(r.unplanned).toEqual([{ categoryId: "misc", actualKop: 50 }]);
  });
  it("управленческий баланс", () => {
    expect(managementBalance({ cashKop: 100, stockKop: 50, receivableKop: 10, payableKop: 30, participantLoansKop: 20 }).equity).toBe(110);
  });
  it("прогноз — среднее трёх месяцев, при нехватке данных null", () => {
    expect(movingAverageForecast([0, 100, 200, 300])).toBe(200);
    expect(movingAverageForecast([0, 0, 100])).toBeNull();
  });
});

describe("ограничение частоты", () => {
  it("блокирует после лимита и сбрасывается после окна", () => {
    const prev = process.env.RATE_LIMIT;
    process.env.RATE_LIMIT = "on";
    resetRateLimits();
    const l = { limit: 2, windowMs: 1000 };
    expect(hit("k", l, 0)).toBeNull();
    expect(hit("k", l, 10)).toBeNull();
    expect(hit("k", l, 20)).toBe(1);
    expect(hit("k", l, 1001)).toBeNull();
    process.env.RATE_LIMIT = prev;
    resetRateLimits();
  });
});
