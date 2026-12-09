# EveryPaisa — Architecture & Folder Map

Start here. This file tells you what every folder is for, where the code for any feature lives, the rules the code
must never break, and how the main subsystems work. For setup, running, tests, deploying and desktop releases see
[`README.md`](README.md). Those two files are the team docs; each `services/<feature>/README.md` adds a few lines
about its own folder.

## What this is

EveryPaisa is a web app for Indian investors to track their whole net worth: stocks, mutual funds, F&O, PF/PPF,
property, rentals, insurance, loans, vehicles and more. It also covers tax reports, accounting (Tally export), family
sharing and an AI assistant. It's a pnpm monorepo: a React frontend, an Express + Prisma API, and a shared
TypeScript package.

## Top-level folders

Paths are relative to the repo root.

| Path | What it is |
|---|---|
| `portfolioos/apps/web` | React 18 + Vite frontend (Tailwind, shadcn/ui, React Query, Zustand). |
| `portfolioos/packages/api` | Express + Prisma (PostgreSQL) + Bull (Redis) backend. The schema and migrations are in `prisma/`. |
| `portfolioos/packages/shared` | Types and helpers used by both web and api, imported as `@everypaisa/shared`: Decimal money, pricing, tax maths, and similar. |
| `portfolioos/eslint-plugin-everypaisa` | The project's own lint rules, for example no `parseFloat` on money and no silent `catch`. |
| `portfolioos/scripts` | Repo-level scripts: DB backup/restore, logo fetchers, and `feature-index.mjs` (regenerates the table below). |
| `extension/` | Browser extension that fetches PF/PPF passbooks from the user's browser. |
| `docs/` | Only the brand logo is tracked here. The folder is otherwise gitignored: design notes, plans, QA checklists and script reports stay local. |
| `CLAUDE.md` | Instructions for AI coding agents working in this repo. |

## How a request flows

```
apps/web/src/pages/<feature>/…            UI page (route table in apps/web/src/App.tsx)
  → apps/web/src/api/<feature>.api.ts     typed HTTP client (shared axios instance in api/client.ts)
  → packages/api/src/routes/<feature>.routes.ts       URL → handler, auth + validation middleware
       (every router is mounted in routes/index.ts; app setup in src/index.ts)
  → packages/api/src/controllers/<feature>.controller.ts   parse request, call service, shape response
  → packages/api/src/services/…           business logic, DB reads/writes
  → Prisma (lib/prisma.ts)                Postgres, with row-level security set per request (lib/requestContext.ts)
```

Background work runs as Bull jobs: `packages/api/src/jobs/*`, queued through `lib/queue.ts`, and started from
`src/index.ts`. Responses use one shape everywhere: `{ success, data }` or `{ success: false, error }` (see
`lib/response.ts`). Money crosses the API as strings and is handled as `Decimal` on both sides.

## API `src/` folders (`portfolioos/packages/api/src`)

| Folder | What goes here |
|---|---|
| `routes/` | One `<feature>.routes.ts` per area: URL definitions only. |
| `controllers/` | One `<feature>.controller.ts` per area: request → service → response. |
| `services/` | Business logic, one folder per feature (`services/<feature>/`), each with a short `README.md` saying what is in it. No loose files at this level. |
| `ingestion/` | Bringing data in from outside, with one sub-folder per source (Gmail, Zerodha, F&O brokers, Finfactor AA, CAS parser, MF Central, PF/PPF, vehicles, file imports) plus the LLM parser and the canonical-event pipeline. See the placement rule and `ingestion/README.md`. |
| `priceFeeds/` | Market-data fetchers: NSE/BSE bhavcopy, AMFI NAV, indices, FX, commodity, crypto. |
| `jobs/` | Bull workers and cron schedules. |
| `ai/` | AI assistant: Claude client, context building, prompts, tools. |
| `lib/` | Infrastructure used everywhere: prisma, queue, logger, errors, secrets, file storage, auth helpers. |
| `middleware/` | Express middleware: authenticate, rate limit, validation, upload, plan gating. |
| `config/` | `env.ts`, which validates environment variables at startup. |
| `schemas/` | Zod request schemas that are shared between routes. |
| `scripts/` | One-off operator scripts run with `tsx` (backfills, coverage reports). More operator scripts live in `packages/api/scripts/`. |
| `data/`, `types/` | Static reference data and ambient type declarations. |

## Where new code goes (placement rule)

- **`src/ingestion/<source>/`** holds code that *talks to an outside source and turns its data into our shapes*: fetching,
  scraping, OAuth clients, parsing, adapters. Sources include `gmail/`, `zerodha/`, `finfactor/`, `pf/`,
  `mfcentral/`, `mfMailback/`, `casparser/`, `vehicle/`, `fileImport/`, `fno/` and `llm/`. Shared pipeline pieces
  (`hash`, `pii`, `projection`, `templates`, `types.ts`) sit at the `src/ingestion/` root.
- **`src/services/<feature>/`** holds what the app *does* with data: business logic, DB reads and writes, maths, and
  workflows such as approvals, sessions and nudges.
