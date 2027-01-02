-- Конец интервала доставки, выбранного покупателем на сайте (dueAt хранит начало интервала).
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "dueEndAt" TIMESTAMP(3);
