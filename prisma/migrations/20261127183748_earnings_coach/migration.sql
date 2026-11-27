-- CreateEnum
CREATE TYPE "PayMode" AS ENUM ('MONTHLY', 'SHIFT');

-- CreateEnum
CREATE TYPE "EarningKind" AS ENUM ('NORM', 'NORM_TIER', 'GOAL', 'TASK', 'METRIC', 'PENALTY', 'ADJUST');

-- CreateEnum
CREATE TYPE "EarningStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CoachGoalStatus" AS ENUM ('PROPOSED', 'ACTIVE', 'DISABLED', 'ACHIEVED', 'MISSED');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'APPROVED');

-- AlterTable
ALTER TABLE "WorkTask" ADD COLUMN     "metricKey" TEXT,
ADD COLUMN     "rewardDecidedAt" TIMESTAMP(3),
ADD COLUMN     "rewardDecidedById" TEXT,
ADD COLUMN     "rewardKop" BIGINT,
ADD COLUMN     "rewardStatus" "EarningStatus";

-- CreateTable
CREATE TABLE "EarningSettings" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "monthlyBudgetKop" BIGINT NOT NULL DEFAULT 3000000,
    "outletBudgets" JSONB,
    "minBonusKop" BIGINT NOT NULL DEFAULT 5000,
    "maxBonusKop" BIGINT NOT NULL DEFAULT 100000,
    "normUpliftBp" INTEGER NOT NULL DEFAULT 500,
    "defaultNormKop" BIGINT NOT NULL DEFAULT 3500000,
    "goalsPerShift" INTEGER NOT NULL DEFAULT 3,
    "goalRewardKop" BIGINT NOT NULL DEFAULT 15000,
    "autoActivateGoals" BOOLEAN NOT NULL DEFAULT true,
    "coachEnabled" BOOLEAN NOT NULL DEFAULT true,
    "metricRewards" JSONB,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EarningSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EarningProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT,
    "payMode" "PayMode" NOT NULL DEFAULT 'SHIFT',
    "baseKop" BIGINT NOT NULL DEFAULT 0,
    "plannedShifts" INTEGER,
    "normEnabled" BOOLEAN NOT NULL DEFAULT true,
    "normBonusKop" BIGINT NOT NULL DEFAULT 40000,
    "tierPctBp" INTEGER NOT NULL DEFAULT 2000,
    "tierBonusKop" BIGINT NOT NULL DEFAULT 20000,
    "normOverrideKop" BIGINT,
    "coachEnabled" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "coachSummary" JSONB,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EarningProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashierShiftStat" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "posShiftId" TEXT,
    "date" DATE NOT NULL,
    "revenueKop" BIGINT NOT NULL,
    "receipts" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "normKop" BIGINT,
    "recap" JSONB,
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashierShiftStat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EarningEntry" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT,
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" "EarningKind" NOT NULL,
    "amountKop" BIGINT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "EarningStatus" NOT NULL DEFAULT 'CONFIRMED',
    "sourceType" TEXT,
    "sourceId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EarningEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachGoal" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "rewardKop" BIGINT NOT NULL,
    "status" "CoachGoalStatus" NOT NULL DEFAULT 'ACTIVE',
    "source" TEXT NOT NULL DEFAULT 'COACH',
    "reason" TEXT,
    "progress" JSONB,
    "editedById" TEXT,
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachGoal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSheet" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT',
    "lines" JSONB NOT NULL,
    "totalKop" BIGINT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollSheet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EarningSettings_legalEntityId_key" ON "EarningSettings"("legalEntityId");

-- CreateIndex
CREATE UNIQUE INDEX "EarningProfile_userId_key" ON "EarningProfile"("userId");

-- CreateIndex
CREATE INDEX "EarningProfile_legalEntityId_idx" ON "EarningProfile"("legalEntityId");

-- CreateIndex
CREATE UNIQUE INDEX "CashierShiftStat_key_key" ON "CashierShiftStat"("key");

-- CreateIndex
CREATE INDEX "CashierShiftStat_userId_date_idx" ON "CashierShiftStat"("userId", "date");

-- CreateIndex
CREATE INDEX "CashierShiftStat_outletId_date_idx" ON "CashierShiftStat"("outletId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "EarningEntry_key_key" ON "EarningEntry"("key");

-- CreateIndex
CREATE INDEX "EarningEntry_userId_month_idx" ON "EarningEntry"("userId", "month");

-- CreateIndex
CREATE INDEX "EarningEntry_legalEntityId_month_idx" ON "EarningEntry"("legalEntityId", "month");

-- CreateIndex
CREATE INDEX "CoachGoal_userId_date_idx" ON "CoachGoal"("userId", "date");

-- CreateIndex
CREATE INDEX "CoachGoal_legalEntityId_date_idx" ON "CoachGoal"("legalEntityId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollSheet_legalEntityId_month_key" ON "PayrollSheet"("legalEntityId", "month");
