-- Отзывы клиентов с сайта о доставленных заказах (однократные, без редактирования)
CREATE TABLE IF NOT EXISTS "OrderReview" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT,
    "score" INTEGER NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderReview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrderReview_score_check" CHECK ("score" >= 1 AND "score" <= 5)
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrderReview_orderId_key" ON "OrderReview"("orderId");
CREATE INDEX IF NOT EXISTS "OrderReview_customerId_idx" ON "OrderReview"("customerId");
CREATE INDEX IF NOT EXISTS "OrderReview_createdAt_idx" ON "OrderReview"("createdAt");
CREATE INDEX IF NOT EXISTS "OrderReview_score_idx" ON "OrderReview"("score");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderReview_orderId_fkey') THEN
    ALTER TABLE "OrderReview" ADD CONSTRAINT "OrderReview_orderId_fkey"
      FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderReview_customerId_fkey') THEN
    ALTER TABLE "OrderReview" ADD CONSTRAINT "OrderReview_customerId_fkey"
      FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
