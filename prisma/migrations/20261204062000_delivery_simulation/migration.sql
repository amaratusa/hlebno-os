ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "deliverySimulation" BOOLEAN NOT NULL DEFAULT false;

-- Переносим только строки, однозначно созданные старым эмулятором.
UPDATE "Order" SET "deliverySimulation" = true
WHERE "source" IN ('YANDEX_EDA', 'KUPER')
  AND "externalId" ~ '^emu-(yandex_eda|kuper)-[0-9a-f]{8}$'
  AND "comment" = 'Эмулятор агрегатора. Это не живой заказ Яндекс Еды или Купера.';
