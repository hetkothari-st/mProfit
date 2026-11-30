-- AIS statements a CA imports for a client. Practice-private, like ClientNote:
-- only the CA on the grant (or firm staff assigned to the client) reads or
-- writes them, never the client.

ALTER TYPE "CaAuditAction" ADD VALUE IF NOT EXISTS 'AIS_IMPORTED';

CREATE TABLE "AisStatement" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "uploadedByUserId" TEXT NOT NULL,
  "financialYear" TEXT NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "parserVersion" TEXT NOT NULL,
  "fileName" TEXT,
  "parsed" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AisStatement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AisStatement_clientId_sourceHash_key" ON "AisStatement"("clientId", "sourceHash");
CREATE INDEX "AisStatement_clientId_financialYear_idx" ON "AisStatement"("clientId", "financialYear");
ALTER TABLE "AisStatement" ADD CONSTRAINT "AisStatement_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AisStatement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AisStatement" FORCE ROW LEVEL SECURITY;

CREATE POLICY aisstatement_ca ON "AisStatement"
  FOR ALL USING (app_is_system() OR app_acts_for_client("clientId"))
  WITH CHECK (app_is_system() OR app_acts_for_client("clientId"));

GRANT SELECT, INSERT, UPDATE, DELETE ON "AisStatement" TO portfolioos_app;
