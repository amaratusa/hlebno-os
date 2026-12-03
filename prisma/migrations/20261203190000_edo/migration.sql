-- CreateEnum
CREATE TYPE "EdoOperator" AS ENUM ('EMULATOR', 'DIADOC', 'SABY', 'FILE');

-- CreateEnum
CREATE TYPE "EdoStatus" AS ENUM ('NEW', 'ACCEPTED', 'REJECTED', 'NEEDS_CLARIFICATION');

-- CreateTable
CREATE TABLE "EdoDocument" (
    "id" TEXT NOT NULL,
    "operator" "EdoOperator" NOT NULL,
    "externalId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT,
    "supplierId" TEXT,
    "sellerName" TEXT NOT NULL,
    "sellerInn" TEXT,
    "sellerKpp" TEXT,
    "buyerName" TEXT,
    "buyerInn" TEXT,
    "number" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "totalNetKop" BIGINT NOT NULL,
    "vatKop" BIGINT NOT NULL,
    "totalKop" BIGINT NOT NULL,
    "status" "EdoStatus" NOT NULL DEFAULT 'NEW',
    "statusNote" TEXT,
    "xml" TEXT NOT NULL,
    "warnings" JSONB,
    "purchaseOrderId" TEXT,
    "receivedAt" TIMESTAMP(3),
    "receivedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "emulated" BOOLEAN NOT NULL DEFAULT true,
    "receivedFromOperatorAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EdoDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EdoDocumentLine" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "priceKop" BIGINT NOT NULL,
    "netKop" BIGINT NOT NULL,
    "vatRate" TEXT NOT NULL,
    "vatKop" BIGINT NOT NULL,
    "totalKop" BIGINT NOT NULL,
    "markingCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "markingQty" INTEGER,
    "gtin" TEXT,
    "stockItemId" TEXT,

    CONSTRAINT "EdoDocumentLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EdoItemMapping" (
    "id" TEXT NOT NULL,
    "sellerInn" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "stockItemId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EdoItemMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EdoEmulatorDoc" (
    "id" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "xml" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "note" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "EdoEmulatorDoc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EdoDocument_legalEntityId_status_idx" ON "EdoDocument"("legalEntityId", "status");

-- CreateIndex
CREATE INDEX "EdoDocument_outletId_idx" ON "EdoDocument"("outletId");

-- CreateIndex
CREATE INDEX "EdoDocument_sellerInn_idx" ON "EdoDocument"("sellerInn");

-- CreateIndex
CREATE UNIQUE INDEX "EdoDocument_operator_externalId_key" ON "EdoDocument"("operator", "externalId");

-- CreateIndex
CREATE INDEX "EdoDocumentLine_stockItemId_idx" ON "EdoDocumentLine"("stockItemId");

-- CreateIndex
CREATE UNIQUE INDEX "EdoDocumentLine_documentId_lineNo_key" ON "EdoDocumentLine"("documentId", "lineNo");

-- CreateIndex
CREATE INDEX "EdoItemMapping_stockItemId_idx" ON "EdoItemMapping"("stockItemId");

-- CreateIndex
CREATE UNIQUE INDEX "EdoItemMapping_sellerInn_lineKey_key" ON "EdoItemMapping"("sellerInn", "lineKey");

-- CreateIndex
CREATE UNIQUE INDEX "EdoEmulatorDoc_externalId_key" ON "EdoEmulatorDoc"("externalId");

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_legalEntityId_fkey" FOREIGN KEY ("legalEntityId") REFERENCES "LegalEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocumentLine" ADD CONSTRAINT "EdoDocumentLine_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "EdoDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocumentLine" ADD CONSTRAINT "EdoDocumentLine_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "StockItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoItemMapping" ADD CONSTRAINT "EdoItemMapping_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "StockItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