- **`src/priceFeeds/`** holds market-data fetchers.
- A new API area adds `routes/<feature>.routes.ts` and `controllers/<feature>.controller.ts`, mounts the router in
  `routes/index.ts`, puts its logic in `services/<feature>/`, and adds a row to the feature index by re-running
  the generator.

## Web `src/` folders (`portfolioos/apps/web/src`)

| Folder | What goes here |
|---|---|
| `pages/<feature>/` | One folder per screen area. These are the route targets in `App.tsx`. |
| `components/` | Reusable UI. `ui/` holds shadcn primitives, `layout/` holds the app shell and sidebar, and the other folders are feature-specific widgets. |
| `api/` | Typed HTTP clients, one per backend area (`<feature>.api.ts`). Areas with several clients get a folder (`api/mf/`, `api/loans/`, `api/family/`, …); `client.ts` (the shared axios instance) stays at the root. |
| `stores/` | Zustand stores: auth, theme, privacy, family scope, acting-as. |
| `hooks/`, `lib/`, `context/` | Shared hooks, pure helpers (each with a colocated `.test.ts`), and React context. |
| `styles/`, `data/` | Global CSS and static data. |

## Tests

- **API:** tests live next to their source as `src/**/*.test.ts`, plus a mirrored tree under `packages/api/test/`
  (`test/services/…`, `test/routes/…`, `test/invariants/`, `test/regressions/`). They run against a real Postgres as
  the non-superuser `portfolioos_app` role so row-level security is exercised. See "Running the API tests" in
  `README.md`.
- **Web and shared:** colocated `*.test.ts(x)`, run with Vitest.
- To run everything: `pnpm -r run test` from `portfolioos/`. Run lint, typecheck and build the same way:
  `pnpm -r run lint && pnpm -r run typecheck && pnpm -r run build`.

## Moving or renaming files

Use the move tool. It runs `git mv` and rewrites every import, including `vi.mock(...)` and dynamic `import(...)`
paths that `tsc` doesn't check:

```bash
# moves.json: [{ "from": "src/services/x.service.ts", "to": "src/services/x/x.service.ts" }]   (dirs allowed)
pnpm --filter @everypaisa/api exec tsx scripts/moveFiles.ts --root . --map moves.json --scan src,test,scripts
pnpm --filter @everypaisa/api exec tsx scripts/moveFiles.ts --root . --scan src,test,scripts --check   # 0 = good
node scripts/feature-index.mjs --write      # from portfolioos/, refreshes the table below
# web app (alias imports): --root ../../apps/web --scan src --alias @/=src/
# On Windows Git Bash prefix the command with MSYS_NO_PATHCONV=1, or the shell mangles "@/" (the tool refuses it).
```

Also grep for the old path in non-TS files (the Dockerfile, `package.json` scripts, `__dirname` joins, docs).

## Feature index

This table is generated from the import graph by `node scripts/feature-index.mjs --write`. Don't edit it by hand.
There's one row per API route file. A dash means nothing matched by name, and some features use a different web
folder (for example `mf*` routes map to `pages/mf/` and `pages/mutualFunds/`).

