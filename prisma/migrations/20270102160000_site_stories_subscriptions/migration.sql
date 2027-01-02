-- CreateTable
CREATE TABLE "SiteStory" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "badge" TEXT,
    "coverImage" TEXT NOT NULL,
    "slides" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteStory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteSubscription" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "accountId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "items" JSONB NOT NULL,
    "weekdays" INTEGER[],
    "slotStartHour" INTEGER NOT NULL,
    "slotEndHour" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "comment" TEXT,
    "pricePerDeliveryKop" BIGINT NOT NULL,
    "deliveryFeeKop" BIGINT NOT NULL DEFAULT 0,
    "monthlyEstimateKop" BIGINT NOT NULL,
    "paymentMode" TEXT NOT NULL DEFAULT 'MOCK_SBERBANK',
    "nextDeliveryDate" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SiteStory_isActive_sortOrder_idx" ON "SiteStory"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "SiteSubscription_number_key" ON "SiteSubscription"("number");

-- CreateIndex
CREATE INDEX "SiteSubscription_accountId_status_idx" ON "SiteSubscription"("accountId", "status");

-- CreateIndex
CREATE INDEX "SiteSubscription_status_nextDeliveryDate_idx" ON "SiteSubscription"("status", "nextDeliveryDate");

-- AddForeignKey
ALTER TABLE "SiteSubscription" ADD CONSTRAINT "SiteSubscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "StorefrontAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteSubscription" ADD CONSTRAINT "SiteSubscription_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Grant runtime privileges to prisma role when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prisma') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SiteStory", "SiteSubscription" TO prisma;
    GRANT USAGE, SELECT ON SEQUENCE "SiteSubscription_number_seq" TO prisma;
  END IF;
END $$;
