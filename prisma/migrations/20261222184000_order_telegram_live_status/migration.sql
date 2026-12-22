-- Live order status in @ladno_agent: one message per order edited on status change (additive)
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "telegramChatId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "telegramMessageId" INTEGER;
