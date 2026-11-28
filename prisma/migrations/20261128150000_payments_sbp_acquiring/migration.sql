-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('CARD', 'SBP');

-- CreateEnum
CREATE TYPE "PaymentTxKind" AS ENUM ('PAYMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "PaymentTxStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'ERROR');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'SBP';

-- AlterTable
ALTER TABLE "OrderPayment" ADD COLUMN     "sbpKop" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PosReceipt" ADD COLUMN     "sbpKop" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "OutletPaymentConfig" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "cardProvider" TEXT NOT NULL DEFAULT 'manual',
    "sbpProvider" TEXT NOT NULL DEFAULT 'none',
    "allowManualCard" BOOLEAN NOT NULL DEFAULT true,
    "cardTimeoutSec" INTEGER NOT NULL DEFAULT 90,
    "sbpTimeoutSec" INTEGER NOT NULL DEFAULT 300,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secretsEnc" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestMessage" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutletPaymentConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentTransaction" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "shiftId" TEXT,
    "provider" TEXT NOT NULL,
    "emulated" BOOLEAN NOT NULL DEFAULT false,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "channel" "PaymentChannel" NOT NULL,
    "kind" "PaymentTxKind" NOT NULL DEFAULT 'PAYMENT',
    "status" "PaymentTxStatus" NOT NULL DEFAULT 'PENDING',
    "amountKop" BIGINT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'SALE',
    "parentId" TEXT,
    "receiptId" TEXT,
    "providerTxId" TEXT,
    "rrn" TEXT,
    "authCode" TEXT,
    "maskedPan" TEXT,
    "cardBrand" TEXT,
    "slipText" TEXT,
    "qrPayload" TEXT,
    "message" TEXT,
    "raw" JSONB,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "approvedById" TEXT,
    "expiresAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutletPaymentConfig_outletId_key" ON "OutletPaymentConfig"("outletId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTransaction_clientId_key" ON "PaymentTransaction"("clientId");

-- CreateIndex
CREATE INDEX "PaymentTransaction_outletId_createdAt_idx" ON "PaymentTransaction"("outletId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentTransaction_receiptId_idx" ON "PaymentTransaction"("receiptId");

-- CreateIndex
CREATE INDEX "PaymentTransaction_parentId_idx" ON "PaymentTransaction"("parentId");

-- CreateIndex
CREATE INDEX "PaymentTransaction_status_idx" ON "PaymentTransaction"("status");

-- AddForeignKey
ALTER TABLE "OutletPaymentConfig" ADD CONSTRAINT "OutletPaymentConfig_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "PaymentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PosReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

