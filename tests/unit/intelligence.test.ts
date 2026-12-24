import { describe, expect, it } from "vitest";
import { expiringWithin, ingredientCapacity, intelligenceDemand, surplusRisk } from "@/lib/calc/intelligence";
import { calendarFactor, contextFactors, rfHolidayName, weatherFactor, WEATHER_UNAVAILABLE_NOTE } from "@/lib/calc/weather-season";
import { parseOpenMeteoDaily } from "@/lib/calc/weather-season";

describe("предзаказы на целевую дату", () => {
  it("предзаказы меньше прогноза — не прибавляются (нет двойного учёта)", () => {
    const r = intelligenceDemand({ historicalDemand: 35, bufferPct: 10, contextFactor: 1, preordersQty: 12, onHand: 8 });
    expect(r.adjustedDemand).toBeCloseTo(38.5, 5);
    expect(r.demandToCover).toBeCloseTo(38.5, 5);
    expect(r.recommendedQty).toBe(31); // ceil(38.5 − 8)
    expect(r.preordersDriveDemand).toBe(false);
    expect(r.explanation).toContain("предзаказы на дату 12 шт");
  });

  it("предзаказы больше прогноза — план покрывает их полностью", () => {
    const r = intelligenceDemand({ historicalDemand: 20, bufferPct: 10, contextFactor: 1, preordersQty: 30, onHand: 5 });
    expect(r.demandToCover).toBe(30);
    expect(r.recommendedQty).toBe(25);
    expect(r.preordersDriveDemand).toBe(true);
  });

  it("без предзаказов и контекста 1 совпадает со старой формулой плана", () => {
    const r = intelligenceDemand({ historicalDemand: 27.3, bufferPct: 10, contextFactor: 1, preordersQty: 0, onHand: 4 });
    expect(r.recommendedQty).toBe(Math.max(0, Math.ceil(27.3 * 1.1 - 4)));
  });

  it("контекстный коэффициент меняет спрос, округление вверх", () => {
    const r = intelligenceDemand({ historicalDemand: 10, bufferPct: 0, contextFactor: 0.93, preordersQty: 0, onHand: 0 });
    expect(r.adjustedDemand).toBeCloseTo(9.3, 5);
    expect(r.recommendedQty).toBe(10);
  });

  it("остаток больше спроса — выпечка не нужна", () => {
    expect(intelligenceDemand({ historicalDemand: 10, bufferPct: 10, contextFactor: 1, preordersQty: 0, onHand: 50 }).recommendedQty).toBe(0);
  });
});

describe("сырьё: сколько можно выпустить", () => {
  const recipe = {
    yieldQty: 10,
    ingredients: [
      { itemId: "flour", name: "Мука", unit: "кг", qtyMilli: 5000 }, // 0,5 кг на шт
      { itemId: "butter", name: "Масло", unit: "кг", qtyMilli: 2000 }, // 0,2 кг на шт
    ],
  };

  it("ограничивает по самому дефицитному ингредиенту", () => {
    const stock = new Map([["flour", 10_000], ["butter", 20_000]]); // муки на 20 шт, масла на 100
    const c = ingredientCapacity(recipe, stock, 27);
    expect(c.maxProducibleQty).toBe(20);
    expect(c.ingredientConstraint).toBe(true);
    expect(c.limitingIngredient).toMatchObject({ itemId: "flour", maxUnits: 20, neededMilli: 13_500, shortageMilli: 3_500 });
    expect(c.note).toContain("только на 20 шт");
    expect(c.note).toContain("3,5 кг");
  });

  it("сырья хватает — ограничения нет", () => {
    const c = ingredientCapacity(recipe, new Map([["flour", 100_000], ["butter", 100_000]]), 27);
    expect(c.ingredientConstraint).toBe(false);
    expect(c.limitingIngredient).toBeNull();
  });

  it("нет техкарты или ингредиентов — null без NaN", () => {
    expect(ingredientCapacity(null, new Map(), 10).maxProducibleQty).toBeNull();
    const c = ingredientCapacity({ yieldQty: 1, ingredients: [] }, new Map(), 10);
    expect(c.maxProducibleQty).toBeNull();
    expect(Number.isNaN(c.maxProducibleQty as unknown as number)).toBe(false);
  });

  it("отрицательный остаток считается нулём", () => {
    const c = ingredientCapacity(recipe, new Map([["flour", -500], ["butter", 1000]]), 5);
    expect(c.maxProducibleQty).toBe(0);
  });
});

describe("партии с истекающим сроком", () => {
  const batches = [
    { itemId: "flour", qtyMilli: 5000, expiryDate: "2026-12-25" },
    { itemId: "flour", qtyMilli: 3000, expiryDate: "2026-12-28" },
    { itemId: "flour", qtyMilli: 1000, expiryDate: "2026-12-23" },
    { itemId: "milk", qtyMilli: 2000, expiryDate: "2026-12-26" },
  ];
  it("берёт только окно [сегодня, сегодня+2] и нужные позиции", () => {
    expect(expiringWithin(batches, new Set(["flour"]), "2026-12-24", "2026-12-26")).toEqual({ count: 1, qtyMilli: 5000 });
    expect(expiringWithin(batches, new Set(["flour", "milk"]), "2026-12-24", "2026-12-26")).toEqual({ count: 2, qtyMilli: 7000 });
    expect(expiringWithin(batches, new Set(), "2026-12-24", "2026-12-26")).toEqual({ count: 0, qtyMilli: 0 });
  });
});

