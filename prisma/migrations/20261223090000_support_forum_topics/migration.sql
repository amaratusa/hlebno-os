-- Additive migration for multi-agent guest support via @ladno_support_agent & Telegram Forum Topics

CREATE TABLE IF NOT EXISTS "SupportBotConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "groupChatId" TEXT NOT NULL,
    "groupTitle" TEXT,
    "boundByTgId" TEXT,
    "boundByName" TEXT,
    "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportBotConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SupportGuestState" (
    "guestChatId" TEXT NOT NULL,
    "pendingOrderNumber" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportGuestState_pkey" PRIMARY KEY ("guestChatId")
);

CREATE TABLE IF NOT EXISTS "SupportTicket" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "guestChatId" TEXT NOT NULL,
    "guestUsername" TEXT,
    "guestName" TEXT,
    "guestPhone" TEXT,
    "orderId" TEXT,
    "orderNumber" INTEGER,
    "groupChatId" TEXT NOT NULL,
    "topicId" INTEGER NOT NULL,
    "headerMessageId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assignedByTgId" TEXT,
    "assignedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_number_key" ON "SupportTicket"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_groupChatId_topicId_key" ON "SupportTicket"("groupChatId", "topicId");
CREATE INDEX IF NOT EXISTS "SupportTicket_guestChatId_status_idx" ON "SupportTicket"("guestChatId", "status");
CREATE INDEX IF NOT EXISTS "SupportTicket_groupChatId_topicId_idx" ON "SupportTicket"("groupChatId", "topicId");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prisma') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupportBotConfig" TO prisma;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupportGuestState" TO prisma;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "SupportTicket" TO prisma;
    GRANT USAGE, SELECT, UPDATE ON SEQUENCE "SupportTicket_number_seq" TO prisma;
  END IF;
END $$;
