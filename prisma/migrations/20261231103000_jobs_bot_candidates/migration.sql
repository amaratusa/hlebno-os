-- CreateTable
CREATE TABLE "JobsBotConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "groupChatId" TEXT,
    "topicId" INTEGER,
    "topicName" TEXT DEFAULT 'Вакансии',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobsBotConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobCandidate" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "tgChatId" TEXT NOT NULL,
    "tgUsername" TEXT,
    "tgFirstName" TEXT,
    "source" TEXT,
    "vacancy" TEXT,
    "name" TEXT,
    "phone" TEXT,
    "experience" TEXT,
    "schedule" TEXT,
    "startWhen" TEXT,
    "about" TEXT,
    "resumeFileId" TEXT,
    "resumeFileKind" TEXT,
    "consentGiven" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "step" TEXT NOT NULL DEFAULT 'VACANCY',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "interviewAt" TIMESTAMP(3),
    "interviewNote" TEXT,
    "notes" TEXT,
    "groupChatId" TEXT,
    "groupTopicId" INTEGER,
    "groupMessageId" INTEGER,
    "groupSenderBot" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobCandidate_number_key" ON "JobCandidate"("number");

-- CreateIndex
CREATE UNIQUE INDEX "JobCandidate_tgChatId_key" ON "JobCandidate"("tgChatId");

-- CreateIndex
CREATE INDEX "JobCandidate_status_submittedAt_idx" ON "JobCandidate"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "JobCandidate_vacancy_idx" ON "JobCandidate"("vacancy");

-- CreateIndex
CREATE INDEX "JobCandidate_source_idx" ON "JobCandidate"("source");

-- Grant runtime privileges to prisma role when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prisma') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "JobCandidate", "JobsBotConfig" TO prisma;
    GRANT USAGE, SELECT ON SEQUENCE "JobCandidate_number_seq" TO prisma;
  END IF;
END $$;