<!-- feature-index:start -->
| Feature | Routes (`routes/`) | Controllers (`controllers/`) | Services / ingestion (`src/`) | Jobs (`jobs/`) | Web page (`pages/`) | Web client (`api/`) |
|---|---|---|---|---|---|---|
| accounting | `accounting.routes.ts` | `accounting.controller.ts` | `services/accounting/`, `services/receipts/` | — | `accounting/` | `accounting.api.ts` |
| adminLoanRates | `adminLoanRates.routes.ts` | `loanRates.controller.ts` | `services/loans/` | — | — | — |
| advisor | `advisor.routes.ts` | `advisor.controller.ts` | `services/advisor/` | — | `advisor/` | `advisor.api.ts` |
| aiAssistant | `aiAssistant.routes.ts` | — | `ai/cardStream.ts`, `ai/chatSessions.ts`, `ai/claudeClient.ts`, `ai/contextBuilder.ts`, `ai/conversationStore.ts`, `ai/knowledge/`, `ai/queryClassifier.ts`, `ai/rateLimit.ts`, `ai/suggestedQuestions.ts`, `ai/userFacts.ts` | — | — | `aiAssistant.api.ts` |
| alerts | `alerts.routes.ts` | `alerts.controller.ts` | `services/notifications/` | `alertJobs.ts` | `alerts/` | `alerts.api.ts` |
| analytics | `analytics.routes.ts` | `analytics.controller.ts` | `ingestion/llm/`, `services/analytics/`, `services/insights/`, `services/mf/` | `mfProseJob.ts`, `priceJobs.ts` | `analytics/` | `analytics.api.ts` |
| assets | `assets.routes.ts` | `assets.controller.ts` | `priceFeeds/amfi.service.ts`, `priceFeeds/bseUniverse.service.ts`, `priceFeeds/commodity.service.ts`, `priceFeeds/corporateActions.service.ts`, `priceFeeds/crypto.service.ts`, `priceFeeds/fx.service.ts`, `priceFeeds/nseUniverse.service.ts`, `priceFeeds/router.service.ts`, `priceFeeds/yahoo.service.ts`, `services/holdings/` | `priceJobs.ts`, `startupSync.ts` | — | `assets.api.ts` |
| auth | `auth.routes.ts` | `auth.controller.ts` | `services/account/`, `services/auth/`, `services/security/` | `accountDeletionJob.ts`, `piiAtRestJobs.ts`, `securityAlertJobs.ts` | `auth/` | `auth.api.ts` |
| bankAccounts | `bankAccounts.routes.ts` | `bankAccounts.controller.ts` | `services/banking/` | — | `bankAccounts/` | `bankAccounts.api.ts` |
| billing | `billing.routes.ts` | — | `services/auth/`, `services/billing/` | — | — | `billing.api.ts` |
| ca | `ca.routes.ts` | `ca.controller.ts`, `caAccounting.controller.ts` | `services/accounting/`, `services/ca/`, `services/holdings/`, `services/imports/`, `services/tax/` | `importWorker.ts`, `mailboxPoller.ts`, `pfFetchWorker.ts` | `ca/`, `cas/` | `ca.api.ts` |
| canonicalEvents | `canonicalEvents.routes.ts` | `canonicalEvents.controller.ts` | `services/imports/` | — | — | `imports/canonicalEvents.api.ts` |
| cas | `cas.routes.ts` | `cas.controller.ts` | — | — | `ca/`, `cas/` | `imports/cas.api.ts` |
| cashflows | `cashflows.routes.ts` | `cashflows.controller.ts` | `services/analytics/` | — | `cashflows/` | `cashflows.api.ts` |
| connect | `connect.routes.ts` | — | `services/mcp/` | `mcpCleanupJob.ts` | `connect/` | `connect.api.ts` |
| connectors | `connectors.routes.ts` | `connectors.controller.ts` | `ingestion/zerodha/` | — | `connectors/` | `connectors.api.ts` |
| corporateActions | `corporateActions.routes.ts` | `corporateActions.controller.ts` | `priceFeeds/corporateActions.service.ts`, `services/corporateActions/` | `corporateActionApplyJob.ts`, `priceJobs.ts` | `corporateActions/` | `corporateActions.api.ts` |
| creditCards | `creditCards.routes.ts` | `creditCards.controller.ts` | `services/banking/` | — | `creditCards/` | `creditCards.api.ts` |
| dashboard | `dashboard.routes.ts` | — | `services/analytics/` | `netWorthSnapshotJob.ts` | `dashboard/` | `dashboard.api.ts` |
| documentSorter | `documentSorter.routes.ts` | `documentSorter.controller.ts` | `services/documents/` | `docSortWorker.ts` | `documentSorter/` | `documentSorter.api.ts` |
| documents | `documents.routes.ts` | `document.controller.ts` | `services/documents/`, `services/reports/` | — | — | `documents.api.ts` |
| emi | `emi.routes.ts` | `emi.controller.ts` | `services/loans/` | — | `emi/` | `loans/emi.api.ts` |
| families | `families.routes.ts` | `familyDashboard.controller.ts` | `services/family/` | — | — | `family/families.api.ts` |
| finfactor | `finfactor.routes.ts` | `finfactor.controller.ts` | `ingestion/finfactor/` | — | — | `finfactor.api.ts` |
| fo | `fo.routes.ts` | `fo.controller.ts`, `brokerOauth.controller.ts` | `ingestion/fno/`, `priceFeeds/nseOptionChain.service.ts`, `services/fo/`, `services/reports/` | `priceJobs.ts` | — | `fo.api.ts` |
| forex | `forex.routes.ts` | `forex.controller.ts` | `priceFeeds/fx.service.ts`, `services/forex/` | `priceJobs.ts`, `startupSync.ts` | `forex/` | `forex.api.ts` |
| gmail | `gmail.routes.ts` | `gmail.controller.ts` | `ingestion/gmail/` | `mailboxPoller.ts` | — | `gmail/gmail.api.ts` |
| gmailScan | `gmailScan.routes.ts` | `gmailScan.controller.ts` | `services/gmail/` | `gmailScanWorker.ts` | — | `gmail/gmailScan.api.ts` |
| goals | `goals.routes.ts` | `goals.controller.ts` | `services/goals/` | — | `goals/` | `goals.api.ts` |
| imports | `imports.routes.ts` | `imports.controller.ts` | `services/imports/`, `services/security/` | `benchmarkPriceJob.ts`, `importWorker.ts`, `loanRatesJob.ts`, `mailboxPoller.ts`, `mfFactsheetJob.ts`, `mfMetadataJob.ts`, `mfMetricsJob.ts`, `mfNavAdjustmentJob.ts`, `mfNavHistoryBackfillJob.ts`, `mfPeerRankJob.ts`, `mfReconciliationJob.ts`, `mfScoreJob.ts`, `pfFetchWorker.ts`, `piiAtRestJobs.ts`, `riskFreeRateJob.ts` | `imports/` | `imports/imports.api.ts` |
| income | `income.routes.ts` | `income.controller.ts` | `services/income/` | — | `income/` | `income.api.ts` |
| ingestion | `ingestion.routes.ts` | `ingestion.controller.ts` | `ingestion/llm/` | `mfProseJob.ts` | `ingestion/` | `imports/ingestion.api.ts` |
| ingestionFailures | `ingestionFailures.routes.ts` | `ingestionFailures.controller.ts` | `services/imports/` | `benchmarkPriceJob.ts`, `loanRatesJob.ts`, `mfFactsheetJob.ts`, `mfMetadataJob.ts`, `mfMetricsJob.ts`, `mfNavAdjustmentJob.ts`, `mfNavHistoryBackfillJob.ts`, `mfPeerRankJob.ts`, `mfReconciliationJob.ts`, `mfScoreJob.ts`, `pfFetchWorker.ts`, `riskFreeRateJob.ts` | — | `imports/ingestionFailures.api.ts` |
| insurance | `insurance.routes.ts` | `insurance.controller.ts`, `insuranceCoverage.controller.ts` | `services/insurance/` | `insuranceJobs.ts` | `insurance/` | `insurance/insurance.api.ts` |
| intelligence | `intelligence.routes.ts` | `intelligence.controller.ts` | `services/analytics/` | — | `intelligence/` | `intelligence.api.ts` |
| legacy | `legacy.routes.ts` | `legacy.controller.ts` | `services/legacy/`, `services/notifications/` | — | `legacy/` | `legacy/legacy.api.ts` |
| loanRates | `loanRates.routes.ts` | `loanRates.controller.ts` | `services/loans/` | — | — | `loans/loanRates.api.ts` |
| loans | `loans.routes.ts` | `loans.controller.ts` | `services/loans/` | `loanChecksJob.ts` | `loans/` | `loans/loans.api.ts` |
| loansGiven | `loansGiven.routes.ts` | `loansGiven.controller.ts` | `services/loans/` | — | — | `loans/loansGiven.api.ts` |
| mailboxes | `mailboxes.routes.ts` | `mailboxes.controller.ts` | `ingestion/gmail/` | `mailboxPoller.ts` | `mailboxes/` | `mailboxes.api.ts` |
| managedProfiles | `managedProfiles.routes.ts` | — | `services/family/` | — | — | `family/managedProfiles.api.ts` |
| mcp | `mcp.routes.ts` | — | `services/mcp/` | `mcpCleanupJob.ts` | — | — |
| mcpOAuth | `mcpOAuth.routes.ts` | — | `services/mcp/` | `mcpCleanupJob.ts` | — | — |
| mfAnalytics | `mfAnalytics.routes.ts` | `mfAnalytics.controller.ts`, `mfFindings.controller.ts` | `services/mf/` | `mfMetricsJob.ts`, `mfPeerRankJob.ts`, `mfScoreJob.ts` | — | `mf/mfAnalytics.api.ts` |
| mfCasMailback | `mfCasMailback.routes.ts` | `mfCasMailback.controller.ts` | `services/mf/` | — | — | `mf/mfCasMailback.api.ts` |
| mfCasparser | `mfCasparser.routes.ts` | `mfCasparser.controller.ts` | `ingestion/casparser/`, `services/mf/` | — | — | `mf/mfCasparser.api.ts` |
| mfCentral | `mfCentral.routes.ts` | `mfCentral.controller.ts` | `services/mf/` | — | — | `mf/mfCentral.api.ts` |
| mfPortfolio | `mfPortfolio.routes.ts` | `mfPortfolio.controller.ts` | `services/family/`, `services/mf/` | — | — | — |
| mfQualitativeFacts | `mfQualitativeFacts.routes.ts` | `mfQualitativeFacts.controller.ts` | — | — | — | `mf/mfQualitativeFacts.api.ts` |
| monitoredSenders | `monitoredSenders.routes.ts` | `monitoredSenders.controller.ts` | `services/gmail/` | — | — | `gmail/monitoredSenders.api.ts` |
| notifications | `notifications.routes.ts` | `notificationConfig.controller.ts`, `alertPrefs.controller.ts` | `services/notifications/` | — | — | `notifications.api.ts` |
| pf | `pf.routes.ts` | `pf.controller.ts` | `ingestion/pf/`, `services/account/`, `services/holdings/`, `services/pf/` | `pfFetchWorker.ts`, `pfNudgeJob.ts` | `pf/` | `pf.ts` |
| portfolioGroups | `portfolioGroups.routes.ts` | `portfolioGroup.controller.ts` | `services/holdings/` | — | — | `portfolioGroups.api.ts` |
| portfolios | `portfolios.routes.ts` | `portfolio.controller.ts` | `services/holdings/` | — | `portfolios/` | `portfolios.api.ts` |
| propertyMedia | `propertyMedia.routes.ts` | `propertyMedia.controller.ts` | `services/realEstate/` | — | — | `realEstate/propertyMedia.api.ts` |
| realEstate | `realEstate.routes.ts` | `realEstate.controller.ts` | `services/realEstate/` | — | `realEstate/` | `realEstate/realEstate.api.ts` |
| rental | `rental.routes.ts` | `rental.controller.ts`, `rentalReminders.controller.ts` | `services/charts/`, `services/rental/`, `services/reports/` | `rentalJobs.ts` | `rental/` | `rental/rental.api.ts` |
| reports | `reports.routes.ts` | `reports.controller.ts` | `services/accounting/`, `services/analytics/`, `services/ca/`, `services/charts/`, `services/integrity/`, `services/reportBuilder/`, `services/reports/`, `services/security/`, `services/tax/` | `dataIntegrityJob.ts`, `piiAtRestJobs.ts` | `reports/` | `reports.api.ts` |
| split | `split.routes.ts` | `split.controller.ts` | `services/split/` | `splitDigestJobs.ts`, `splitShareLinkReconcileJob.ts` | `split/` | `split.api.ts` |
| tax | `tax.routes.ts` | `tax.controller.ts`, `fmv.controller.ts` | `services/charts/`, `services/reportBuilder/`, `services/reports/`, `services/security/`, `services/tax/` | `piiAtRestJobs.ts` | `tax/` | `tax.api.ts` |
| transactions | `transactions.routes.ts` | `transaction.controller.ts`, `transactionPhotos.controller.ts` | `services/holdings/`, `services/imports/`, `services/realEstate/` | — | `transactions/` | `transactions.api.ts` |
| userPreferences | `userPreferences.routes.ts` | `userPreferences.controller.ts` | `services/account/` | — | — | `userPreferences.api.ts` |
| valuation | `valuation.routes.ts` | `valuation.controller.ts` | `services/valuation/` | — | — | `valuation.api.ts` |
| vehicles | `vehicles.routes.ts` | `vehicles.controller.ts` | `ingestion/vehicle/`, `priceFeeds/fuel.service.ts`, `priceFeeds/fuelStates.ts`, `services/security/`, `services/vehicles/` | `piiAtRestJobs.ts`, `priceJobs.ts`, `vehicleJobs.ts` | `vehicles/` | `vehicles.api.ts` |
| will | `will.routes.ts` | `will.controller.ts` | `services/will/` | `willReviewJob.ts` | `will/` | `will.api.ts` |
<!-- feature-index:end -->

