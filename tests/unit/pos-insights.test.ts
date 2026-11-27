import { describe, expect, it } from "vitest";
import { coPurchaseStats, crossSell, dailyTarget, expectedRestOfDay, lowStock, popularNow, pushBeforeClose, upsell, type ProductLite, type SaleLite } from "@/lib/pos/insights";

const P: ProductLite[] = [
  { id: "cr", name: "Круассан", groupId: "g1", groupName: "Выпечка", priceKop: 18000, shelfLifeHours: 24 },
  { id: "cap3", name: "Капучино 300 мл", groupId: "g2", groupName: "Напитки", priceKop: 22000 },
  { id: "cap4", name: "Капучино 400 мл", groupId: "g2", groupName: "Напитки", priceKop: 26000 },
  { id: "bag", name: "Багет", groupId: "g3", groupName: "Хлеб", priceKop: 16000, shelfLifeHours: 24 },
  { id: "rye", name: "Ржаной", groupId: "g3", groupName: "Хлеб", priceKop: 29000, shelfLifeHours: 72 },
  { id: "cookie", name: "Печенье", groupId: "g1", groupName: "Выпечка", priceKop: 89000, isWeighted: true, shelfLifeHours: 720 },
];
// 12:00 МСК в среду
const at = (day: number, h: number) => new Date(Date.UTC(2026, 10, day, h - 3, 10));
const NOW = at(25, 12);

function sales(): SaleLite[] {
  const s: SaleLite[] = [];
  for (let i = 0; i < 10; i++) s.push({ productIds: ["cr", "cap3"], soldAt: at(18, 9), totalKop: 40000 });
  for (let i = 0; i < 2; i++) s.push({ productIds: ["cr"], soldAt: at(18, 9), totalKop: 18000 });
  for (let i = 0; i < 12; i++) s.push({ productIds: ["bag"], soldAt: at(18, 12), totalKop: 16000 });
  for (let i = 0; i < 4; i++) s.push({ productIds: ["rye", "bag"], soldAt: at(22, 12), totalKop: 45000 }); // суббота
  return s;
}

describe("умная касса: совместные покупки", () => {
  it("к круассану предлагает капучино с долей чеков, редкие пары отсекаются", () => {
    const st = coPurchaseStats(sales());
    expect(st.cr[0]).toMatchObject({ productId: "cap3", count: 10 });
    expect(st.cr[0].share).toBeCloseTo(10 / 12, 3);
    expect(st.cr[0].lift).toBeGreaterThan(1);
    const h = crossSell(["cr"], st, P);
    expect(h[0]).toMatchObject({ kind: "cross", productId: "cap3" });
    expect(h[0].reason).toContain("83%");
    expect(coPurchaseStats(sales(), { minCount: 20 })).toEqual({});
    // багет с ржаным — в 4 из 16 чеков с багетом (25%): проходит при пороге 10%, но не при 30%
    expect(coPurchaseStats(sales()).bag?.[0]).toMatchObject({ productId: "rye", count: 4 });
    expect(coPurchaseStats(sales(), { minShare: 0.3 }).bag).toBeUndefined();
  });

  it("товар из чека не предлагается повторно; без статистики — правило «напиток к выпечке»", () => {
    expect(crossSell(["cr", "cap3"], coPurchaseStats(sales()), P).some((h) => h.productId === "cap3")).toBe(false);
    const rule = crossSell(["bag"], {}, P);
    expect(rule[0]).toMatchObject({ productId: "cap3", reason: "Предложите напиток к выпечке" });
    expect(crossSell(["cap3"], {}, P)).toEqual([]);
  });

  it("апсейл на больший объём того же напитка", () => {
    const u = upsell(["cap3"], P);
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ kind: "upsell", productId: "cap4" });
    expect(u[0].reason).toContain("40 ₽");
    expect(upsell(["cap4"], P)).toEqual([]);
  });
});

describe("умная касса: время, витрина, план", () => {
  it("популярное сейчас — по тому же часу и типу дня", () => {
    const pop = popularNow(sales(), NOW, P);
    expect(pop[0].productId).toBe("bag");
    expect(pop.some((h) => h.productId === "rye")).toBe(false); // это было в выходной
    expect(pop[0].reason).toContain("по будням");
  });

  it("продать до закрытия: только свежая выпечка с излишком и только за 3 часа до закрытия", () => {
    const stock = [{ productId: "bag", onHandMilli: 20_000 }, { productId: "rye", onHandMilli: 20_000 }, { productId: "cr", onHandMilli: 1_000 }];
    const expected = new Map([["bag", 5_000]]);
    expect(pushBeforeClose(stock, expected, P, NOW, 21)).toEqual([]);
    const evening = at(25, 19);
    const push = pushBeforeClose(stock, expected, P, evening, 21);
    expect(push).toHaveLength(1);
    expect(push[0]).toMatchObject({ productId: "bag", kind: "push", discountPercent: 30 });
    expect(push[0].reason).toContain("15 шт");
    const rest = expectedRestOfDay([{ productId: "bag", qtyMilli: 3000, soldAt: at(18, 20) }, { productId: "bag", qtyMilli: 3000, soldAt: at(18, 10) }], evening, 21, 1);
    expect(rest.get("bag")).toBe(3000);
  });

  it("заканчивается на витрине", () => {
    const low = lowStock([{ productId: "cr", onHandMilli: 2000 }, { productId: "bag", onHandMilli: 50_000 }, { productId: "rye", onHandMilli: 0 }], new Map([["cr", 3000], ["bag", 3000]]), P);
    expect(low.map((h) => h.title)).toEqual(["Круассан", "Ржаной"]);
    expect(low[1].reason).toContain("Закончился");
  });

  it("план дня: вручную или среднее тех же дней недели +5%", () => {
    expect(dailyTarget([], "2026-11-25", 5_000_000)).toBe(5_000_000);
    const hist = [{ date: "2026-11-18", totalKop: 2_000_000 }, { date: "2026-11-11", totalKop: 3_000_000 }, { date: "2026-11-17", totalKop: 9_000_000 }];
    expect(dailyTarget(hist, "2026-11-25", 0)).toBe(2_625_000);
    expect(dailyTarget([], "2026-11-25", 0)).toBe(0);
  });
});
