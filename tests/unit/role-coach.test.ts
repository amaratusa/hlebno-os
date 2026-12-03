import { describe, expect, it } from "vitest";
import { isLate, lateMinutes, plannedStart, summarizeAttendance } from "@/lib/calc/attendance";
import { aggregate, buildRoleCard, metricDef, resolveNorm, roleTaskDrafts, roleTaskProgress, statusOf, tuneMinShifts, type DayObs } from "@/lib/calc/role-coach";

describe("attendance", () => {
  it("считает опоздание по московскому началу смены", () => {
    expect(plannedStart("2026-12-03", "07:00").toISOString()).toBe("2026-12-03T04:00:00.000Z");
    expect(lateMinutes("2026-12-03", "07:00", "2026-12-03T04:12:00.000Z")).toBe(12);
    expect(lateMinutes("2026-12-03", "07:00", "2026-12-03T03:50:00.000Z")).toBe(0);
    expect(lateMinutes("2026-12-03", "07:00", null)).toBeNull();
    expect(isLate(5)).toBe(false);
    expect(isLate(6)).toBe(true);
  });

  it("сводка: пропуск — не вовремя, будущие и сегодняшние без отметки не считаются", () => {
    const s = summarizeAttendance([
      { date: "2026-12-01", startTime: "07:00", status: "DONE", checkInAt: "2026-12-01T04:02:00Z" },
      { date: "2026-12-02", startTime: "07:00", status: "DONE", checkInAt: "2026-12-02T04:20:00Z" },
      { date: "2026-11-30", startTime: "07:00", status: "ABSENT", checkInAt: null },
      { date: "2026-11-29", startTime: "07:00", status: "PLANNED", checkInAt: null },
      { date: "2026-12-03", startTime: "07:00", status: "PLANNED", checkInAt: null },
      { date: "2026-12-05", startTime: "07:00", status: "PLANNED", checkInAt: null },
    ], "2026-12-03");
    expect(s).toEqual({ counted: 3, onTime: 1, late: 1, absent: 1, unmarked: 1, avgLateMin: 20 });
  });
});

const day = (date: string, m: DayObs["m"]): DayObs => ({ date, m });

describe("role coach norms", () => {
  const def = metricDef("seller.avg_check")!;
  it("стартовая норма, пока база мала; подстройка — с порога; ручная — в приоритете", () => {
    const team = { value: 500, n: 400 };
    expect(resolveNorm(def, { autoTune: true, team, teamShifts: 5, tuneMinShifts: 15 }).source).toBe("start");
    const tuned = resolveNorm(def, { autoTune: true, team, teamShifts: 20, tuneMinShifts: 15 });
    expect(tuned.source).toBe("tuned");
    expect(tuned.value).toBe(520);
    expect(resolveNorm(def, { autoTune: false, team, teamShifts: 20, tuneMinShifts: 15 }).source).toBe("start");
    expect(resolveNorm(def, { manual: 480, autoTune: true, team, teamShifts: 20, tuneMinShifts: 15 })).toMatchObject({ source: "manual", value: 480 });
    expect(resolveNorm(def, { autoTune: true, team, teamShifts: 20, tuneMinShifts: 15, teamPeople: 1 }).source).toBe("start");
    expect(resolveNorm(metricDef("seller.on_time")!, { autoTune: true, team: { value: 70, n: 40 }, teamShifts: 40, tuneMinShifts: 15 })).toMatchObject({ source: "start", value: 95 });
    expect(resolveNorm(metricDef("manager.writeoff")!, { autoTune: true, team: { value: 0.1, n: 40 }, teamShifts: 40, tuneMinShifts: 15 }).value).toBe(0.5);
    expect(tuneMinShifts(30)).toBe(15);
    expect(tuneMinShifts(4)).toBe(10);
  });

  it("проценты агрегируются как Σчисл/Σзнам ×100; «меньше — лучше» оценивается наоборот", () => {
    expect(aggregate(metricDef("seller.attach")!, [day("2026-12-01", { "seller.attach": [3, 10, 10] }), day("2026-12-02", { "seller.attach": [1, 10, 10] })])).toEqual({ value: 20, n: 20 });
    const defect = metricDef("baker.defect")!;
    expect(statusOf(defect, 1.5, 10, 2)).toBe("good");
    expect(statusOf(defect, 6, 10, 2)).toBe("below");
    expect(statusOf(defect, 6, 1, 2)).toBe("nodata");
  });
});

describe("role card", () => {
  const own: DayObs[] = Array.from({ length: 10 }, (_, i) => day(`2026-11-${String(20 + i).padStart(2, "0")}`, {
    "baker.plan": [90, 100, 1], "baker.defect": [1, 100, 1], "baker.clean": [1, 1, 1], "baker.timely": [1, 1, 1], "baker.on_time": [1, 1, 1],
  }));
  it("сравнение с коллегами скрыто, пока не набран порог, и показывается после", () => {
    const base = { role: "BAKER" as const, own, peers: own, periodFrom: "2026-11-06", periodTo: "2026-12-03", manual: {}, autoTune: false, peerMinShifts: 30 };
    const hidden = buildRoleCard({ ...base, roleShifts: 20, peerShifts: 10 });
    expect(hidden.peer.enabled).toBe(false);
    expect(hidden.peer.note).toContain("Накапливаем базу: 20 из 30");
    expect(hidden.metrics.every((m) => m.peer === null)).toBe(true);
    const shown = buildRoleCard({ ...base, roleShifts: 30, peerShifts: 10 });
    expect(shown.peer.enabled).toBe(true);
    expect(shown.metrics.find((m) => m.key === "baker.plan")!.peer).toBe(90);
  });

  it("слабое место становится фокусом и задачей смены — шаг к норме", () => {
    const card = buildRoleCard({ role: "BAKER", own, peers: [], roleShifts: 10, peerShifts: 0, periodFrom: "2026-11-06", periodTo: "2026-12-03", manual: {}, autoTune: false, peerMinShifts: 30 });
    expect(card.startNorms).toBe(true);
    expect(card.focus?.key).toBe("baker.plan");
    expect(card.strengths.length).toBeGreaterThan(0);
    const tasks = roleTaskDrafts(card, { max: 2, rewardKop: 10000 });
    expect(tasks[0].metric).toBe("baker.plan");
    expect(tasks[0].target).toBe(95);
    expect(roleTaskProgress("baker.plan", 95, day("2026-12-03", { "baker.plan": [96, 100, 1] })).done).toBe(true);
    expect(roleTaskProgress("baker.plan", 95, day("2026-12-03", { "baker.plan": [90, 100, 1] })).done).toBe(false);
  });
});
