import { describe, expect, it } from "vitest";
import { bakeRecommendation, forecastHorizon, weekdayMsk, weekdaySeasonalAverage } from "@/lib/calc/forecast";

describe("прогноз по дню недели", () => {
  it("28.11.2026 — суббота", () => {
    expect(weekdayMsk("2026-11-28")).toBe(5);
    expect(weekdayMsk("2026-11-23")).toBe(0);
  });

  it("среднее только по тому же дню недели, без самой целевой даты", () => {
    const series = [
      { date: "2026-10-31", value: 8_000_00 },
      { date: "2026-11-07", value: 12_000_00 },
      { date: "2026-11-14", value: 10_000_00 },
      { date: "2026-11-21", value: 10_000_00 },
      { date: "2026-11-22", value: 99_000_00 }, // воскресенье — не должно войти
      { date: "2026-11-28", value: 1_000_00 }, // сама суббота — не входит
    ];
    const r = weekdaySeasonalAverage(series, "2026-11-28", 8);
    expect(r.weekday).toBe(5);
    expect(r.samples).toBe(4);
    expect(r.forecast).toBe(10_000_00);
  });

  it("горизонт — следующие дни после сегодня", () => {
    const series = [
      { date: "2026-11-22", value: 20_000_00 }, // вс
      { date: "2026-11-15", value: 20_000_00 },
    ];
    const days = forecastHorizon(series, "2026-11-28", 2, 8);
    expect(days.map((d) => d.date)).toEqual(["2026-11-29", "2026-11-30"]);
    expect(days[0].weekdayLabel).toBe("вс");
    expect(days[0].forecast).toBe(20_000_00);
    expect(days[0].samples).toBe(2);
  });

  it("рекомендация выпечки: прогноз плюс списания минус остаток", () => {
    const rec = bakeRecommendation({
      key: "bread",
      name: "Чиабатта",
      byDate: [
        { date: "2026-11-22", qty: 40 },
        { date: "2026-11-15", qty: 40 },
      ],
      onHand: 8,
      writeoffQty14d: 8,
      soldQty14d: 80,
    }, "2026-11-29", 8);
    // вс: прогноз 40, списания 10%, 40*1.1-8 = 36
    expect(rec.forecastQty).toBe(40);
    expect(rec.recommendQty).toBe(36);
    expect(rec.reason).toMatch(/40 шт/);
    expect(rec.reason).toMatch(/остаток 8/);
    expect(rec.reason).toMatch(/выпечь 36/);
  });
});
