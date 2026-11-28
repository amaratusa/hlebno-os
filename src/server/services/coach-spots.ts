import { db } from "../db";
import { parseDateOnly, toDateOnly } from "@/lib/dates";
import type { ShiftStat } from "@/lib/calc/earnings";
import { evaluateSpot, masteryThreshold, nextSpot, SPOT_PATIENCE, spotKey, type SpotCandidate, type SpotMetric } from "@/lib/calc/weakspots";
import type { Prisma } from "@/generated/prisma/client";

type Client = Prisma.TransactionClient | typeof db;
export type SpotRow = Awaited<ReturnType<typeof db.coachWeakSpot.findMany>>[number];

export interface FocusResult {
  /** Активное слабое место кассира (после пересчёта по сменам) и его сегодняшний расчёт. */
  active: SpotRow | null;
  candidate: SpotCandidate | null;
  past: SpotRow[];
}

/**
 * Ведёт слабое место кассира по сменам: обновляет серию, при N сменах подряд на уровне порога отмечает «подтянуто»
 * и берёт следующее по деньгам. Идемпотентно: повторный вызов в тот же день ничего лишнего не создаёт.
 */
export async function resolveFocus(client: Client, a: {
  legalEntityId: string; outletId: string; userId: string; today: string; own: ShiftStat[]; candidates: SpotCandidate[]; streakNeeded: number; enabled: boolean;
}): Promise<FocusResult> {
  const rows = await client.coachWeakSpot.findMany({ where: { userId: a.userId }, orderBy: { createdAt: "asc" } });
  if (!a.enabled) return { active: rows.find((r) => r.status === "ACTIVE") ?? null, candidate: null, past: rows.filter((r) => r.status !== "ACTIVE") };
  let active = rows.find((r) => r.status === "ACTIVE") ?? null;
  const todayD = parseDateOnly(a.today);
  const past = rows.filter((r) => r !== active);
  if (active) {
    const state = { metric: active.metric, window: active.window, baseline: active.baseline, reference: active.reference, threshold: active.threshold, startedOn: toDateOnly(active.startedOn)! };
    const pr = evaluateSpot(state, a.own, a.streakNeeded);
    const stillWeak = a.candidates.some((c) => c.key === spotKey(active!.metric, active!.window));
    // Разрыв с коллегами закрылся сам — слабое место подтянуто.
    const status = pr.mastered || (!stillWeak && pr.tracked >= 1) ? "MASTERED" as const : pr.tracked >= SPOT_PATIENCE ? "SKIPPED" as const : "ACTIVE" as const;
    const data = { streak: pr.streak, tracked: pr.tracked, best: pr.best, history: pr.history as never, status, masteredOn: status === "MASTERED" ? parseDateOnly(pr.masteredOn ?? a.today) : null };
    const changed = status !== "ACTIVE" || active.streak !== pr.streak || active.tracked !== pr.tracked || active.best !== pr.best;
    const next = changed ? await client.coachWeakSpot.update({ where: { id: active.id }, data }) : active;
    if (status !== "ACTIVE") { past.push(next); active = null; } else active = next;
  }
  if (!active) {
    const pick = nextSpot(a.candidates, past.map((p) => ({ key: spotKey(p.metric, p.window), status: p.status, at: toDateOnly(p.masteredOn ?? p.updatedAt)! })), a.today);
    if (pick) {
      try {
        active = await client.coachWeakSpot.create({
          data: {
            legalEntityId: a.legalEntityId, outletId: a.outletId, userId: a.userId, metric: pick.metric, window: pick.window, baseline: pick.mine, reference: pick.peer,
            threshold: masteryThreshold(pick.metric as SpotMetric, pick.mine, pick.peer), startedOn: todayD,
          },
        });
      } catch (e) {
        if ((e as { code?: string }).code !== "P2002") throw e;
        active = await client.coachWeakSpot.findFirst({ where: { userId: a.userId, status: "ACTIVE" } });
      }
    }
  }
  const candidate = active ? a.candidates.find((c) => c.key === spotKey(active!.metric, active!.window)) ?? null : null;
  return { active, candidate, past };
}