## Process roles (`PROCESS_ROLE`)

One image, three modes (`packages/api/src/lib/processRole.ts`, wired in `src/index.ts`):

| Role | Serves API | Runs cron / queue workers / startup sync |
|---|---|---|
| `all` (default) | yes | yes — the original single-service layout |
| `web` | yes | no — scale to as many replicas as needed |
| `worker` | no (`/health`, `/ready` only) | yes — run **exactly one** replica |

Three in-memory queues are filled by requests and drained in the same process (MF analysis, MF
narration, policy-check narration). They start in **every** role (`startRequestDrivenQueues`), so a
`web` replica never queues work it will not run. Everything else with a schedule is in
`startBackgroundJobs`. Known limit when split: `userDataVersion` (AI-adviser cache key) is per
process, so a write made by the worker is seen by the web cache only when its time limit expires.

To split on Railway: add a service from `railway-worker.toml` with `PROCESS_ROLE=worker` and the same
variables as the API, then set `PROCESS_ROLE=web` on the API service. Deploy the worker first, so there
is never a moment with no job runner.

## Result cache (`lib/resultCache.ts`)

Redis cache for five heavy read calls that recompute a user's whole history per request: `getKpis`,
`getCgByFy`, `getAssetClassXirr` (analytics) and `getPortfolioSummary`, `getPortfolioHoldings`. On a
12k-transaction user a hit is 1-3 ms instead of 0.45-2 s. Rules, in order of importance:

