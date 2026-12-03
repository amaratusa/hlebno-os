-- Привязка программы «Хлебно Касса» по одноразовому коду.
ALTER TABLE "PosTerminal" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'BROWSER';

CREATE TABLE "PosTerminalPairing" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "terminalId" TEXT,
    CONSTRAINT "PosTerminalPairing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PosTerminalPairing_codeHash_key" ON "PosTerminalPairing"("codeHash");
CREATE UNIQUE INDEX "PosTerminalPairing_terminalId_key" ON "PosTerminalPairing"("terminalId");
CREATE INDEX "PosTerminalPairing_outletId_idx" ON "PosTerminalPairing"("outletId");
CREATE INDEX "PosTerminalPairing_expiresAt_idx" ON "PosTerminalPairing"("expiresAt");
ALTER TABLE "PosTerminalPairing" ADD CONSTRAINT "PosTerminalPairing_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PosTerminalPairing" ADD CONSTRAINT "PosTerminalPairing_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PosTerminalPairing" ADD CONSTRAINT "PosTerminalPairing_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "PosTerminal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
