-- Выдача веса читает PLU как число. 00123 и 123 не могут принадлежать разным товарам.
-- При старых конфликтах не выбираем товар автоматически: миграция требует сверки каталога.
CREATE UNIQUE INDEX IF NOT EXISTS "Product_pluCode_normalized_key"
ON "Product" ((ltrim("pluCode", '0')))
WHERE "pluCode" IS NOT NULL;
