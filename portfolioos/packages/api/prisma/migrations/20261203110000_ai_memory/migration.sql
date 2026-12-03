-- What the assistant remembers about a client across chats. Client-visible and client-deletable.
CREATE TABLE "AiMemory" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "text" VARCHAR(300) NOT NULL,
  "textKey" VARCHAR(300) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiMemory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AiMemory_userId_textKey_key" ON "AiMemory"("userId", "textKey");
CREATE INDEX "AiMemory_userId_updatedAt_idx" ON "AiMemory"("userId", "updatedAt");
ALTER TABLE "AiMemory" ADD CONSTRAINT "AiMemory_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiMemory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiMemory" FORCE  ROW LEVEL SECURITY;
CREATE POLICY aimemory_owner ON "AiMemory"
  USING      (app_is_system() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_system() OR "userId" = app_current_user_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "AiMemory" TO portfolioos_app;
