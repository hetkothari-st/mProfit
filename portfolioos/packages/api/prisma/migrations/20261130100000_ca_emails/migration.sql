-- Emailing an invoice to the client: how many times, when, to whom. Used for a
-- per-invoice cap and so the CA sees "Emailed to ... on ..." instead of
-- guessing. Additive.

ALTER TABLE "Invoice" ADD COLUMN "emailCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Invoice" ADD COLUMN "lastEmailedAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN "lastEmailedTo" TEXT;

ALTER TYPE "CaAuditAction" ADD VALUE IF NOT EXISTS 'INVOICE_EMAILED';
