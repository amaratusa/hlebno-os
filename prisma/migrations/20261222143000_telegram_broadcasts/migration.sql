-- Additive migration for Telegram broadcasts (@ladno_agent)
ALTER TABLE "SiteTelegramLink" ADD COLUMN IF NOT EXISTS "marketingOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteTelegramLink" ADD COLUMN IF NOT EXISTS "marketingOptOutAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "TelegramBroadcast" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "imageUrl" TEXT,
    "buttonLabel" TEXT,
    "buttonUrl" TEXT,
    "audienceType" TEXT NOT NULL DEFAULT 'ALL',
    "audienceFilter" JSONB,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalRecipients" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramBroadcast_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TelegramBroadcast_createdAt_idx" ON "TelegramBroadcast"("createdAt");
CREATE INDEX IF NOT EXISTS "TelegramBroadcast_status_idx" ON "TelegramBroadcast"("status");

CREATE TABLE IF NOT EXISTS "TelegramBroadcastDelivery" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "phone" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramBroadcastDelivery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TelegramBroadcastDelivery_broadcastId_sentAt_idx" ON "TelegramBroadcastDelivery"("broadcastId", "sentAt");
CREATE INDEX IF NOT EXISTS "TelegramBroadcastDelivery_chatId_idx" ON "TelegramBroadcastDelivery"("chatId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'TelegramBroadcastDelivery_broadcastId_fkey'
  ) THEN
    ALTER TABLE "TelegramBroadcastDelivery"
      ADD CONSTRAINT "TelegramBroadcastDelivery_broadcastId_fkey"
      FOREIGN KEY ("broadcastId") REFERENCES "TelegramBroadcast"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prisma') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "TelegramBroadcast" TO prisma;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "TelegramBroadcastDelivery" TO prisma;
  END IF;
END $$;
