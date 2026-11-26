import { describe, expect, it } from "vitest";
import { allocate, checkShares, participantFigures, paybackMonths, returnSchedule } from "@/lib/calc/investments";

describe("participantFigures", () => {
  it("разделяет уставный капитал, вложения, займы и выплаты", () => {
    const f = participantFigures(
      [
        { type: "CASH", purpose: "CHARTER_CAPITAL", amountKop: 1_000_000, status: "COMPLETED", valuationAgreed: false },
        { type: "CASH", purpose: "OTHER_INVESTMENT", amountKop: 5_000, status: "COMPLETED", valuationAgreed: false },
        { type: "CASH", purpose: "OTHER_INVESTMENT", amountKop: 7_000, status: "PLANNED", valuationAgreed: false },
        { type: "PROPERTY", purpose: "PROPERTY_CONTRIBUTION", amountKop: 9_999, status: "COMPLETED", valuationAgreed: false },
      ],
      [{ principalKop: 100_000, status: "ACTIVE", repayments: [{ amountKop: 30_000, kind: "PRINCIPAL", status: "COMPLETED" }, { amountKop: 2_000, kind: "INTEREST", status: "COMPLETED" }, { amountKop: 10_000, kind: "PRINCIPAL", status: "PLANNED" }] }],
      [{ type: "DIVIDEND", amountKop: 500, status: "COMPLETED" }, { type: "INVESTMENT_RETURN", amountKop: 300, status: "PLANNED" }],
    );
    expect(f.charterPaid).toBe(1_000_000);
    expect(f.investmentsPaid).toBe(5_000);
    expect(f.contributionsPlanned).toBe(7_000);
    expect(f.unvaluedNonCash).toBe(1);
    expect(f.loansOutstanding).toBe(70_000);
    expect(f.interestPaid).toBe(2_000);
    expect(f.dividendsPaid).toBe(500);
    expect(f.payoutsPlanned).toBe(300);
  });
  it("плановый заём не создаёт долга", () => {
    expect(participantFigures([], [{ principalKop: 100, status: "PLANNED", repayments: [] }], []).loansOutstanding).toBe(0);
  });
});

describe("checkShares", () => {
  it("не предполагает доли", () => {
    expect(checkShares([]).complete).toBe(false);
    expect(checkShares([5000, null]).message).toMatch(/не определены у 1 из 2/);
    expect(checkShares([5000, 4000]).complete).toBe(false);
    expect(checkShares([5000, 5000]).complete).toBe(true);
  });
});

describe("allocate", () => {
  it("сумма распределения равна исходной (метод наибольших остатков)", () => {
    const a = allocate(100, [{ id: "a", weight: 3333 }, { id: "b", weight: 3333 }, { id: "c", weight: 3334 }]);
    expect(a.reduce((s, x) => s + x.amountKop, 0)).toBe(100);
    expect(a.find((x) => x.id === "c")!.amountKop).toBe(34);
  });
  it("нулевые веса получают 0", () => {
    expect(allocate(100, [{ id: "a", weight: 0 }])).toEqual([{ id: "a", weight: 0, amountKop: 0 }]);
  });
});

describe("окупаемость", () => {
  it("paybackMonths и returnSchedule", () => {
    expect(paybackMonths(300_000_000, 10_000_000)).toBe(30);
    expect(paybackMonths(100, 0)).toBeNull();
    const s = returnSchedule(250, 100);
    expect(s.map((r) => r.left)).toEqual([150, 50, 0]);
  });
});
