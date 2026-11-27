-- CreateEnum
CREATE TYPE "WriteOffReason" AS ENUM ('SPOILAGE', 'DEFECT', 'EXPIRED', 'STAFF_MEALS', 'TASTING', 'OTHER');

-- CreateEnum
CREATE TYPE "WriteOffStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PosFinanceMode" AS ENUM ('SHIFT', 'DAY');

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "writeOffActId" TEXT;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "nonCash" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "sourceId" TEXT;

-- CreateTable
CREATE TABLE "WriteOffAct" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "outletId" TEXT,
    "reason" "WriteOffReason" NOT NULL,
    "comment" TEXT,
    "status" "WriteOffStatus" NOT NULL DEFAULT 'DRAFT',
    "totalCostKop" BIGINT NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "postedById" TEXT,
    "postedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "financeTxId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WriteOffAct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WriteOffActLine" (
    "id" TEXT NOT NULL,
    "actId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'шт',
    "unitCostKop" BIGINT NOT NULL DEFAULT 0,
    "amountKop" BIGINT NOT NULL DEFAULT 0,
    "comment" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "WriteOffActLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosFinanceSettings" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "mode" "PosFinanceMode" NOT NULL DEFAULT 'SHIFT',
    "cashAccountId" TEXT NOT NULL,
    "cardAccountId" TEXT NOT NULL,
    "safeAccountId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosFinanceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WriteOffAct_financeTxId_key" ON "WriteOffAct"("financeTxId");

-- CreateIndex
CREATE INDEX "WriteOffAct_warehouseId_date_idx" ON "WriteOffAct"("warehouseId", "date");

-- CreateIndex
CREATE INDEX "WriteOffAct_legalEntityId_status_idx" ON "WriteOffAct"("legalEntityId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WriteOffAct_legalEntityId_number_key" ON "WriteOffAct"("legalEntityId", "number");

-- CreateIndex
CREATE INDEX "WriteOffActLine_actId_idx" ON "WriteOffActLine"("actId");

-- CreateIndex
CREATE UNIQUE INDEX "PosFinanceSettings_outletId_key" ON "PosFinanceSettings"("outletId");

-- CreateIndex
CREATE INDEX "PosFinanceSettings_legalEntityId_idx" ON "PosFinanceSettings"("legalEntityId");

-- CreateIndex
CREATE INDEX "StockMovement_writeOffActId_idx" ON "StockMovement"("writeOffActId");

-- CreateIndex
CREATE INDEX "Transaction_source_sourceId_idx" ON "Transaction"("source", "sourceId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_writeOffActId_fkey" FOREIGN KEY ("writeOffActId") REFERENCES "WriteOffAct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_legalEntityId_fkey" FOREIGN KEY ("legalEntityId") REFERENCES "LegalEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_postedById_fkey" FOREIGN KEY ("postedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffAct" ADD CONSTRAINT "WriteOffAct_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffActLine" ADD CONSTRAINT "WriteOffActLine_actId_fkey" FOREIGN KEY ("actId") REFERENCES "WriteOffAct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WriteOffActLine" ADD CONSTRAINT "WriteOffActLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StockItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosFinanceSettings" ADD CONSTRAINT "PosFinanceSettings_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosFinanceSettings" ADD CONSTRAINT "PosFinanceSettings_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosFinanceSettings" ADD CONSTRAINT "PosFinanceSettings_cardAccountId_fkey" FOREIGN KEY ("cardAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosFinanceSettings" ADD CONSTRAINT "PosFinanceSettings_safeAccountId_fkey" FOREIGN KEY ("safeAccountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
