-- Telegram auth cleanup: remember bot message ids to delete the code after login (additive)
ALTER TABLE "StorefrontChallenge" ADD COLUMN IF NOT EXISTS "telegramChatId" TEXT;
ALTER TABLE "StorefrontChallenge" ADD COLUMN IF NOT EXISTS "telegramMessageId" INTEGER;
ALTER TABLE "StorefrontChallenge" ADD COLUMN IF NOT EXISTS "telegramPromptMessageId" INTEGER;
