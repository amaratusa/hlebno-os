import { describe, expect, it } from "vitest";
import type { ShiftStat, WindowQuality } from "@/lib/calc/earnings";
import {
  SPOT_META, evaluateSpot, formatSpot, masteryThreshold, nextSpot, spotGoalDraft, spotGoalProgress, spotValue, stepTarget, weakSpotCandidates,
  type SpotCandidate,
} from "@/lib/calc/weakspots";

const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });

/** Утреннее окно смены: n чеков, items позиций, attach% допродаж к напиткам. */
function morning(userId: string, date: string, o: { n?: number; items?: number; attach?: number; rev?: number; ret?: number; disc?: number } = {}): ShiftStat {
  const n = o.n ?? 40;
  const drinkN = Math.min(30, n);
  const q: WindowQuality = {
    n, items: Math.round(n * (o.items ?? 1.5)), rev: Math.round(n * (o.rev ?? 25_000)), gross: Math.round(n * (o.rev ?? 25_000)), disc: Math.round(n * (o.disc ?? 0)),
    ret: o.ret ?? 0, canc: 0, hrs: 4, drinkN, attN: Math.round(drinkN * (o.attach ?? 0.5)), tcRev: Math.round(n * 8_000),
  };
  return { userId, outletId: "o1", date, revenueKop: q.rev, receipts: n, data: { hours: {}, categories: {}, products: {}, q: { morning: q } } };
}

const c: SpotCandidate = { key: "ATTACH:morning", metric: "ATTACH", window: "morning", scope: "all", mine: 0.2, peer: 0.6, ceiling: 0.7, target: 0.4, effectKop: 30_000, rewardKop: 15_000, nOwn: 200, nPeer: 600, weekdayDrop: null };
const TODAY = "2026-11-28";
const range = days("2026-10-10", 12);
const own = (o: Parameters<typeof morning>[2]) => range.map((d) => morning("anna", d, o));
const peers = (o: Parameters<typeof morning>[2]) => range.flatMap((d) => [morning("marina", d, o), morning("oleg", d, o)]);
const base = { date: TODAY, minBonusKop: 5_000, maxBonusKop: 30_000 };

describe("слабые места: ранжирование", () => {
  it("находит разрыв по допродажам утром и считает деньги", () => {
    const c = weakSpotCandidates({ ...base, own: own({ attach: 0.2 }), peers: peers({ attach: 0.6 }) });
    const a = c.find((x) => x.metric === "ATTACH" && x.window === "morning");
    expect(a).toBeTruthy();
    expect(a!.mine).toBeCloseTo(0.2, 2);
    expect(a!.peer).toBeCloseTo(0.6, 2);
    expect(a!.effectKop).toBeGreaterThan(10_000);
  });

  it("ранжирует по ожидаемому эффекту: больший разрыв и поток — выше", () => {
    const c = weakSpotCandidates({ ...base, own: own({ attach: 0.2, items: 1.2 }), peers: peers({ attach: 0.6, items: 1.3 }) });
    for (let i = 1; i < c.length; i++) expect(c[i - 1].effectKop).toBeGreaterThanOrEqual(c[i].effectKop);
    expect(c[0].metric).toBe("ATTACH");
  });

  it("если кассир не хуже коллег — слабых мест нет", () => {
    expect(weakSpotCandidates({ ...base, own: own({}), peers: peers({}) })).toEqual([]);
  });

  it("мало чеков — не сравниваем", () => {
    const few = [morning("anna", range[0], { n: 5, attach: 0.1 }), morning("anna", range[1], { n: 5, attach: 0.1 })];
    expect(weakSpotCandidates({ ...base, own: few, peers: peers({ attach: 0.6 }) })).toEqual([]);
  });

  it("возвраты: «меньше — лучше», разрыв считается в обратную сторону", () => {
    const c = weakSpotCandidates({ ...base, own: own({ n: 60, ret: 6 }), peers: peers({ n: 60, ret: 1 }) });
    const r = c.find((x) => x.metric === "RETURNS");
    expect(r).toBeTruthy();
    expect(r!.target).toBeLessThan(r!.mine);
    expect(r!.target).toBeGreaterThanOrEqual(r!.ceiling - 1e-9);
  });

  it("смены в день цели и позже не учитываются", () => {
    const future = [...own({ attach: 0.6 }), ...days(TODAY, 5).map((d) => morning("anna", d, { attach: 0.1 }))];
    const c = weakSpotCandidates({ ...base, own: future, peers: peers({ attach: 0.6 }) });
    expect(c.find((x) => x.metric === "ATTACH")).toBeUndefined();
  });

  it("анонимно: кандидат не содержит имён коллег", () => {
    const c = weakSpotCandidates({ ...base, own: own({ attach: 0.2 }), peers: peers({ attach: 0.6 }) });
    expect(JSON.stringify(c)).not.toMatch(/marina|oleg/);
  });
});

