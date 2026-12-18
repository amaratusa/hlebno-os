-- Additive: признак «готовится на кухне» у товара для экрана кухни (KDS)
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "needsKitchen" BOOLEAN NOT NULL DEFAULT false;
