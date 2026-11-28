-- CreateEnum
CREATE TYPE "WriteOffMode" AS ENUM ('FINISHED_STOCK', 'TECH_CARD');

-- AlterEnum
ALTER TYPE "MovementType" ADD VALUE 'SALE_CONSUMPTION';
ALTER TYPE "MovementType" ADD VALUE 'SALE_RETURN';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "writeOffMode" "WriteOffMode" NOT NULL DEFAULT 'FINISHED_STOCK';

-- AlterTable
ALTER TABLE "StockItem" ADD COLUMN     "semiRecipeFamilyId" TEXT;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "posReceiptLineId" TEXT;

-- CreateIndex
CREATE INDEX "StockMovement_posReceiptLineId_idx" ON "StockMovement"("posReceiptLineId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_posReceiptLineId_fkey" FOREIGN KEY ("posReceiptLineId") REFERENCES "PosReceiptLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
