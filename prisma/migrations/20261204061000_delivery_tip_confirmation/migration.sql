-- Старые значения сохраняем для сверки, но они не считаются подтверждёнными.
ALTER TABLE "Delivery" ADD COLUMN IF NOT EXISTS "tipConfirmedAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN IF NOT EXISTS "tipConfirmedById" TEXT;