1. **Per acting user.** The key contains the user the request runs as, so a result computed under one
   user's database access is never served to another. No acting user = no caching. Access checks
   (`ensureReadable`) still run on every call; only the computation is cached.
2. **A user's own writes are visible on the next read, on every server.** The Prisma write hook
   (`userDataVersion.ts`) bumps `rcv:<userId>` in Redis (batched 150 ms); the version is in the key.
3. **Writes the hook cannot attribute are bounded by the 60 s TTL**: background jobs (system context)
   and a family member editing a shared portfolio.
4. **Fails open.** Redis down or slow (250 ms command timeout) = compute directly. The first cached call
   in a fresh process only opens the connection and computes uncached.

Only plain-JSON results may be cached (a hit goes through `JSON.parse`: a Decimal or Date would become
a string). Off in tests; `RESULT_CACHE=off` bypasses it in any environment.
Measure with `pnpm exec tsx scripts/perfBench.ts` against a throwaway local DB.

## Rules the code must never break

Most of the architecture exists to enforce these, and most past bugs broke one of them.

1. **Money is never a JavaScript number.**
   - Internally money is a `Decimal` (decimal.js). At the API boundary it is a decimal string: branded
     `Money`/`Quantity` types in `packages/shared/src/decimal.ts`.
   - Produce values with `serializeMoney`, and call `toDecimal` before any arithmetic.
   - Column precision: money `Decimal(18,4)`, quantity `Decimal(18,6)`.
   - `parseFloat`/`Number()` on money is a lint error.
