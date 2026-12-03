-- Коуч по должностям и отметка прихода/ухода. Только добавления.
-- CreateEnum
DO $$ BEGIN CREATE TYPE "RoleTaskStatus" AS ENUM ('ACTIVE', 'ACHIEVED', 'MISSED', 'DISABLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "checkInAt" TIMESTAMP(3);
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "checkOutAt" TIMESTAMP(3);
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "checkInSource" TEXT;
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "checkInById" TEXT;

-- AlterTable
ALTER TABLE "EarningSettings" ADD COLUMN IF NOT EXISTS "roleNorms" JSONB;
ALTER TABLE "EarningSettings" ADD COLUMN IF NOT EXISTS "roleAutoTune" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "EarningSettings" ADD COLUMN IF NOT EXISTS "peerMinShifts" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "EarningSettings" ADD COLUMN IF NOT EXISTS "roleTasksEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE IF NOT EXISTS "RoleCoachTask" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "metric" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "rewardKop" BIGINT NOT NULL DEFAULT 0,
    "status" "RoleTaskStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT,
    "progress" JSONB,
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RoleCoachTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RoleCoachTask_legalEntityId_date_idx" ON "RoleCoachTask"("legalEntityId", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "RoleCoachTask_userId_date_metric_key" ON "RoleCoachTask"("userId", "date", "metric");
