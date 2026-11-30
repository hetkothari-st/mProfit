/**
 * Every RLS-protected table must be registered in USER_SCOPED_MODELS.
 *
 * A Postgres policy and an entry in USER_SCOPED_MODELS are two halves of one
 * mechanism. The policy filters on `app.current_user_id`; the Prisma hook is
 * what sets it. With a policy but no entry, the session variable is never
 * issued, the predicate evaluates against NULL, and the table reads as empty
 * while writes fail with 42501 — silently, and only once something actually
 * connects as a NOBYPASSRLS role.
 *
 * That is not hypothetical. It took out the PF tables, then Goal and
 * BankAccount (a paid feature returning nothing), then nineteen more. Each was
 * found by a feature breaking, not by a test. This closes that loop: the
 * database itself is asked which tables have policies, and the answer is
 * compared with the set the application maintains by hand.
 */

import { describe, it, expect } from 'vitest';
import { prisma, USER_SCOPED_MODELS } from '../../src/lib/prisma.js';
import { runAsSystem } from '../../src/lib/requestContext.js';

/**
 * Tables with a policy that are deliberately NOT user-scoped in Prisma.
 * Anything added here needs a reason, because the default answer is "register
 * it" — an unexplained exemption is how this class of bug survives.
 */
const INTENTIONALLY_UNSCOPED = new Set<string>([
  // Reference/market data: shared by every user, no userId to scope by.
  // (none today — listed for the next person, who will need one.)
]);

/**
 * Tables that have a `userId` but deliberately carry NO policy.
 *
 * Both of these are read in flows where the caller has no identity yet: token
 * refresh and password reset happen before authentication, by definition. A
 * userId policy cannot apply when there is no current user — the hook would
 * issue no session variable, the predicate would evaluate against NULL, and
 * every lookup would return nothing, breaking sign-in refresh and password
 * reset. Their security model is the token itself: a 48-byte random secret,
 * single-use, with an expiry.
 *
 * Anything added here needs that standard of justification. "It was awkward"
 * is not one.
 */
const NO_POLICY_BY_DESIGN = new Set<string>(['RefreshToken', 'PasswordResetToken']);

/**
 * Tables whose protection is asserted BY NAME as well as by the sweeps below.
 *
 * The four checks in this file are all discovery-based: they ask the database
 * what exists and compare. That is the right default, but it has one blind
 * spot — a table that is missing from the database entirely (a migration not
 * applied, a table dropped) appears in no result set and so passes every
 * check silently. For tables whose whole reason to exist is that they hold one
 * user's private analysis, "the sweep found nothing to complain about" is not
 * the same evidence as "the policy is there".
 *
 * MF analytics user-scoped trio, docs/mf-analytics/05 §1, policies from
 * 20260904140000_mf_analytics_user_scoped. MfFinding and MfFundVerdict carry a
 * denormalised `userId` copied from MfAnalysisRun so their policies are direct
 * column comparisons rather than EXISTS joins through the run.
 */
const MUST_BE_PROTECTED_BY_NAME = [
  'MfAnalysisRun',
  'MfFinding',
  'MfFundVerdict',
  // Will Maker: a will's whole content, sealed or not, is one person's.
  'Will',
  'WillVersion',
  // Insurance Policy Health Check - see 20261115120000_policy_health_check.
  'PolicyHealthCheck',
  'PolicyExtractionDoc',
  'ExtractedPolicyData',
  'PolicyFinding',
  'PolicyVerdict',
  'ClientFiling',
  'ClientNote',
  'ClientTask',
  'DocumentRequest',
  'PracticeProfile',
  'Invoice',
  'InvoiceLine',
  'FirmSeat',
  'FirmSeatClient',
  'AisStatement',
] as const;

