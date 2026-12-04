-- Поддержка поиска уже импортированного УПД. Старые документы не переписываем.
CREATE INDEX IF NOT EXISTS "EdoDocument_legalEntityId_docDate_idx" ON "EdoDocument"("legalEntityId", "docDate");