2. **Holdings are derived, never edited.**
   - `Transaction` rows are the source of truth. `HoldingProjection` is rebuilt by replaying them (FIFO) in
     `services/holdings/holdingsProjection.ts`.
   - Any transaction write triggers a recompute for that asset. `assetKey` identifies an instrument.
   - The old `Holding` table is frozen.
   - F&O lives separately in `DerivativePosition`.
3. **Every ingestion path is idempotent.**
   - Each source document gets a deterministic `sourceHash`, enforced by unique constraints.
   - Re-polling a mailbox, restarting a worker or re-uploading a file never double-counts.
4. **Tenant isolation is enforced by Postgres.** `where: { userId }` is a convenience; row-level security is the
   guarantee, and it fails closed (see below).
5. **Failures are recorded, never swallowed.**
   - Every parse or fetch failure writes an `IngestionFailure` row (the dead-letter queue), shown to the user at
     `/import/failures`.
   - Empty or console-only `catch` blocks are a lint error.

Rules that follow from these:

- **Wrap every async Express handler in `asyncHandler`** (`middleware/validate.ts`). Without it, a rejected promise
  kills the process. In production that once showed up as a misleading CORS error.
- **Use `runInTransaction` (`lib/prisma.ts`), not `prisma.$transaction`, for user-scoped models.** The RLS hook runs
  each query on its own connection, so `$transaction` is silently **not atomic** for them.
- **Adding an RLS policy and adding the model to `USER_SCOPED_MODELS` are one change.**
  - A policied table that isn't registered returns zero rows and fails every write under the app role.
  - `test/invariants/user-scoped-coverage.test.ts` enforces this.
- **Market reference data stays shared.** Stock, NAV, FX and MF-scheme tables are deliberately not user-scoped.
  Putting one behind a policy makes every job see an empty feed.
- **In visibility caps, `null` means unrestricted and `[]` means deny-all.** Mixing them up is a fail-open bug, and
  it has shipped once.
- **A partial view must say so.** A restricted family view shows "not shared with you", never ₹0 or an empty
  section. Use the components in `pages/family/widgets/RestrictedNotice.tsx`.
- **Types come from `@everypaisa/shared`.** Never redeclare an API shape in the web app; local copies hide drift from
  `tsc`. Rebuild `packages/shared` after editing it.
- **ESM with NodeNext:** relative imports need the `.js` extension, even in `.ts` files.

## Row-level security

- **Policies.** Migration `20260421140000_phase_4_5_rls` enables `FORCE ROW LEVEL SECURITY` on every user-scoped
  table.
  - A row is visible when `"userId" = current_setting('app.current_user_id')`, or when `app.bypass_rls` is on.
  - Child tables check through their parent.
- **Request context.** `lib/requestContext.ts` holds it in AsyncLocalStorage:
  - `enterUserContext(id)` is used by the auth middleware and tests.
  - `runAsUser(id, fn)` is for jobs.
  - `runAsSystem(fn)` is break-glass, for price refreshes and schedulers.
- **The Prisma hook.** A `$allOperations` hook in `lib/prisma.ts` sets `app.current_user_id` inside a short
  transaction for every model in `USER_SCOPED_MODELS`. With no context it does nothing, so the policy returns
  **zero rows**. That's the fail-closed guarantee, not a bug.
- **Roles.** The runtime connects as `portfolioos_app` (`NOSUPERUSER NOBYPASSRLS`). Migrations run as the owner
  through `DIRECT_URL`.
- **Exemptions.** `RefreshToken` and `PasswordResetToken` are exempt; they're read before the caller has an
  identity, and the single-use secret is their protection.
- **Tests.** Tests must run service calls inside `scope.runAs(...)` (`test/helpers/db.ts`). Otherwise RLS returns
  nothing, which looks like a logic bug.

## Auth

- **Tokens.** The API issues a short-lived access token and a refresh token (`RefreshToken` table).
  `issueSession(user)` in `services/auth/auth.service.ts` is shared by register, login, refresh and Google sign-in.
- **Request context.** `authenticate` uses `enterUserContext` (`ALS.enterWith`), not `run(cb)`, so callback-based
  middleware such as multer keeps the user context.
- **Two-factor.** TOTP with backup codes. The CA workspace and admin actions require it.
- **Web client.** The web `api/client.ts` refreshes on a 401 with one shared in-flight request, so many 401s cause one
  refresh.

## Family layer

- **Model.** `Family` → `FamilyMember`:
  - roles `OWNER` / `CONTRIBUTOR` / `VIEWER`
  - status `ACTIVE` / `PENDING` / `REVOKED`
  - per-member caps `visibleAssetClasses` and `visibleCategories`
