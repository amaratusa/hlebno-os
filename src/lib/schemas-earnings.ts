import { z } from "zod";
import { kop, reqText } from "./schemas";

export const earningSettingsSchema = z.object({
  monthlyBudgetKop: kop,
  outletBudgets: z.record(z.string().max(40), kop).nullish(),
  minBonusKop: kop,
  maxBonusKop: kop,
  normUpliftBp: z.number().int().min(0).max(3000),
  defaultNormKop: kop.min(100, "Норма должна быть больше нуля"),
  goalsPerShift: z.number().int().min(1).max(3),
  goalRewardKop: kop,
  autoActivateGoals: z.boolean(),
  coachEnabled: z.boolean(),
  goalsWeakSpot: z.boolean(),
  goalsExpiry: z.boolean(),
  goalsGeneric: z.boolean(),
  expiryHorizonDays: z.number().int().min(0).max(60),
  expiryCategoryDays: z.record(z.string().max(80), z.number().int().min(0).max(60)).nullish(),
  expiryBonusShareBp: z.number().int().min(0).max(6000),
  expiryMinUnitKop: kop,
  expiryMaxUnitKop: kop,
  weakSpotStreak: z.number().int().min(1).max(10),
  metricRewards: z.array(z.object({ key: z.string().max(60), rewardKop: kop, enabled: z.boolean() })).max(50).nullish(),
}).partial().refine((v) => v.minBonusKop === undefined || v.maxBonusKop === undefined || v.minBonusKop <= v.maxBonusKop, { message: "Минимальный бонус больше максимального", path: ["minBonusKop"] });

export const earningProfileSchema = z.object({
  payMode: z.enum(["MONTHLY", "SHIFT"]),
  baseKop: kop,
  plannedShifts: z.number().int().min(0).max(31).nullish(),
  outletId: z.string().max(40).nullish(),
  normEnabled: z.boolean(),
  normBonusKop: kop,
  tierPctBp: z.number().int().min(0).max(10_000),
  tierBonusKop: kop,
  normOverrideKop: kop.nullish(),
  coachEnabled: z.boolean(),
  active: z.boolean(),
}).partial();

export const coachGoalPatchSchema = z.object({
  status: z.enum(["ACTIVE", "DISABLED", "PROPOSED"]).optional(),
  rewardKop: kop.optional(),
  target: z.number().int().min(1).max(100_000_000).optional(),
  title: reqText(200).optional(),
});

export const adjustmentSchema = z.object({
  kind: z.enum(["PENALTY", "ADJUST"]),
  amountKop: kop.min(100, "Сумма от 1 ₽"),
  title: reqText(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const taskRewardDecisionSchema = z.object({ approve: z.boolean(), comment: z.string().trim().max(300).optional() });
