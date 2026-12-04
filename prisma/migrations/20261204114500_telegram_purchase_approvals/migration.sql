CREATE TABLE "TelegramLink" (
    "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE,
    "chatId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "TelegramLink_chatId_key" ON "TelegramLink"("chatId");
CREATE TABLE "TelegramPairCode" (
    "chatId" TEXT PRIMARY KEY,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "TelegramPairCode_codeHash_key" ON "TelegramPairCode"("codeHash");
CREATE INDEX "TelegramPairCode_expiresAt_idx" ON "TelegramPairCode"("expiresAt");
CREATE TABLE "TelegramPurchaseNotice" (
    "orderId" TEXT NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "TelegramLink"("userId") ON DELETE CASCADE,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),
    PRIMARY KEY ("orderId", "userId")
);
CREATE INDEX "TelegramPurchaseNotice_userId_reservedAt_idx" ON "TelegramPurchaseNotice"("userId", "reservedAt");

-- Доступны только серверу ОС, не публичным ролям Supabase.
DO $$
DECLARE
    t text;
    r text;
BEGIN
    FOREACH t IN ARRAY ARRAY['TelegramLink', 'TelegramPairCode', 'TelegramPurchaseNotice'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
        FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', t, r);
            END IF;
        END LOOP;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hlebno_app') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO hlebno_app', t);
            EXECUTE format('CREATE POLICY hlebno_telegram_server ON public.%I FOR ALL TO hlebno_app USING (true) WITH CHECK (true)', t);
        END IF;
    END LOOP;
END $$;