- **One source of authority.** `services/family/familyScope.service.ts` is the only module that reads `FamilyMember`.
  Everything else consumes its `EffectiveScope`: who the caller may read and write, plus the caps.
- **Personal view vs family view.** The personal view shows your own data. The family view is the union of every
  active member's data plus family-shared items, filtered by the caller's caps. `OWNER` sees everything, and
  `VIEWER` is read-only.
- **Choosing the view.** The web app requests the family view with the `X-Viewing-As-Family` header. The server
  re-checks membership, and a forged header is a `ForbiddenError`.
- **Managed members.** Relatives without their own login are managed through `X-Act-As`.
- **Household figures.** These come from `services/family/familyAggregate.service.ts`. A member page is derived from
  the same aggregates, so it can't disagree with the household dashboard.

## Plans and entitlements

- `packages/shared/src/entitlements.ts` is the only feature→plan map. The API's `requireFeature` and the web's
  `useEntitlement` / `<LockedFeature>` both read it; never duplicate it.
- The tiers form a ladder: `FREE < PLUS < FAMILY < PRO_ADVISOR`.
- The admin role does **not** bypass plan gates. To see everything, an admin sets their own plan.
- Payments go through Razorpay (`services/billing/`). The user binding lives in the order `notes` and is re-verified
  on the server.

## Data model

`packages/api/prisma/schema.prisma` holds about 200 models. Main groups:

- **Identity and access:** `User`, tokens, `Family*`, `AuditLog`, `AppSetting`.
- **Portfolio core:** `Portfolio`, `Transaction`, `HoldingProjection`, `CapitalGain`, `CashFlow`.
- **Market reference data:** stock/MF masters and prices, `FXRate`, `CorporateAction`, the MF analytics tables. Not
  user-scoped.
- **F&O:** `FoInstrument`, `DerivativePosition`.
- **Accounting:** `Account`, `Voucher`, `VoucherEntry`.
- **Ingestion:** `ImportJob`, `CanonicalEvent`, `LearnedTemplate`, `MonitoredSender`, `IngestionFailure`,
  `MailboxAccount`, `AaConsent`.
- **Other assets and liabilities:** vehicles, rentals, owned property, insurance, bank accounts, cards, loans,
  forex, PF.
- **Planning:** goals, income, snapshots, alerts, documents.
- **AI and advice:** chat sessions, usage, `Advisor*`, `FundScoreSnapshot`.

## Main subsystems

**Transactions and capital gains.**
- Writing a transaction triggers a FIFO replay into holdings and `CapitalGain` rows.
- `services/tax/capitalGains.service.ts` implements Indian capital-gains law: STCG/LTCG, §112A grandfathering, and
  indexation from the single `CII_BY_FY` table in shared.
- A missing cost inflation index returns `status: 'cii_unavailable'`, never a silently higher gain.

**Email ingestion** (`ingestion/gmail/pipeline.ts`).
- **Flow:** a mailbox poll or whole-inbox scan finds financial emails.
  - If a learned template matches, values are extracted deterministically.
  - Otherwise Claude (tool use) extracts them.
  - The result is a `CanonicalEvent` (parsed, pending review or archived). The user reviews it, or a trusted sender
    auto-commits.
  - `ingestion/projection.ts` then writes a transaction or cash flow inside one transaction.
- **Templates.** After enough agreeing samples a template is promoted, and later emails from that sender skip the
  LLM.
- **Auto-commit.** A sender becomes auto-commit only after the user clicks to allow it.
- **When the LLM can't run.** If the LLM is disabled or over budget, the email lands in the dead-letter queue or is
  archived. It is never dropped.

**File imports** (`ingestion/fileImport/`). Contract notes, CAS PDFs and CSVs run on the Bull `importWorker`.
Password-protected PDFs are retried with the user's saved passwords.

**Mutual funds.**
- **Data sources:** CAS files, Gmail, the CAMS/KFintech mailback, the CASParser API and MF Central
  (`ingestion/mfMailback`, `casparser`, `mfcentral`).
- **MF analytics** (`services/mf/mfAnalytics/`) scores each scheme against its SEBI category and analyses the
  portfolio. Deterministic rules run over immutable facts, and the LLM only writes the prose.
- **Reference vs user data.** Scheme tables are reference data; `MfAnalysisRun`, `MfFinding` and `MfFundVerdict` are
  user data.
- **Append-only.** Scores and verdicts are never edited. A re-run writes a new row with its `methodologyVersion`.

**Advice and the legal gate.**
- `services/advisor/` works the same way: rules receive immutable facts and never query, and the LLM never picks a
  fund. A prose check rejects any name or number the engine didn't produce.
- **Named-fund advice needs all three:**
  - `RIA_VERDICTS_ENABLED=true`
  - a signed-off ranking methodology with fresh scores
  - a current risk profile

  If any is missing, advice stays at category level and the reason is recorded.
- **Boot check.** With the flag on, the API refuses to boot unless AMFI TER/AUM coverage clears the methodology's
  threshold.