describe('USER_SCOPED_MODELS covers every RLS-protected table', () => {
  it('protects and registers each explicitly-named table', async () => {
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<
        Array<{ tablename: string; enabled: boolean; forced: boolean; policies: number }>
      >(
        `SELECT c.relname               AS tablename,
                c.relrowsecurity        AS enabled,
                c.relforcerowsecurity   AS forced,
                (SELECT count(*)::int FROM pg_policies p
                  WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public'
            AND c.relkind = 'r'
            AND c.relname IN (${MUST_BE_PROTECTED_BY_NAME.map((t) => `'${t}'`).join(', ')})`,
      ),
    );

    const byName = new Map(rows.map((r) => [r.tablename, r]));
    const problems: string[] = [];

    for (const table of MUST_BE_PROTECTED_BY_NAME) {
      const row = byName.get(table);
      if (!row) {
        problems.push(`${table}: table does not exist (migration not applied?)`);
        continue;
      }
      if (!row.enabled) problems.push(`${table}: ROW LEVEL SECURITY not enabled`);
      if (!row.forced) problems.push(`${table}: RLS not FORCEd (table owner bypasses it)`);
      if (row.policies === 0) problems.push(`${table}: no policy`);
      if (!USER_SCOPED_MODELS.has(table)) {
        problems.push(`${table}: absent from USER_SCOPED_MODELS in src/lib/prisma.ts`);
      }
    }

    expect(
      problems,
      'These tables hold one user\'s private data and must carry both halves of ' +
        'the mechanism: a FORCEd policy in the database AND an entry in ' +
        'USER_SCOPED_MODELS so the Prisma hook issues app.current_user_id for ' +
        'them. Half of it is worse than neither — the reads return zero rows ' +
        'and the writes fail 42501, which reads as a logic bug.',
    ).toEqual([]);
  }, 120_000);

  it('has no table with a policy that Prisma does not scope', async () => {
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
        `SELECT DISTINCT c.relname AS tablename
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public'
            AND c.relrowsecurity
          ORDER BY 1`,
      ),
    );

    const unregistered = rows
      .map((r) => r.tablename)
      .filter((t) => !USER_SCOPED_MODELS.has(t) && !INTENTIONALLY_UNSCOPED.has(t));

    expect(
      unregistered,
      `These tables have ROW LEVEL SECURITY enabled but are absent from ` +
        `USER_SCOPED_MODELS, so no session variable is ever set for them: ` +
        `every read returns zero rows and every write fails 42501. Either add ` +
        `them to USER_SCOPED_MODELS in src/lib/prisma.ts, or add them to ` +
        `INTENTIONALLY_UNSCOPED in this test with a reason.`,
    ).toEqual([]);
  }, 120_000);

  it('has no registered model whose table is left unprotected', async () => {
    // The other direction, and the one that let four child tables sit
    // unprotected for months: they were registered in USER_SCOPED_MODELS, so
    // the session variable was set and the app behaved, while the database
    // enforced nothing. Registration is a claim of protection; this checks the
    // claim is true.
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
        `SELECT c.relname AS tablename
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public' AND c.relkind = 'r'
          ORDER BY 1`,
      ),
    );
    const tables = new Set(rows.map((r) => r.tablename));
    const unprotected = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
        `SELECT c.relname AS tablename
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
          ORDER BY 1`,
      ),
    );

    const claimed = [...USER_SCOPED_MODELS]
      // Only judge models whose table is actually in this database.
      .filter((m) => tables.has(m))
      .filter((m) => unprotected.some((r) => r.tablename === m));

    expect(
      claimed,
      `These models are in USER_SCOPED_MODELS — so the app sets a session ` +
        `variable for them and reads as if they were protected — but their ` +
        `tables have no row-level security, so the database enforces nothing. ` +
        `Add a policy (see 20260921120000_rls_child_tables for the child-table ` +
        `shape) or remove them from the set.`,
    ).toEqual([]);
  }, 120_000);

  it('enforces FORCE ROW LEVEL SECURITY on every protected table', async () => {
    // Without FORCE, Postgres exempts the table owner. That is not academic:
    // this app connected as the owner until the runtime role was switched, so
    // FORCE is what makes the policy bite for anything that still does.
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
        `SELECT c.relname AS tablename
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public'
            AND c.relrowsecurity
            AND NOT c.relforcerowsecurity
          ORDER BY 1`,
      ),
    );

    expect(
      rows.map((r) => r.tablename),
      'RLS is enabled on these tables but not FORCEd, so the table owner ' +
        'bypasses the policy entirely.',
    ).toEqual([]);
  }, 120_000);

  it('gives every protected table an app_is_system() escape hatch', async () => {
    // Background jobs run under runAsSystem, which sets app.bypass_rls rather
    // than app.current_user_id. A policy without the branch filters them out
    // completely — which is how goal_owner blocked every job touching goals.
    //
    // Both clauses are examined, not just `qual`. A FOR INSERT policy has no
    // USING clause at all — pg_policies reports qual as NULL and puts the
    // predicate in with_check — so a qual-only check flagged every insert-only
    // policy as broken while simultaneously being unable to notice a
    // with_check that genuinely lacked the branch. Concatenating means a
    // policy passes when the branch appears in whichever clauses it actually
    // has, which is the property this test was always trying to assert.
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string; policyname: string }>>(
        `SELECT tablename, policyname
           FROM pg_policies
          WHERE schemaname = 'public'
            AND (COALESCE(qual, '') || COALESCE(with_check, '')) NOT LIKE '%app_is_system%'
          ORDER BY 1, 2`,
      ),
    );

    expect(
      rows.map((r) => `${r.tablename}.${r.policyname}`),
      'These policies have no app_is_system() branch, so background jobs and ' +
        'fixture setup running under runAsSystem cannot see or write these rows.',
    ).toEqual([]);
  }, 120_000);

  it('has no user-owned table without a policy at all', async () => {
    // The gap this suite originally missed. The check above catches "has a
    // policy but is not registered"; it cannot catch "has a userId and no
    // policy", because such a table never appears in pg_policies. Fourteen
    // tables were in exactly that state — Loan, CreditCard, Income,
    // RefreshToken and others — protected by application where-clauses alone.
    const rows = await runAsSystem(() =>
      prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
        `SELECT c.relname AS tablename
           FROM pg_class c
           JOIN pg_namespace ns ON ns.oid = c.relnamespace
           JOIN pg_attribute a  ON a.attrelid = c.oid
          WHERE ns.nspname = 'public'
            AND c.relkind = 'r'
            AND a.attname = 'userId'
            AND a.attnum > 0
            AND NOT a.attisdropped
            AND NOT c.relrowsecurity
          ORDER BY 1`,
      ),
    );

    const unprotected = rows
      .map((r) => r.tablename)
      .filter((t) => !NO_POLICY_BY_DESIGN.has(t));

    expect(
      unprotected,
      `These tables have a userId column but no row-level security at all, so ` +
        `tenant isolation rests entirely on the application remembering its ` +
        `where-clause. Add a policy (ENABLE + FORCE + app_is_system + WITH ` +
        `CHECK) and register the model in USER_SCOPED_MODELS, or add it to ` +
        `NO_POLICY_BY_DESIGN in this file with a reason.`,
    ).toEqual([]);
  }, 120_000);

  it('does not scope InsurerMetrics as a user-owned table', () => {
    // InsurerMetrics is IRDAI-sourced reference data shared by every user,
    // in the same class as StockMaster, MFNav and FXRate. It has no userId
    // column and no RLS policy. Registering it in USER_SCOPED_MODELS would
    // make the hook issue app.current_user_id for it; adding a matching policy
    // would then make the reference table return zero rows to every job and
    // read as a dead feed. Both halves of the mistake are blocked here.
    expect(USER_SCOPED_MODELS.has('InsurerMetrics')).toBe(false);
  });
});
