-- Defence in depth: pin Portfolio."userId" for family writes.
--
-- `portfolio_access` admits a write when the caller is an OWNER or CONTRIBUTOR
-- of the row's family, without looking at whose portfolio it is. At the
-- database level a contributor could therefore insert a family portfolio under
-- any user's id (planting it in that user's account) or update `userId` to
-- hand one over. No API route lets a client choose `userId`, so this was never
-- reachable; this keeps the database as the second line. Policies and one
-- trigger only; no data changes.
--
-- 1. INSERT: a family portfolio must be created under the caller's own id.
--    RESTRICTIVE, so it is ANDed with the permissive policies and leaves the
--    CA bootstrap insert (familyId IS NULL, userId = the client) untouched.
CREATE POLICY portfolio_insert_userid_pin ON "Portfolio"
  AS RESTRICTIVE
  FOR INSERT
  WITH CHECK (
    app_is_system()
    OR "familyId" IS NULL
    OR "userId" = app_current_user_id()
  );

-- 2. UPDATE: `userId` never changes outside system context. A trigger rather
--    than a policy, because a WITH CHECK cannot see the old row, and a plain
--    pin on the new row would stop a family OWNER renaming a member's shared
--    portfolio (the row keeps the member's userId, not the owner's).
CREATE OR REPLACE FUNCTION portfolio_userid_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW."userId" IS DISTINCT FROM OLD."userId" AND NOT app_is_system() THEN
    RAISE EXCEPTION 'Portfolio.userId cannot be changed'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER portfolio_userid_immutable
  BEFORE UPDATE OF "userId" ON "Portfolio"
  FOR EACH ROW
  EXECUTE FUNCTION portfolio_userid_immutable();
