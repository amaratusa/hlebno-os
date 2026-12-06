ALTER TABLE "Order" ADD COLUMN "recipientName" TEXT, ADD COLUMN "recipientPhone" TEXT;
CREATE TABLE "StorefrontAccount" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "customerId" TEXT NOT NULL UNIQUE REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "email" TEXT UNIQUE,
  "phone" TEXT UNIQUE,
  "cardNumber" TEXT NOT NULL UNIQUE,
  "consentVersion" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "StorefrontSession" (
  "tokenHash" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL REFERENCES "StorefrontAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StorefrontSession_accountId_idx" ON "StorefrontSession"("accountId");
CREATE INDEX "StorefrontSession_expiresAt_idx" ON "StorefrontSession"("expiresAt");
CREATE TABLE "StorefrontChallenge" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "channel" TEXT NOT NULL,
  "contact" TEXT NOT NULL,
  "accountId" TEXT,
  "codeHash" TEXT NOT NULL,
  "consentVersion" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "used" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "StorefrontChallenge_expiresAt_idx" ON "StorefrontChallenge"("expiresAt");
ALTER TABLE "StorefrontAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StorefrontSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StorefrontChallenge" ENABLE ROW LEVEL SECURITY;

CREATE TABLE "StorefrontRateLimitBucket" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "count" INTEGER NOT NULL DEFAULT 0,
  "resetAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StorefrontRateLimitBucket_resetAt_idx" ON "StorefrontRateLimitBucket" ("resetAt");
ALTER TABLE "StorefrontRateLimitBucket" ENABLE ROW LEVEL SECURITY;
