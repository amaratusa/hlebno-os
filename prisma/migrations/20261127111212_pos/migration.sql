-- CreateEnum
CREATE TYPE "PosShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "FiscalStatus" AS ENUM ('PENDING', 'DONE', 'FAILED', 'NOT_REQUIRED');

-- CreateEnum
CREATE TYPE "PosReceiptType" AS ENUM ('SALE', 'REFUND');

-- CreateEnum
CREATE TYPE "PosReceiptStatus" AS ENUM ('PENDING', 'FISCALIZED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PosCashOpType" AS ENUM ('CASH_IN', 'CASH_OUT');

-- AlterEnum
ALTER TYPE "SaleSource" ADD VALUE 'POS';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "posColor" TEXT,
ADD COLUMN     "posSort" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "posReceiptId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "posPinHash" TEXT;

-- CreateTable
CREATE TABLE "PosShift" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "PosShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "openingCashKop" BIGINT NOT NULL DEFAULT 0,
    "countedCashKop" BIGINT,
    "zReport" JSONB,
    "fiscalShiftNumber" INTEGER,
    "openFiscalStatus" "FiscalStatus" NOT NULL DEFAULT 'PENDING',
    "closeFiscalStatus" "FiscalStatus",
    "fiscalError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReceipt" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "type" "PosReceiptType" NOT NULL DEFAULT 'SALE',
    "status" "PosReceiptStatus" NOT NULL DEFAULT 'PENDING',
    "cashierId" TEXT NOT NULL,
    "approvedById" TEXT,
    "refundOfId" TEXT,
    "saleId" TEXT,
    "soldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subtotalKop" BIGINT NOT NULL,
    "discountKop" BIGINT NOT NULL DEFAULT 0,
    "totalKop" BIGINT NOT NULL,
    "cashKop" BIGINT NOT NULL DEFAULT 0,
    "cardKop" BIGINT NOT NULL DEFAULT 0,
    "tenderedKop" BIGINT NOT NULL DEFAULT 0,
    "changeKop" BIGINT NOT NULL DEFAULT 0,
    "cardRrn" TEXT,
    "cardAuthCode" TEXT,
    "customerContact" TEXT,
    "electronicOnly" BOOLEAN NOT NULL DEFAULT false,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "fiscalMode" TEXT NOT NULL,
    "fiscalTaskId" TEXT,
    "fiscalDocNumber" INTEGER,
    "fiscalSign" TEXT,
    "fiscalReceiptNumber" INTEGER,
    "fiscalShiftNumber" INTEGER,
    "fnNumber" TEXT,
    "kktRegNumber" TEXT,
    "fiscalAt" TIMESTAMP(3),
    "fnsUrl" TEXT,
    "fiscalError" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReceiptLine" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "productId" TEXT,
    "name" TEXT NOT NULL,
    "isWeighted" BOOLEAN NOT NULL DEFAULT false,
    "unit" TEXT NOT NULL DEFAULT 'шт',
    "qtyMilli" INTEGER NOT NULL,
    "priceKop" BIGINT NOT NULL,
    "discountKop" BIGINT NOT NULL DEFAULT 0,
    "amountKop" BIGINT NOT NULL,
    "refundOfLineId" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PosReceiptLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosCashOp" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" "PosCashOpType" NOT NULL,
    "amountKop" BIGINT NOT NULL,
    "reason" TEXT,
    "userId" TEXT NOT NULL,
    "fiscalStatus" "FiscalStatus" NOT NULL DEFAULT 'PENDING',
    "fiscalError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashOp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosShift_outletId_status_idx" ON "PosShift"("outletId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PosShift_outletId_number_key" ON "PosShift"("outletId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PosReceipt_clientId_key" ON "PosReceipt"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "PosReceipt_saleId_key" ON "PosReceipt"("saleId");

-- CreateIndex
CREATE INDEX "PosReceipt_outletId_soldAt_idx" ON "PosReceipt"("outletId", "soldAt");

-- CreateIndex
CREATE INDEX "PosReceipt_status_idx" ON "PosReceipt"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PosReceipt_shiftId_number_key" ON "PosReceipt"("shiftId", "number");

-- CreateIndex
CREATE INDEX "StockMovement_posReceiptId_idx" ON "StockMovement"("posReceiptId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_posReceiptId_fkey" FOREIGN KEY ("posReceiptId") REFERENCES "PosReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_refundOfId_fkey" FOREIGN KEY ("refundOfId") REFERENCES "PosReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceiptLine" ADD CONSTRAINT "PosReceiptLine_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PosReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashOp" ADD CONSTRAINT "PosCashOp_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Одна открытая смена на точку.
CREATE UNIQUE INDEX "PosShift_one_open_per_outlet" ON "PosShift"("outletId") WHERE "status" = 'OPEN';
