import type { Kopecks } from "../money";

export interface ContributionInput { type: "CASH" | "PROPERTY" | "INTANGIBLE"; purpose: string; amountKop: Kopecks; status: string; valuationAgreed: boolean }
export interface RepaymentInput { amountKop: Kopecks; kind: "PRINCIPAL" | "INTEREST"; status: string }
export interface LoanInput { principalKop: Kopecks; status: string; repayments: RepaymentInput[] }
export interface PayoutInput { type: "DIVIDEND" | "INVESTMENT_RETURN" | "OTHER"; amountKop: Kopecks; status: string }

export interface ParticipantFigures {
  /** Взносы в уставный капитал (проведённые). */
  charterPaid: Kopecks;
  /** Прочие фактические вложения (вклады в имущество, иные). */
  investmentsPaid: Kopecks;
  /** Неденежные вклады без согласованной оценки — не суммируются, только количество. */
  unvaluedNonCash: number;
  contributionsPlanned: Kopecks;
  loansIssued: Kopecks;
  loansRepaid: Kopecks;
  loansOutstanding: Kopecks;
  interestPaid: Kopecks;
  dividendsPaid: Kopecks;
  returnsPaid: Kopecks;
  payoutsPlanned: Kopecks;
}

/**
 * Показатели участника. Уставный капитал, вложения, займы и выплаты считаются раздельно и
 * не смешиваются автоматически (ТЗ §7).
 */
export function participantFigures(contribs: ContributionInput[], loans: LoanInput[], payouts: PayoutInput[]): ParticipantFigures {
  const f: ParticipantFigures = {
    charterPaid: 0, investmentsPaid: 0, unvaluedNonCash: 0, contributionsPlanned: 0,
    loansIssued: 0, loansRepaid: 0, loansOutstanding: 0, interestPaid: 0,
    dividendsPaid: 0, returnsPaid: 0, payoutsPlanned: 0,
  };
  for (const c of contribs) {
    if (c.status === "CANCELLED") continue;
    if (c.type !== "CASH" && !c.valuationAgreed) { f.unvaluedNonCash++; continue; }
    if (c.status === "PLANNED") { f.contributionsPlanned += c.amountKop; continue; }
    if (c.purpose === "CHARTER_CAPITAL") f.charterPaid += c.amountKop;
    else f.investmentsPaid += c.amountKop;
  }
  for (const l of loans) {
    if (l.status !== "ACTIVE" && l.status !== "REPAID") continue;
    f.loansIssued += l.principalKop;
    let repaid = 0;
    for (const r of l.repayments) {
      if (r.status !== "COMPLETED") continue;
      if (r.kind === "PRINCIPAL") repaid += r.amountKop;
      else f.interestPaid += r.amountKop;
    }
    f.loansRepaid += repaid;
    f.loansOutstanding += l.status === "REPAID" ? 0 : Math.max(l.principalKop - repaid, 0);
  }
  for (const p of payouts) {
    if (p.status === "CANCELLED") continue;
    if (p.status === "PLANNED") { f.payoutsPlanned += p.amountKop; continue; }
    if (p.type === "DIVIDEND") f.dividendsPaid += p.amountKop;
    else if (p.type === "INVESTMENT_RETURN") f.returnsPaid += p.amountKop;
  }
  return f;
}

export interface ShareCheck {
  definedCount: number;
  undefinedCount: number;
  totalBp: number;
  complete: boolean;
  message: string;
}

export function checkShares(shares: (number | null)[]): ShareCheck {
  const defined = shares.filter((s): s is number => s !== null);
  const totalBp = defined.reduce((a, b) => a + b, 0);
  const undefinedCount = shares.length - defined.length;
  let message: string;
  if (shares.length === 0) message = "Участники не добавлены";
  else if (undefinedCount > 0) message = `Доли не определены у ${undefinedCount} из ${shares.length} участников`;
  else if (totalBp !== 10000) message = `Сумма долей ${totalBp / 100}% — должна быть 100%`;
  else message = "Доли распределены полностью";
  return { definedCount: defined.length, undefinedCount, totalBp, complete: shares.length > 0 && undefinedCount === 0 && totalBp === 10000, message };
}

export interface Allocation { id: string; weight: number; amountKop: Kopecks }

/**
 * Распределение суммы пропорционально весам методом наибольших остатков —
 * сумма долей в копейках всегда равна исходной. Только расчёт, без проведения платежей.
 */
export function allocate(totalKop: Kopecks, weights: { id: string; weight: number }[]): Allocation[] {
  const positive = weights.filter((w) => w.weight > 0);
  const sumW = positive.reduce((a, b) => a + b.weight, 0);
  if (sumW <= 0 || totalKop <= 0) return weights.map((w) => ({ ...w, amountKop: 0 }));
  const raw = positive.map((w) => {
    const exact = (totalKop * w.weight) / sumW;
    return { id: w.id, weight: w.weight, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = totalKop - raw.reduce((a, b) => a + b.floor, 0);
  const order = [...raw].sort((a, b) => b.rem - a.rem);
  for (const r of order) {
    if (left <= 0) break;
    r.floor += 1;
    left -= 1;
  }
  const map = new Map(raw.map((r) => [r.id, r.floor]));
  return weights.map((w) => ({ id: w.id, weight: w.weight, amountKop: map.get(w.id) ?? 0 }));
}

/** Срок окупаемости в месяцах при постоянной ежемесячной сумме; null, если не окупается. */
export function paybackMonths(investedKop: Kopecks, monthlyReturnKop: Kopecks): number | null {
  if (investedKop <= 0) return 0;
  if (monthlyReturnKop <= 0) return null;
  return Math.ceil(investedKop / monthlyReturnKop);
}

/** График возврата: накопленная сумма по месяцам до полного возврата (не более maxMonths). */
export function returnSchedule(investedKop: Kopecks, monthlyReturnKop: Kopecks, maxMonths = 120) {
  const rows: { month: number; returned: Kopecks; left: Kopecks }[] = [];
  if (monthlyReturnKop <= 0 || investedKop <= 0) return rows;
  let returned = 0;
  for (let m = 1; m <= maxMonths; m++) {
    returned = Math.min(investedKop, returned + monthlyReturnKop);
    rows.push({ month: m, returned, left: investedKop - returned });
    if (returned >= investedKop) break;
  }
  return rows;
}
