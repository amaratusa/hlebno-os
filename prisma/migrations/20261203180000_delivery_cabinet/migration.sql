-- AlterEnum
ALTER TYPE "OrderSource" ADD VALUE 'YANDEX_EDA';
ALTER TYPE "OrderSource" ADD VALUE 'KUPER';

-- AlterEnum
ALTER TYPE "DeliveryStatus" ADD VALUE 'PICKED_UP';
ALTER TYPE "DeliveryStatus" ADD VALUE 'PROBLEM';

-- CreateEnum
CREATE TYPE "DeliveryCarrier" AS ENUM ('OWN', 'AGGREGATOR');

-- AlterEnum
ALTER TYPE "EarningKind" ADD VALUE 'TIP';
ALTER TYPE "EarningKind" ADD VALUE 'DELIVERY_SHIFT';
ALTER TYPE "EarningKind" ADD VALUE 'DELIVERY_ORDER';
ALTER TYPE "EarningKind" ADD VALUE 'DELIVERY_KM';

-- AlterTable
ALTER TABLE "Outlet" ADD COLUMN "lat" DOUBLE PRECISION;
ALTER TABLE "Outlet" ADD COLUMN "lng" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "trackingToken" TEXT;
ALTER TABLE "Order" ADD COLUMN "addressLat" DOUBLE PRECISION;
ALTER TABLE "Order" ADD COLUMN "addressLng" DOUBLE PRECISION;
ALTER TABLE "Order" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "Order" ADD COLUMN "problemReason" TEXT;

-- AlterTable
ALTER TABLE "DeliveryZone" ADD COLUMN "outletId" TEXT;
ALTER TABLE "DeliveryZone" ADD COLUMN "geometry" JSONB;

-- AlterTable
ALTER TABLE "Delivery" ADD COLUMN "carrier" "DeliveryCarrier" NOT NULL DEFAULT 'OWN';
ALTER TABLE "Delivery" ADD COLUMN "pickedUpAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN "distanceMeters" INTEGER;
ALTER TABLE "Delivery" ADD COLUMN "cashToCollectKop" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Delivery" ADD COLUMN "cashCollectedKop" BIGINT;
ALTER TABLE "Delivery" ADD COLUMN "cashCollectedAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN "lastLat" DOUBLE PRECISION;
ALTER TABLE "Delivery" ADD COLUMN "lastLng" DOUBLE PRECISION;
ALTER TABLE "Delivery" ADD COLUMN "lastLocatedAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN "tipKop" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Delivery" ADD COLUMN "tipAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN "ratingScore" INTEGER;
ALTER TABLE "Delivery" ADD COLUMN "ratingAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "DeliveryPaySettings" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "shiftEnabled" BOOLEAN NOT NULL DEFAULT false,
    "shiftKop" BIGINT NOT NULL DEFAULT 0,
    "perOrderEnabled" BOOLEAN NOT NULL DEFAULT false,
    "perOrderKop" BIGINT NOT NULL DEFAULT 0,
    "perKmEnabled" BOOLEAN NOT NULL DEFAULT false,
    "perKmKop" BIGINT NOT NULL DEFAULT 0,
    "tipsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "bonusesEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryPaySettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourierShift" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "CourierShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryPhoto" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_trackingToken_key" ON "Order"("trackingToken");

-- CreateIndex
CREATE INDEX "DeliveryZone_outletId_idx" ON "DeliveryZone"("outletId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryPaySettings_outletId_key" ON "DeliveryPaySettings"("outletId");

-- CreateIndex
CREATE INDEX "DeliveryPaySettings_legalEntityId_idx" ON "DeliveryPaySettings"("legalEntityId");

-- CreateIndex
CREATE INDEX "CourierShift_userId_endedAt_idx" ON "CourierShift"("userId", "endedAt");

-- CreateIndex
CREATE INDEX "CourierShift_outletId_startedAt_idx" ON "CourierShift"("outletId", "startedAt");

-- CreateIndex
CREATE INDEX "DeliveryPhoto_deliveryId_idx" ON "DeliveryPhoto"("deliveryId");

-- AddForeignKey
ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryPaySettings" ADD CONSTRAINT "DeliveryPaySettings_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourierShift" ADD CONSTRAINT "CourierShift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourierShift" ADD CONSTRAINT "CourierShift_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryPhoto" ADD CONSTRAINT "DeliveryPhoto_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "Delivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryPhoto" ADD CONSTRAINT "DeliveryPhoto_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