describe("риск излишков", () => {
  it("низкий", () => {
    const r = surplusRisk({ writeoffQty14d: 3, soldQty14d: 100, plannedQty: 30, onHand: 5, demandToCover: 35 });
    expect(r.surplusRiskLevel).toBe("low");
  });
  it("средний при 10–20%", () => {
    expect(surplusRisk({ writeoffQty14d: 12, soldQty14d: 100, plannedQty: 30, onHand: 5, demandToCover: 35 }).surplusRiskLevel).toBe("medium");
  });
  it("высокий при ≥ 20%", () => {
    const r = surplusRisk({ writeoffQty14d: 24, soldQty14d: 100, plannedQty: 30, onHand: 5, demandToCover: 35 });
    expect(r.surplusRiskLevel).toBe("high");
    expect(r.surplusRiskNote).toContain("24%");
  });
  it("доля списаний ограничена 0,5", () => {
    expect(surplusRisk({ writeoffQty14d: 500, soldQty14d: 10, plannedQty: 1, onHand: 0, demandToCover: 1 }).writeoffRate).toBe(0.5);
  });
  it("переплан больше чем на 25% поднимает риск до высокого", () => {
    const r = surplusRisk({ writeoffQty14d: 0, soldQty14d: 100, plannedQty: 40, onHand: 10, demandToCover: 35 });
    expect(r.overPlanned).toBe(true);
    expect(r.surplusRiskLevel).toBe("high");
  });
  it("продажи 0 и списания 0 — низкий риск, без NaN", () => {
    const r = surplusRisk({ writeoffQty14d: 0, soldQty14d: 0, plannedQty: 0, onHand: 0, demandToCover: 0 });
    expect(r.writeoffRate).toBe(0);
    expect(r.surplusRiskLevel).toBe("low");
  });
});

describe("календарь РФ и погода", () => {
  it("праздники 2026–2027", () => {
    expect(rfHolidayName("2026-01-03")).toBe("Новогодние каникулы");
    expect(rfHolidayName("2027-05-09")).toBe("День Победы");
    expect(rfHolidayName("2026-12-31")).toBe("Предновогодний день");
    expect(rfHolidayName("2026-12-24")).toBeNull();
    expect(rfHolidayName("2028-01-01")).toBeNull();
  });
  it("обычный будний день = 1, выходной = 1 (учтён днём недели)", () => {
    expect(calendarFactor("2026-12-24").factor).toBe(1); // четверг
    const sat = calendarFactor("2026-12-26");
    expect(sat.kind).toBe("weekend");
    expect(sat.factor).toBe(1);
  });
  it("праздник и предпраздничный день", () => {
    expect(calendarFactor("2027-03-08").kind).toBe("holiday");
    expect(calendarFactor("2027-03-08").factor).toBe(0.95);
    const pre = calendarFactor("2027-02-22");
    expect(pre.kind).toBe("pre_holiday");
    expect(pre.factor).toBe(1.05);
    expect(calendarFactor("2027-02-22", { preHolidayFactor: 1.1 }).factor).toBe(1.1);
  });
  it("погодные правила", () => {
    const base = { date: "2026-12-25", precipitationProbabilityPct: null, tempMaxC: 0 };
    expect(weatherFactor({ ...base, weatherCode: 0, tempMinC: -5, precipitationMm: 0 }).factor).toBe(1.04);
    expect(weatherFactor({ ...base, weatherCode: 61, tempMinC: 2, precipitationMm: 2 }).factor).toBe(0.95);
    expect(weatherFactor({ ...base, weatherCode: 65, tempMinC: 2, precipitationMm: 8 }).factor).toBe(0.93);
    expect(weatherFactor({ ...base, weatherCode: 73, tempMinC: -6, precipitationMm: 3 }).factor).toBe(0.93);
    expect(weatherFactor({ ...base, weatherCode: 3, tempMinC: -18, precipitationMm: 0 }).factor).toBe(0.9);
    expect(weatherFactor({ ...base, weatherCode: 3, tempMinC: -3, precipitationMm: 0 }).factor).toBe(1);
  });
  it("погода недоступна — коэффициент 1 и честная пометка", () => {
    const w = weatherFactor(null);
    expect(w.available).toBe(false);
    expect(w.factor).toBe(1);
    expect(w.note).toBe(WEATHER_UNAVAILABLE_NOTE);
    const c = contextFactors("2026-12-24", null);
    expect(c.combinedFactor).toBe(1);
    expect(c.explanation).toContain(WEATHER_UNAVAILABLE_NOTE);
  });
  it("общий коэффициент = погода × календарь", () => {
    const c = contextFactors("2027-02-22", { date: "2027-02-22", weatherCode: 0, tempMaxC: -2, tempMinC: -6, precipitationMm: 0, precipitationProbabilityPct: 5 });
    expect(c.combinedFactor).toBeCloseTo(1.09, 5); // 1,04 × 1,05
  });
  it("разбор ответа Open-Meteo", () => {
    const days = parseOpenMeteoDaily({ daily: { time: ["2026-12-24"], weather_code: [51], temperature_2m_max: [4.3], temperature_2m_min: [2.4], precipitation_sum: [2.3], precipitation_probability_max: [71] } });
    expect(days).toEqual([{ date: "2026-12-24", weatherCode: 51, tempMaxC: 4.3, tempMinC: 2.4, precipitationMm: 2.3, precipitationProbabilityPct: 71 }]);
    expect(parseOpenMeteoDaily({})).toEqual([]);
  });
});
