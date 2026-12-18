-- Additive migration for site <-> OS integration (catalog slug, buyer password auth, customer bonuses)
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "siteSlug" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Product_siteSlug_key" ON "Product"("siteSlug");

ALTER TABLE "StorefrontAccount" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;

ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "bonusBalance" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "totalSpentKop" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "bonusRedeemed" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "bonusEarned" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "bonusCredited" BOOLEAN NOT NULL DEFAULT false;
