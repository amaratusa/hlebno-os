-- CreateTable
CREATE TABLE "PosDisplay" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "terminalKey" TEXT NOT NULL,
    "pairCode" TEXT NOT NULL,
    "pairToken" TEXT NOT NULL,
    "pairExpiresAt" TIMESTAMP(3) NOT NULL,
    "state" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosDisplay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosDisplay_terminalKey_key" ON "PosDisplay"("terminalKey");

-- CreateIndex
CREATE UNIQUE INDEX "PosDisplay_pairCode_key" ON "PosDisplay"("pairCode");

-- CreateIndex
CREATE UNIQUE INDEX "PosDisplay_pairToken_key" ON "PosDisplay"("pairToken");

-- CreateIndex
CREATE INDEX "PosDisplay_outletId_updatedAt_idx" ON "PosDisplay"("outletId", "updatedAt");

-- CreateIndex
CREATE INDEX "PosDisplay_legalEntityId_idx" ON "PosDisplay"("legalEntityId");

-- AddForeignKey
ALTER TABLE "PosDisplay" ADD CONSTRAINT "PosDisplay_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosDisplay" ADD CONSTRAINT "PosDisplay_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
