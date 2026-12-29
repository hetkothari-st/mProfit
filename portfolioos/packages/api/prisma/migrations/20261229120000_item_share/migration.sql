-- Per-item family privacy, phase 1 (ONLY_ME). No row = shared with the family as before.
-- CreateEnum
CREATE TYPE "ItemShareAudience" AS ENUM ('ONLY_ME');

-- CreateTable
CREATE TABLE "ItemShare" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "audience" "ItemShareAudience" NOT NULL DEFAULT 'ONLY_ME',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItemShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ItemShare_userId_entityType_idx" ON "ItemShare"("userId", "entityType");

-- CreateIndex
CREATE UNIQUE INDEX "ItemShare_userId_entityType_entityId_key" ON "ItemShare"("userId", "entityType", "entityId");

-- AddForeignKey
ALTER TABLE "ItemShare" ADD CONSTRAINT "ItemShare_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS: only the owner (or system) can read or write their own share rows. A family
-- viewer never reads this table directly; the service reads the OWNER's rows inside
-- that owner's context while building the viewer's filtered slice.
ALTER TABLE "ItemShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ItemShare" FORCE ROW LEVEL SECURITY;
CREATE POLICY itemshare_owner ON "ItemShare"
  USING (app_is_system() OR "userId" = app_current_user_id())
  WITH CHECK (app_is_system() OR "userId" = app_current_user_id());
