-- Per-item family privacy, phase 2: share one item with chosen people.
-- SPECIFIC = the owner plus the members listed in granteeIds. The list lives on the row (one
-- table, one RLS policy) and is only ever read inside the owner's context.
ALTER TYPE "ItemShareAudience" ADD VALUE IF NOT EXISTS 'SPECIFIC';

ALTER TABLE "ItemShare" ADD COLUMN "granteeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
