-- CreateTable
CREATE TABLE "PosDisplaySettings" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "slideshowEnabled" BOOLEAN NOT NULL DEFAULT true,
    "slideSeconds" INTEGER NOT NULL DEFAULT 8,
    "newDays" INTEGER NOT NULL DEFAULT 14,
    "maxProducts" INTEGER NOT NULL DEFAULT 8,
    "upsellEnabled" BOOLEAN NOT NULL DEFAULT true,
    "ratingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "ratingScale" INTEGER NOT NULL DEFAULT 5,
    "ratingSeconds" INTEGER NOT NULL DEFAULT 15,
    "qrLinks" JSONB NOT NULL DEFAULT '[]',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosDisplaySettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosRating" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "saleId" TEXT,
    "cashierId" TEXT NOT NULL,
    "shiftId" TEXT,
    "score" INTEGER NOT NULL,
    "scale" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosDisplaySettings_outletId_key" ON "PosDisplaySettings"("outletId");

-- CreateIndex
CREATE UNIQUE INDEX "PosRating_receiptId_key" ON "PosRating"("receiptId");

-- CreateIndex
CREATE INDEX "PosRating_outletId_createdAt_idx" ON "PosRating"("outletId", "createdAt");

-- CreateIndex
CREATE INDEX "PosRating_cashierId_createdAt_idx" ON "PosRating"("cashierId", "createdAt");

-- AddForeignKey
ALTER TABLE "PosDisplaySettings" ADD CONSTRAINT "PosDisplaySettings_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRating" ADD CONSTRAINT "PosRating_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRating" ADD CONSTRAINT "PosRating_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PosReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosRating" ADD CONSTRAINT "PosRating_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