describe("слабые места: реалистичный шаг", () => {
  it("рост: половина разрыва, но не выше потолка и не ниже одного шага", () => {
    expect(stepTarget("ATTACH", 0.2, 0.6, 0.7)).toBeCloseTo(0.4, 2);
    expect(stepTarget("ATTACH", 0.2, 0.6, 0.3)).toBeCloseTo(0.3, 2);
    const t = stepTarget("ITEMS", 1.3, 1.35, 2)!;
    expect(t).toBeGreaterThan(1.3);
  });

  it("цель никогда не выше p75 коллег; если даже минимальный шаг выше потолка — цели нет", () => {
    expect(stepTarget("AVG_CHECK", 200, 400, 230)).toBeLessThanOrEqual(230);
    expect(stepTarget("AVG_CHECK", 200, 400, 202)).toBeNull();
  });

  it("«меньше — лучше»: цель ниже текущего и не ниже потолка", () => {
    const t = stepTarget("RETURNS", 0.1, 0.02, 0.03)!;
    expect(t).toBeLessThan(0.1);
    expect(t).toBeGreaterThanOrEqual(0.03 - 1e-9);
    expect(stepTarget("RETURNS", 0.1, 0.02, 0.099)).toBeNull();
  });

  it("кандидат: цель в пределах p75 смен коллег", () => {
    // коллеги: разброс допродаж по сменам 0.5–0.7
    const spread = range.flatMap((d, i) => [morning("marina", d, { attach: 0.5 + (i % 5) * 0.05 }), morning("oleg", d, { attach: 0.5 + ((i + 2) % 5) * 0.05 })]);
    const c = weakSpotCandidates({ ...base, own: own({ attach: 0.1 }), peers: spread }).find((x) => x.metric === "ATTACH")!;
    expect(c.target).toBeLessThanOrEqual(c.ceiling + 1e-9);
    expect(c.target).toBeGreaterThan(c.mine);
    expect(c.rewardKop).toBeGreaterThanOrEqual(base.minBonusKop);
    expect(c.rewardKop).toBeLessThanOrEqual(base.maxBonusKop);
  });
});

describe("слабые места: цель и пояснение", () => {

  it("формулировка с целью и «почему» со своими и чужими числами", () => {
    const d = spotGoalDraft(c, 0);
    expect(d.kind).toBe("WEAK_SPOT");
    expect(d.title).toContain("Утром");
    expect(d.title).toContain("40%");
    expect(d.reason).toContain("20%");
    expect(d.reason).toContain("60%");
    expect(d.rewardKop).toBe(15_000);
  });

  it("прогресс по чекам смены; без достаточного числа наблюдений цель не засчитывается", () => {
    const d = spotGoalDraft(c, 0);
    const ok = spotGoalProgress(d.params as never, { q: morning("a", "2026-11-28", { attach: 0.5 }).data.q });
    expect(ok.done).toBe(true);
    const low = spotGoalProgress(d.params as never, { q: morning("a", "2026-11-28", { attach: 0.2 }).data.q });
    expect(low.done).toBe(false);
    const thin = spotGoalProgress({ ...(d.params as object), minBase: 50 } as never, { q: morning("a", "2026-11-28", { attach: 0.9 }).data.q });
    expect(thin.done).toBe(false);
  });

  it("значения форматируются по-русски", () => {
    expect(formatSpot("ATTACH", 0.4)).toBe("40%");
    expect(formatSpot("ITEMS", 1.4)).toBe("1,4");
    expect(spotValue("ATTACH", [morning("a", "2026-10-10", { attach: 0.5 })], "morning")!.value).toBeCloseTo(0.5, 2);
  });
});

describe("слабые места: прогресс по сменам", () => {
  const state = { metric: "ATTACH", window: "morning", baseline: 0.2, reference: 0.6, threshold: masteryThreshold("ATTACH", 0.2, 0.6), startedOn: "2026-11-01" };

  it("порог: 60% пути от своего уровня к коллегам", () => {
    expect(state.threshold).toBeCloseTo(0.44, 2);
  });

  it("N смен подряд на уровне порога — подтянуто; сбой обнуляет серию", () => {
    const good = (d: string) => morning("anna", d, { attach: 0.5 });
    const bad = (d: string) => morning("anna", d, { attach: 0.2 });
    const mix = [good("2026-11-02"), good("2026-11-03"), bad("2026-11-04"), good("2026-11-05"), good("2026-11-06")];
    const r1 = evaluateSpot(state, mix, 3);
    expect(r1.mastered).toBe(false);
    expect(r1.streak).toBe(2);
    expect(r1.tracked).toBe(5);
    const r2 = evaluateSpot(state, [...mix, good("2026-11-07")], 3);
    expect(r2.mastered).toBe(true);
    expect(r2.masteredOn).toBe("2026-11-07");
  });

  it("смены до старта не считаются", () => {
    const r = evaluateSpot(state, [morning("anna", "2026-10-30", { attach: 0.9 })], 1);
    expect(r.tracked).toBe(0);
    expect(r.mastered).toBe(false);
  });

  it("следующее слабое место: подтянутое и пропущенное недавно блокируются", () => {
    const mk = (key: string, metric: SpotCandidate["metric"], effect: number): SpotCandidate => ({ ...c, key, metric, effectKop: effect });
    const list = [mk("ATTACH:morning", "ATTACH", 30_000), mk("ITEMS:morning", "ITEMS", 20_000), mk("AVG_CHECK:morning", "AVG_CHECK", 10_000)];
    expect(nextSpot(list, [], TODAY)!.key).toBe("ATTACH:morning");
    expect(nextSpot(list, [{ key: "ATTACH:morning", status: "MASTERED", at: "2026-11-20" }], TODAY)!.key).toBe("ITEMS:morning");
    // мастерство старше 30 дней не блокирует
    expect(nextSpot(list, [{ key: "ATTACH:morning", status: "MASTERED", at: "2026-10-01" }], TODAY)!.key).toBe("ATTACH:morning");
    expect(nextSpot(list, [{ key: "ATTACH:morning", status: "MASTERED", at: "2026-11-20" }, { key: "ITEMS:morning", status: "SKIPPED", at: "2026-11-20" }], TODAY)!.key).toBe("AVG_CHECK:morning");
  });

  it("метаданные: у каждого показателя шаг и минимумы заданы", () => {
    for (const m of Object.values(SPOT_META)) { expect(m.step).toBeGreaterThan(0); expect(m.minPeers).toBeGreaterThanOrEqual(m.minOwn); }
  });
});
