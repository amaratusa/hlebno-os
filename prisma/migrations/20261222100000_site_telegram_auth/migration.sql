-- Additive migration for ladno. site Telegram auth (@ladno_agent)
ALTER TABLE "StorefrontChallenge" ADD COLUMN IF NOT EXISTS "linkToken" TEXT;
ALTER TABLE "StorefrontChallenge" ADD COLUMN IF NOT EXISTS "sentAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "StorefrontChallenge_linkToken_key" ON "StorefrontChallenge"("linkToken");
CREATE INDEX IF NOT EXISTS "StorefrontChallenge_channel_contact_used_idx" ON "StorefrontChallenge"("channel", "contact", "used");

CREATE TABLE IF NOT EXISTS "SiteTelegramLink" (
    "id" TEXT NOT NULL,
    "phone" TEXT,
    "telegramChatId" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "telegramUsername" TEXT,
    "telegramFirstName" TEXT,
    "pendingLinkToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteTelegramLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SiteTelegramLink_phone_key" ON "SiteTelegramLink"("phone");
CREATE UNIQUE INDEX IF NOT EXISTS "SiteTelegramLink_telegramChatId_key" ON "SiteTelegramLink"("telegramChatId");
CREATE INDEX IF NOT EXISTS "SiteTelegramLink_pendingLinkToken_idx" ON "SiteTelegramLink"("pendingLinkToken");
