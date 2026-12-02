-- Support conversations: replies from the user and the team, shown in the app.
CREATE TYPE "SupportAuthor" AS ENUM ('USER', 'TEAM');
CREATE TYPE "SupportMessageSource" AS ENUM ('APP', 'EMAIL');

ALTER TABLE "SupportTicket"
  ADD COLUMN "resolvedBy" "SupportAuthor",
  ADD COLUMN "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "lastAuthor" "SupportAuthor" NOT NULL DEFAULT 'USER',
  ADD COLUMN "userSeenAt" TIMESTAMP(3);

-- Existing tickets: last activity is when they were opened (or resolved), and nothing is "unread".
UPDATE "SupportTicket" SET "lastMessageAt" = "createdAt", "userSeenAt" = CURRENT_TIMESTAMP;

CREATE TABLE "SupportMessage" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "author" "SupportAuthor" NOT NULL,
  "source" "SupportMessageSource" NOT NULL DEFAULT 'APP',
  "body" TEXT NOT NULL,
  "emailMessageId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SupportMessage_emailMessageId_key" ON "SupportMessage"("emailMessageId");
CREATE INDEX "SupportMessage_ticketId_createdAt_idx" ON "SupportMessage"("ticketId", "createdAt");
CREATE INDEX "SupportMessage_userId_idx" ON "SupportMessage"("userId");
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_ticketId_fkey"
  FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupportMessage" FORCE  ROW LEVEL SECURITY;
CREATE POLICY supportmessage_owner ON "SupportMessage"
  USING      (app_is_system() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_system() OR "userId" = app_current_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportMessage" TO portfolioos_app;
