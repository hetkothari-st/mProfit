import { Prisma, PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { withPoolParams } from './dbPool.js';
import {
  getCurrentUserId,
  isSystemContext,
  isInTransaction,
  runWithTransactionFlag,
} from './requestContext.js';
import { markUserDataChanged, shouldMarkUserData } from './userDataVersion.js';

const globalForPrisma = globalThis as unknown as {
  prisma: ExtendedPrismaClient | undefined;
  basePrisma: PrismaClient | undefined;
};

/**
 * Models whose rows carry (directly or transitively) a userId. For these we
 * wrap each top-level query in a transaction and issue
 *   SELECT set_config('app.current_user_id', $ctx.userId, true)
 * so the Postgres RLS policy from migration 20260421140000_phase_4_5_rls
 * has a session variable to match against. Reference tables (StockMaster,
 * MFNav, FXRate, …) are excluded — they're shared market data.
 */
export const USER_SCOPED_MODELS: ReadonlySet<string> = new Set([
  'AdvicePrompt',
  'Portfolio',
  'Transaction',
  'Holding',
  'HoldingProjection',
  'CapitalGain',
  'CashFlow',
  'ImportJob',
  'Alert',
  'Account',
  'Voucher',
  'VoucherEntry',
  'CanonicalEvent',
  'MonitoredSender',
  'GmailProcessedMessage', // poller backfill ledger (20261104180000)
  'LearnedTemplate',
  'IngestionFailure',
  'Vehicle',
  'Challan',
  'RentalProperty',
  'Tenancy',
  'RentReceipt',
  'PropertyExpense',
  // Khatabook ledger (20260908000000_rental_ledger). Same owner-join RLS
  // pattern as RentReceipt/RentReminder (Tenancy → RentalProperty → User) —
  // must be registered here or the policy's WITH CHECK never sees
  // app.current_user_id and every write fails 42501, per the Goal/BankAccount
  // incident documented below.
  'RentLedgerEntry',
  'InsurancePolicy',
  'PremiumPayment',
  'InsuranceClaim',
  'AuditLog',
  'LlmSpend',
  'MFCentralSyncJob',
  'MFCasMailbackJob',
  // Family / HOF hierarchical feature. Family rows are visible only to
  // members of that family; FamilyMember rows to self + OWNERs in the
  // same family; FamilyInvitation rows to the inviter (invitee resolves
  // via the emailed token on a public endpoint, not through RLS).
  'Family',
  'FamilyMember',
  'FamilyInvitation',
  // AI Assistant — conversation history + daily usage counter.
  'AiConversation',
  'AiUsage',
  // Billing — consumed Razorpay payments (20261006120000_billing_payment).
  'BillingPayment',
  // Sec 55(2)(ac) grandfathering — user-entered FMV overrides. SystemFmvSeed
  // is deliberately excluded: it's shared reference data, not user-scoped.
  'FmvOverride',
  // Net-worth history — one row per user per day.
  'NetWorthSnapshot',
  // Per-item family privacy: ONLY_ME rows, owner-only (20261229120000_item_share).
  'ItemShare',
  // Advisor engine (/advisor). Each of these also has an RLS policy in
  // 20260902120000_advisor_engine — the two halves must stay paired, or the
  // policy matches nothing because app.current_user_id is never set.
  'RiskProfileAssessment',
  'ModelPortfolio',
  'ModelPortfolioVersion',
  'AdvisorApprovedProduct',
  'AdvisorRun',
  'AdvisorRecommendation',
  // Provident fund auto-fetch. 20260506120000_pf_autofetch_foundation puts
  // ENABLE + FORCE ROW LEVEL SECURITY on all three of these tables, so every
  // read and write — including `runAsSystem` setup and the pfFetchWorker —
  // needs `app.current_user_id` / `app.bypass_rls` set. Without the entries
  // below the hook skips them, no session variable is issued, and Postgres
  // rejects inserts with 42501 ("new row violates row-level security policy")
  // and returns zero rows on reads. EpfMemberId has no `userId` of its own;
  // its policy joins back through ProvidentFundAccount.
  'ProvidentFundAccount',
  'EpfMemberId',
  'PfFetchSession',
  // Financial goals and bank accounts. Both carry ENABLE + FORCE ROW LEVEL
  // SECURITY (20260421140000_phase_4_5_rls) but were never listed here, so no
  // session variable was ever issued for them: under the NOBYPASSRLS runtime
  // role every Goal/BankAccount read returned zero rows and every write failed
  // with 42501, exactly the failure documented for the PF tables above.
  // Surfaced by the family aggregates, which read both across members.
  'Goal',
  'BankAccount',
  // The remaining RLS-protected tables. Same defect as Goal/BankAccount above:
  // a policy on the table, no entry here, therefore no set_config, therefore
  // zero rows read and 42501 on write under the NOBYPASSRLS runtime role.
  //
  // Six of these are written inside a caller's $transaction — LrsRemittance,
  // OwnedProperty, PortfolioGroup, PortfolioGroupMember, RentReminder,
  // TcsCredit. Registering them was unsafe until runInTransaction landed,
  // because the hook re-dispatched each write onto its own connection and it
  // escaped the caller's rollback. Those call sites now use runInTransaction,
  // so the writes stay inside the caller's transaction and this is safe.
  // See test/invariants/transaction-atomicity.test.ts.
  'AaConsent',
  'BankBalanceSnapshot',
  'BrokerCredential',
  'DerivativePosition',
  'Document',
  // Vault file bytes (20261006170000_document_blob) — same owner policy.
  'DocumentBlob',
  // Documents sorter folders (20261014150000_document_sorter) — owner-only policy.
  'DocumentPerson',
  'UserDataKey',
  'TwoFactorBackupCode',
  'MfaChallenge',
  'ExpiryCloseJob',
  'ExtensionPairing',
  'ForexBalance',
  'LrsRemittance',
  'MarginSnapshot',
  'OwnedProperty',
  'PendingFamilyInvite',
  'PortfolioGroup',
  'PortfolioGroupMember',
  'PortfolioInsight',
  'PortfolioSetting',
  'RentReminder',
  'TcsCredit',
  'UserNotificationConfig',
  // Tables that had a userId but NO policy at all until
  // 20260903180000_rls_remaining_user_tables — guarded only by the application
  // remembering its where-clause. Registered here so the new policies actually
  // receive a session variable.
  //
  // RefreshToken and PasswordResetToken are deliberately absent: both are read
  // before the caller has an identity (token refresh, password reset), so a
  // userId policy cannot apply — the hook would set nothing, the predicate
  // would be NULL, and sign-in refresh would break. Their security model is
  // the single-use secret token itself. See the exemption list in
  // test/invariants/user-scoped-coverage.test.ts.
  'BrokerAccount',
  'MailboxAccount',
  'GmailScanJob',
  'GmailDiscoveredDoc',
  'InsuranceDocument',
  'GmailAutoApproveRule',
  'VehicleValuationLog',
  'SipPlan',
  'Loan',
  // Children of a user-owned row. Their own tables have no policy, but a query
  // that filters through the parent ("payments of my loans") runs a subquery
  // against the parent's policy — with no context set that subquery matches
  // nothing and the query silently returns zero rows. See
  // test/invariants/rls-context-coverage.test.ts.
  'LoanPayment',
  'LoanGivenEntry',
  'CreditCardStatement',
  'TransactionPhoto',
  'LoanGiven',
  'CreditCard',
  'Income',
  // Monthly "did it arrive?" answers + web-push subscriptions
  // (20261201100000_income_receipts_push) — owner policy on both.
  'IncomeReceipt',
  'PushSubscription',
  'HealthScoreSnapshot',
  'AiChatSession',
  // MF analytics — the USER-SCOPED half only (docs/mf-analytics/05 §1).
  // 20260904140000_mf_analytics_user_scoped puts ENABLE + FORCE ROW LEVEL
  // SECURITY and a `"userId" = app_current_user_id()` policy on all three, and
  // these entries are the other half of that same change: without them the
  // hook issues no set_config('app.current_user_id'), the policy predicate
  // evaluates against NULL, every read returns zero rows and every write fails
  // with 42501 under the NOBYPASSRLS runtime role. That is the defect
  // documented immediately above for the PF tables, Goal/BankAccount and the
  // nineteen after them — same shape, avoided here by pairing the two.
  //
  // MfFinding and MfFundVerdict carry a denormalised `userId` copied from
  // MfAnalysisRun precisely so their policies can be direct column comparisons
  // rather than EXISTS joins back through the run.
  //
  // Note the contrast with the reference models listed in the block below,
  // which must stay OUT of this Set: a scheme's Sharpe ratio is shared market
  // data, a user's verdict on that scheme is not.
  'MfAnalysisRun',
  'MfFinding',
  'MfFundVerdict',
  // CA workspace. Client carries the grant itself (both sides may read their
  // own rows); CaAuditLog is the two-sided trail. Both have policies in
  // 20260908120000_ca_workspace_foundation, so both must be registered here —
  // a policy without a registration issues no session variable and silently
  // reads zero rows.
  'Client',
  'CaAuditLog',
  // ClientPortfolioScope narrows a grant to named portfolios; its policies are
  // in 20260923090000_ca_grant_scope. Unregistered, the client's scope picker
  // would read as "no portfolios selected" and saving one would fail 42501.
  'ClientPortfolioScope',
  // ClientFiling: the CA's per-year return status for a client (read: both
  // sides of the grant; write: the CA). Policies in 20261127120000.
  'ClientFiling',
  // ClientNote / ClientTask: the CA's practice-private notes and to-dos per
  // client. Policies in 20261127140000_ca_notes_tasks.
  'ClientNote',
  'ClientTask',
  // DocumentRequest: documents a CA asks a client for; both sides read.
  // Policies in 20261127160000_ca_document_requests.
  'DocumentRequest',
  // PracticeProfile / Invoice / InvoiceLine: a CA's fee invoices, practice-
  // private. Policies in 20261127180000_ca_invoices.
  'PracticeProfile',
  'Invoice',
  'InvoiceLine',
  // FirmSeat / FirmSeatClient: a CA's staff and their client assignments.
  // Policies in 20261127200000_ca_firm_seats.
  'FirmSeat',
  'FirmSeatClient',
  // AisStatement: a CA's imported AIS for a client, practice-private.
  // Policies in 20261130120000_ca_ais.
  'AisStatement',
  // Owner policies in 20260910180000_property_photos_and_location and
  // 20260913100000_insurance_extras. Unregistered, property photos read as
  // empty and uploads failed 42501; dismissed premium suggestions never stuck.
  'PropertyPhoto',
  'InsuranceImportDismissal',
  // Split Expenses (20261007150000_split_expenses). Group tables use the
  // membership helper app_is_split_member; contacts/detections/share links/
  // settings are owner-only.
  'SplitContact',
  'SplitGroup',
  'SplitMember',
  'SplitExpense',
  'SplitPayer',
  'SplitShare',
  'SplitLabel',
  'SplitExpenseLabel',
  'SplitComment',
  'SplitSettlement',
  'SplitActivity',
  'SplitDetection',
  'SplitShareLink',
  'SplitSettings',
  'SplitReminder',
  // Will Maker (20261014120000_will_maker). Owner-only policies; WillVersion
  // is insert/read for owners and delete for system context only.
  'Will',
  'WillVersion',
  // Legacy Transfer (20261013120000_legacy_transfer). ENABLE+FORCE RLS on all
  // five; without these entries every read returns zero rows (see Goal/BankAccount note).
  'LegacyPlan',
  'LegacyNominee',
  'LegacyToken',
  'LegacyCode',
  'LegacyOutbox',
  // AI Connector (20261015110000_ai_connector). Owner-only policies. McpClient
  // and McpAuthRequest have no userId (created before sign-in) and no policy.
  'McpGrant',
  'McpAuthCode',
  'McpToken',
  // Personal inflation (20261103120000_personal_inflation). Owner-only policies;
  // InflationPricePoint carries a denormalised userId for a direct compare.
  // CpiObservation is shared MoSPI reference data and stays OUT of this Set.
  'InflationProfile',
  'InflationBasketItem',
  'InflationPricePoint',
  // Safe-to-Invest (20261104160000): saved plan + the user's corrections.
  'SafeToInvestPlan',
  'SafeToInvestMonth',
  'SafeToInvestCreditDecision',
  // Spending store (20261105120000): normalised bank/card movements.
  'SpendTxn',
  'SpendPayeeTag', // 20261105140000: per-payee category tags
  'SpendRecurringSeries', // 20261105160000: recurring payments
  'SpendMonthlyCategory', // 20261105160000: monthly spend per category
  // Insurance Policy Health Check (20261115120000_policy_health_check). PolicyFinding and
  // PolicyVerdict carry a denormalised userId; PolicyExtractionDoc and ExtractedPolicyData use an
  // EXISTS join through PolicyHealthCheck. InsurerMetrics is shared IRDAI reference data and is
  // deliberately NOT here (no userId, no RLS) - the invariants test asserts both sides.
  'PolicyHealthCheck',
  'PolicyExtractionDoc',
  'ExtractedPolicyData',
  'PolicyFinding',
  'PolicyVerdict',
  // In-app support (20261119140000_support_tickets).
  'SupportTicket',
  'SupportMessage',
  // What the assistant remembers across chats (20261203110000_ai_memory).
  'AiMemory',
]);

/**
 * DELIBERATELY ABSENT: the MF analytics reference models.
 *
 *   MfSchemeMeta, MfSchemeTer, MfSchemeAum, MfSchemeManager,
 *   MfPortfolioSnapshot, MfPortfolioHolding, MfSchemeMetrics, MfPeerRank,
 *   MfSchemeScore, MfSchemeQualitativeFact, BenchmarkIndex,
 *   BenchmarkIndexPrice, RiskFreeRate, AmfiMarketCapList
 *
 * These are shared market reference data, in the same class as StockMaster,
 * MFNav, FXRate and VehicleCatalog. A scheme's TER, its benchmark's TRI series
 * and its Sharpe ratio are the same numbers for every user; none of these
 * tables has a `userId` to scope by, and none of them carries an RLS policy.
 *
 * This note exists because the pairing rule in CONTEXT.md §5 runs the other
 * way round too. That rule has been broken repeatedly in the "policy but no
 * entry" direction (the PF tables, then Goal and BankAccount, then nineteen
 * more), and the natural corrective reflex — sweep the schema, add everything
 * missing — would be wrong here. Registering these would make the hook issue
 * `app.current_user_id` for market data, and the eventual matching "we should
 * add the policies too" would then return zero rows of fund analytics to every
 * user, for a table that has nothing to isolate.
 *
 * `test/invariants/mf-reference-not-user-scoped.test.ts` asserts both halves:
 * absent from this Set, and no `ENABLE ROW LEVEL SECURITY` on them in any
 * migration. If that test fails, the fix is to remove the addition, not to
 * relax the test.
 *
 * The user-scoped half of the MF analytics layer — MfAnalysisRun, MfFinding,
 * MfFundVerdict (docs/mf-analytics/05) — does belong in this Set, with
 * policies, because those rows are one user's analysis of one user's holdings.
 * That has now landed: the three are registered at the end of the Set above and
 * carry policies from 20260904140000_mf_analytics_user_scoped. The boundary
 * this note draws is therefore live in both directions — reference tables out,
 * analysis tables in — and neither side may be "fixed" by moving a model across
 * it.
 */

const basePrisma =
  globalForPrisma.basePrisma ??
  new PrismaClient({
    datasourceUrl: withPoolParams(env.DATABASE_URL, {
      role: env.PROCESS_ROLE,
      poolSize: env.DB_POOL_SIZE,
      poolTimeoutS: env.DB_POOL_TIMEOUT_S,
    }),
    log:
      env.NODE_ENV === 'development'
        ? ['warn', 'error']
        : ['warn', 'error'],
    // Prisma's defaults for an interactive `$transaction` are maxWait 2s /
    // timeout 5s. That is incoherent with the RLS hook below, which re-issues
    // every user-scoped query inside its *own* transaction with maxWait 15s:
    // a caller-level `prisma.$transaction(async tx => { tx.transaction.create(…) })`
    // could sit for up to 15s waiting on a pool slot for the inner call while
    // the outer transaction expired at 5s, surfacing as
    // "Transaction not found. Transaction ID is invalid, refers to an old
    // closed transaction". Give outer transactions at least the headroom the
    // inner ones are allowed to consume.
    transactionOptions: { maxWait: 15_000, timeout: 30_000 },
  });

if (env.NODE_ENV !== 'production') globalForPrisma.basePrisma = basePrisma;

/**
 * Extended client with an $allOperations hook that injects the session
 * variable before each user-scoped query. When no ambient user context is
 * set (unauthenticated endpoints, boot-time jobs) the hook is a no-op and
 * the policy's USING clause drops all rows — so forgetting to set context
 * fails closed rather than leaking data.
 *
 * Each wrapped call opens a short interactive transaction so `set_config`
 * with `is_local = true` scopes to this query only and cannot leak across
 * pool checkouts. The cost is one extra round-trip per user-scoped query;
 * acceptable for the defense-in-depth guarantee.
 */
const extended = basePrisma.$extends({
  query: {
    $allOperations: async ({ model, operation, args, query }) => {
      if (!model || !USER_SCOPED_MODELS.has(model)) {
        return query(args);
      }
      const result = await runUserScoped();
      // Anything cached about this user's finances (the AI adviser's facts)
      // must see the write on its next read. A write with no known user — a
      // background job under system context — counts as a change for everyone.
      if (shouldMarkUserData(model, operation)) {
        markUserDataChanged(isSystemContext() ? null : (getCurrentUserId() ?? null));
      }
      return result;

      async function runUserScoped() {
      // Already inside runInTransaction: `set_config` has been issued on THAT
      // transaction and, being transaction-local, applies to this query too.
      // Opening another transaction here would put the write on a different
      // connection, where the caller's rollback cannot reach it — which is
      // exactly how caller-level $transaction blocks silently stopped being
      // atomic for user-scoped models.
      if (isInTransaction()) {
        return query(args);
      }
      const userId = getCurrentUserId();
      const system = isSystemContext();
      if (!userId && !system) {
        // No ambient context → fall through to Prisma. RLS policies will
        // see `app.current_user_id` unset, evaluate `NULL = <row.userId>`
        // to NULL, and return zero rows. Write paths get "no rows returned"
        // / constraint errors. This is the fail-closed guarantee.
        return query(args);
      }
      // Neon serverless can stall briefly on cold pool checkouts. Default
      // `$transaction` waits 2s for a slot and 5s for tx execution — too
      // tight for Neon free-tier under concurrent page loads. Bump both.
      return await basePrisma.$transaction(
        async (tx) => {
          if (system) {
            await tx.$executeRaw(
              Prisma.sql`SELECT set_config('app.bypass_rls', 'on', true)`,
            );
          } else {
            await tx.$executeRaw(
              Prisma.sql`SELECT set_config('app.current_user_id', ${userId}, true)`,
            );
          }
          // Re-dispatch the operation onto the transaction client. Prisma's
          // delegate interfaces are structurally identical on `tx`, but not
          // typed generically — cast to `any` locally for the reflective
          // invocation.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const delegate = (tx as any)[modelToDelegate(model!)];
          return delegate[operation](args);
        },
        { maxWait: 15_000, timeout: 30_000 },
      );
      }
    },
  },
});

export type ExtendedPrismaClient = typeof extended;

export const prisma: ExtendedPrismaClient =
  globalForPrisma.prisma ?? extended;

if (env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

/**
 * Prisma delegate names are camelCase (e.g. `capitalGain`) while model names
 * used by $allOperations are PascalCase (`CapitalGain`). Convert.
 */
function modelToDelegate(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

/**
 * Run `fn` inside ONE transaction that carries the RLS session variable.
 *
 * Use this instead of `prisma.$transaction` anywhere the body touches a
 * user-scoped model. `prisma.$transaction` alone is not atomic for those
 * models: the $allOperations hook re-dispatches each operation onto its own
 * transaction on another connection, so the writes survive a rollback of the
 * outer block. Proven in test/invariants/transaction-atomicity.test.ts.
 *
 * Here the session variable is set once, up front, on the transaction the
 * callback actually uses; the hook then sees `inTransaction` and runs each
 * query inline on that same transaction. One connection, one transaction,
 * real atomicity, and RLS still enforced.
 */
export async function runInTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  opts: { maxWait?: number; timeout?: number } = {},
): Promise<T> {
  const userId = getCurrentUserId();
  const system = isSystemContext();

  return basePrisma.$transaction(
    async (tx) => {
      if (system) {
        await tx.$executeRaw(Prisma.sql`SELECT set_config('app.bypass_rls', 'on', true)`);
      } else if (userId) {
        await tx.$executeRaw(
          Prisma.sql`SELECT set_config('app.current_user_id', ${userId}, true)`,
        );
      }
      // No ambient context: deliberately set nothing. RLS then filters
      // everything out, which is the same fail-closed behaviour the hook has.
      return runWithTransactionFlag(() => fn(tx));
    },
    { maxWait: opts.maxWait ?? 15_000, timeout: opts.timeout ?? 30_000 },
  );
}
