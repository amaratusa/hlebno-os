-- CreateEnum
CREATE TYPE "WeakSpotStatus" AS ENUM ('ACTIVE', 'MASTERED', 'SKIPPED');

-- AlterTable
ALTER TABLE "CoachGoal" ADD COLUMN     "dedupeKey" TEXT;

-- AlterTable
ALTER TABLE "EarningSettings" ADD COLUMN     "expiryBonusShareBp" INTEGER NOT NULL DEFAULT 2500,
ADD COLUMN     "expiryCategoryDays" JSONB,
ADD COLUMN     "expiryHorizonDays" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "expiryMaxUnitKop" BIGINT NOT NULL DEFAULT 10000,
ADD COLUMN     "expiryMinUnitKop" BIGINT NOT NULL DEFAULT 500,
ADD COLUMN     "goalsExpiry" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "goalsGeneric" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "goalsWeakSpot" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "weakSpotStreak" INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "CoachWeakSpot" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "window" TEXT NOT NULL,
    "status" "WeakSpotStatus" NOT NULL DEFAULT 'ACTIVE',
    "baseline" DOUBLE PRECISION NOT NULL,
    "reference" DOUBLE PRECISION NOT NULL,
    "threshold" DOUBLE PRECISION NOT NULL,
    "startedOn" DATE NOT NULL,
    "masteredOn" DATE,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "tracked" INTEGER NOT NULL DEFAULT 0,
    "best" DOUBLE PRECISION,
    "history" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachWeakSpot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CoachWeakSpot_userId_status_idx" ON "CoachWeakSpot"("userId", "status");

-- CreateIndex
CREATE INDEX "CoachWeakSpot_legalEntityId_idx" ON "CoachWeakSpot"("legalEntityId");

-- Живая цель каждого вида и ключа — одна на кассира и рабочий день.
-- Цели по срокам годности различаются товаром (dedupeKey), остальные виды — без ключа.
DROP INDEX IF EXISTS "CoachGoal_user_date_kind_live";
CREATE UNIQUE INDEX "CoachGoal_user_date_kind_live"
  ON "CoachGoal" ("userId", date, kind, COALESCE("dedupeKey", ''))
  WHERE status IN ('ACTIVE', 'PROPOSED');

-- Одно активное слабое место на кассира.
CREATE UNIQUE INDEX "CoachWeakSpot_user_active"
  ON "CoachWeakSpot" ("userId")
  WHERE status = 'ACTIVE';
