-- Monthly "did your salary / rent arrive?" prompt, plus web-push subscriptions.

CREATE TYPE "IncomeReceiptStatus" AS ENUM ('PENDING', 'RECEIVED', 'SKIPPED');

ALTER TABLE "Income" ADD COLUMN "bankAccountId" TEXT;
ALTER TABLE "Income" ADD COLUMN "promptsFrom" DATE;
ALTER TABLE "Income" ADD CONSTRAINT "Income_bankAccountId_fkey"
  FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Entries that already exist start prompting from next month, so nobody gets a
-- backlog of past months the day this ships.
UPDATE "Income"
SET "promptsFrom" = (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 month')::date
WHERE "promptsFrom" IS NULL;

CREATE TABLE "IncomeReceipt" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "incomeId" TEXT NOT NULL,
  "forMonth" TEXT NOT NULL,
  "dueDate" DATE NOT NULL,
  "expectedAmount" DECIMAL(12,2) NOT NULL,
  "receivedAmount" DECIMAL(12,2),
  "receivedOn" DATE,
  "status" "IncomeReceiptStatus" NOT NULL DEFAULT 'PENDING',
  "bankAccountId" TEXT,
  "cashFlowId" TEXT,
  "voucherId" TEXT,
  "alertId" TEXT,
  "notifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IncomeReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IncomeReceipt_incomeId_forMonth_key" ON "IncomeReceipt"("incomeId", "forMonth");
CREATE INDEX "IncomeReceipt_userId_status_idx" ON "IncomeReceipt"("userId", "status");
ALTER TABLE "IncomeReceipt" ADD CONSTRAINT "IncomeReceipt_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IncomeReceipt" ADD CONSTRAINT "IncomeReceipt_incomeId_fkey"
  FOREIGN KEY ("incomeId") REFERENCES "Income"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PushSubscription" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "IncomeReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IncomeReceipt" FORCE  ROW LEVEL SECURITY;
CREATE POLICY incomereceipt_owner ON "IncomeReceipt"
  USING      (app_is_system() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_system() OR "userId" = app_current_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "IncomeReceipt" TO portfolioos_app;

ALTER TABLE "PushSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushSubscription" FORCE  ROW LEVEL SECURITY;
CREATE POLICY pushsubscription_owner ON "PushSubscription"
  USING      (app_is_system() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_system() OR "userId" = app_current_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "PushSubscription" TO portfolioos_app;