- **`RIA_VERDICTS_ENABLED` stays `false` until the RIA registration is confirmed.** Turning it on is a legal decision,
  not a config tidy-up.
- **No sell recommendations yet.** `REPLACEMENT_EXPECTED_EDGE` stays `null` until a backtest measures it, so no "sell
  this fund" recommendation can be issued.
- **Tax rate.** Tax savings use the statutory capital-gains rate, never the income-tax slab.

**Provident fund.**
- EPFO has no consent API, so EPF and PPF use portal automation (`ingestion/pf/`): seven PPF bank adapters plus EPFO.
- Each adapter is split into a pure, tested `.parse.ts` and a `.v1.ts` that drives the page.
- **Prompts.** Captchas and OTPs are relayed to the user over SSE (`lib/sseHub.ts`), never to a solving service.
- **Rate limits.** UAN lookups and password resets are rate-limited, and their personal inputs are never stored.
- **Extension mode.** The browser extension can do the fetch from the user's own browser.

**Account Aggregator** (`ingestion/finfactor/`, Finvu).
- The integration is wired, but its screens are hidden for now.
- AA covers deposits, equities, MF, NPS and insurance only. EPF, PPF, bonds, cards, F&O, post office and property
  need the scrapers or manual entry.

**Vehicles and property.**
- **Vehicle lookups** (`ingestion/vehicle/`) try an ordered chain of sources.
- **Vehicle valuation** (`ingestion/valuation/`) falls back to a depreciation model.
- **Property capital gains.** Owned property has its own capital-gains model, with FMV overrides for §55(2)(ac).

**Reports** (`services/reportBuilder/`). Statements, special reports that match the legacy desktop layouts, and the
Tally XML export. The catalogue beyond the basics needs the `TAX_REPORT_CATALOG` plan.

**AI assistant** (`src/ai/`).
- The Claude client, context builder, knowledge library, model router and chat sessions live here.
- **Limits.** There's a per-user daily usage cap and a monthly LLM spend budget.
- **No user identity.** User identity is stripped before anything reaches the model.

## Price feeds and jobs

- **Price feeds.** `priceFeeds/router.service.ts` sends each quote request to the right source:
  - NSE/BSE (equity, F&O bhavcopy, live quotes)
  - AMFI (NAVs, TER/AUM)
  - Yahoo (foreign equity)
  - crypto, FX, commodity (gold/silver), fuel
  - corporate actions

  `services/holdings/priceStaleness.ts` decides when a quote is too old to show as live.
- **Jobs.** `src/jobs/` holds Bull workers and cron schedules, started from `src/index.ts` according to
  `PROCESS_ROLE` (see above). They include price refreshes, imports, mailbox polling, Gmail scans, net-worth
  snapshots, F&O expiry close, PF fetches, alerts, and the nightly MF chain (benchmarks → NAV adjustment → metrics →
  peer rank → scores).
- **Bull timeouts.** Bull's job timeout and lock are 5 minutes each (`lib/queue.ts`). If the lock is shorter than
  the real run time, Bull re-runs the job.

## Frontend

- **Routes.** Every route is in `App.tsx`; authenticated routes render inside the protected `AppShell`. Pages are
  lazy-loaded and preloaded on hover.
- **Server state** uses React Query. Query keys are shared constants, so an invalidation reaches every consumer.
- **Client state** uses Zustand stores: auth, family scope, acting-as, theme, privacy blur.
- **API clients.** There's one typed client per area over the shared axios instance in `api/client.ts`.
- **Money.** Money is displayed with `<Money>`/`formatINR`. `moneyToNumber` is only for chart geometry.

## Conventions

- **Errors** are typed classes in `lib/errors.ts`, mapped to status codes by `errorHandler`.
- **Responses** use `ok()` / `created()` / `noContent()` / `error()` from `lib/response.ts`.
- **Adapters.** A pure, tested `.parse.ts` is kept apart from the side-effecting `.v1.ts`. A portal change becomes a
  new version, never an edit to a tested file.
- **Fixtures.** Every parser ships at least five golden fixtures built from anonymised real inputs, and every
  fixture folder has a `README.md` saying where its data came from.
- **Logging.** Sensitive actions (logins, PII views, exports, OAuth grants) write an `AuditLog` row.
- **Comments** explain why, not what. The code deliberately comments heavily on decisions that look wrong without
  context.

## Known gaps

- **EPFO selectors.** The selectors for UAN lookup and password reset have not been verified against the live
  portal.
- **Missing fund data.** Benchmark TRI, inception date, manager tenure and exit load aren't ingested yet. Each fund
  records its gaps in `FundScoreSnapshot.dataGaps` instead of using defaults.
- **Fund-name join.** AMFI's TER file has no scheme code or ISIN, so it joins on the normalised scheme name.
- **No consent source.** Credit cards, bonds, post office and property have no consent-based data source in India;
  they rely on manual entry or statement parsing.
- **Old holdings table.** The legacy `Holding` table is still in the schema, pending a drop migration.
