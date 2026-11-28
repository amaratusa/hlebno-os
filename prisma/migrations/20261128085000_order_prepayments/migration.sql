-- CreateEnum
CREATE TYPE "OrderPaymentKind" AS ENUM ('PREPAYMENT', 'SETTLEMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "PosPayKind" AS ENUM ('SALE', 'PREPAYMENT', 'SETTLEMENT', 'PREPAY_REFUND');

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'PARTIAL';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "assembledAt" TIMESTAMP(3),
ADD COLUMN     "assembledById" TEXT,
ADD COLUMN     "orderedTotalKop" BIGINT,
ADD COLUMN     "prepaidKop" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "settledAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "OrderLine" ADD COLUMN     "packedQtyMilli" INTEGER;

-- AlterTable
ALTER TABLE "DeliveryZone" ADD COLUMN     "freeFromKop" BIGINT;

-- AlterTable
ALTER TABLE "PosReceipt" ADD COLUMN     "orderId" TEXT,
ADD COLUMN     "payKind" "PosPayKind" NOT NULL DEFAULT 'SALE',
ADD COLUMN     "prepaidOffsetKop" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "prepayMethod" TEXT;

-- CreateTable
CREATE TABLE "OrderPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" "OrderPaymentKind" NOT NULL,
    "amountKop" BIGINT NOT NULL,
    "cashKop" BIGINT NOT NULL DEFAULT 0,
    "cardKop" BIGINT NOT NULL DEFAULT 0,
    "offsetKop" BIGINT NOT NULL DEFAULT 0,
    "receiptId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderPayment_receiptId_key" ON "OrderPayment"("receiptId");

-- CreateIndex
CREATE INDEX "OrderPayment_orderId_idx" ON "OrderPayment"("orderId");

-- CreateIndex
CREATE INDEX "OrderPayment_shiftId_idx" ON "OrderPayment"("shiftId");

-- CreateIndex
CREATE INDEX "PosReceipt_orderId_idx" ON "PosReceipt"("orderId");

-- AddForeignKey
ALTER TABLE "OrderPayment" ADD CONSTRAINT "OrderPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPayment" ADD CONSTRAINT "OrderPayment_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PosReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

