import './lib/zodConfig.js';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { pinoHttp } from 'pino-http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { standardLimiter } from './middleware/rateLimit.js';
import { registerRoutes } from './routes/index.js';
import { prisma } from './lib/prisma.js';
import { startPriceJobs } from './jobs/priceJobs.js';
import { startImportWorker } from './jobs/importWorker.js';
import { registerGmailScanWorker } from './jobs/gmailScanWorker.js';
import { registerDocSortWorker } from './jobs/docSortWorker.js';
import { runStartupSync } from './jobs/startupSync.js';
import { startMailboxPoller, stopMailboxPoller } from './jobs/mailboxPoller.js';
import { startVehicleJobs } from './jobs/vehicleJobs.js';
import { startCatalogJobs } from './jobs/catalogJobs.js';
import { startRentalJobs } from './jobs/rentalJobs.js';
import { startInsuranceJobs } from './jobs/insuranceJobs.js';
import { startGmailScanJobs } from './jobs/gmailScanJobs.js';
import { startAccountDeletionJob } from './jobs/accountDeletionJob.js';
import { startPiiAtRestJobs } from './jobs/piiAtRestJobs.js';
import { startKeyRotationJobs } from './jobs/keyRotationJobs.js';
import { startSecretRotationJobs } from './jobs/secretRotationJobs.js';
import { startAlertJobs } from './jobs/alertJobs.js';
import { startIncomeReceiptJob } from './jobs/incomeReceiptJob.js';
import { startSupportInboxJob } from './jobs/supportInboxJob.js';
import { startWillReviewJob } from './jobs/willReviewJob.js';
import { startMcpCleanupJob } from './jobs/mcpCleanupJob.js';
import { startNetWorthSnapshotJob } from './jobs/netWorthSnapshotJob.js';
import { startDataIntegrityJob } from './jobs/dataIntegrityJob.js';
import { runIngestionRecovery } from './services/imports/ingestionRecovery.service.js';
import { startFundScoringJob } from './jobs/fundScoring.job.js';
import { assertNamedFundReleaseGate } from './services/advisor/fundRanking/releaseGate.js';
import { evaluateDbRole, readDbRoleFacts } from './lib/dbRoleGuard.js';
import { startFoExpiryJob } from './jobs/foExpiryClose.job.js';
// MF analytics layer (docs/mf-analytics/). Ordering below is load-bearing, not
// cosmetic — see the comment at the call sites.
import { startMfNavAdjustmentJob } from './jobs/mfNavAdjustmentJob.js';
import { startMfMetricsJob } from './jobs/mfMetricsJob.js';
import { startMfPeerRankJob } from './jobs/mfPeerRankJob.js';
import { startMfMetadataJob } from './jobs/mfMetadataJob.js';
import { startMfNavHistoryBackfillJob } from './jobs/mfNavHistoryBackfillJob.js';
import { startBenchmarkPriceJob } from './jobs/benchmarkPriceJob.js';
import { startRiskFreeRateJob } from './jobs/riskFreeRateJob.js';
import { startMfReconciliationJob } from './jobs/mfReconciliationJob.js';
import { startMfAnalysisJob } from './jobs/mfAnalysisJob.js';
import { startMfProseJob } from './jobs/mfProseJob.js';
import { startMfOpsAlertsJob } from './jobs/mfOpsAlertsJob.js';
import { startMfScoreJob } from './jobs/mfScoreJob.js';
import { startLoanRatesJob } from './jobs/loanRatesJob.js';
import { startCpiJob } from './jobs/cpiJob.js';
import { startSpendingJob } from './jobs/spendingJob.js';
import { startRawFilePurgeJob } from './jobs/rawFilePurgeJob.js';
import { startActOnItJob } from './jobs/actOnItJob.js';
import { closeQueues } from './lib/queue.js';
import { initSentry, Sentry } from './lib/sentry.js';
import { startPolicyCheckJobWorker } from './jobs/policyCheckJob.js';
import { startPolicyProseJob } from './jobs/policyCheckProseJob.js';
import { makeOriginCheck } from './lib/corsOrigins.js';
import { mcpCors, mcpOAuthRouter } from './routes/mcpOAuth.routes.js';
import { mcpRouter } from './routes/mcp.routes.js';
import { apiSandbox } from './lib/apiSandbox.js';
import { redactUrl } from './lib/redactUrl.js';
import { auditDownloads } from './lib/auditDownloads.js';
import { startSecurityAlertJobs } from './jobs/securityAlertJobs.js';
import { sweepOrphanWillDocuments } from './services/will/willOrphanSweep.js';
import cron from 'node-cron';
import { makeReadyHandler } from './lib/health.js';
import { createShutdown } from './lib/shutdown.js';
import { resolveProcessRole } from './lib/processRole.js';
import { startPfFetchWorker } from './jobs/pfFetchWorker.js';
import { startPfNudgeJob } from './jobs/pfNudgeJob.js';
import { startSplitShareLinkReconcileJob } from './jobs/splitShareLinkReconcileJob.js';
import { startSplitDigestJobs } from './jobs/splitDigestJobs.js';
import { startWeeklyDigestJob } from './jobs/weeklyDigestJob.js';
import { startLegacyTransferJob } from './jobs/legacyTransferJob.js';

// Initialise Sentry BEFORE building the Express app so auto-instrumentation
// wraps all request handling. No-ops if SENTRY_DSN is not set.
initSentry();

const app = express();

app.disable('x-powered-by');

// Railway terminates TLS and proxies every request, so the socket's remote
// address is the edge, not the client. Without this, `req.ip` — which
// express-rate-limit keys on — is identical for all traffic: one shared
// bucket, so a single abuser exhausts everyone's login attempts and no
// attacker is ever isolated. `1` = trust exactly one proxy hop; do not use
// `true`, which trusts a client-supplied X-Forwarded-For outright and makes
// the limiter trivially spoofable.
app.set('trust proxy', 1);

// Gzip JSON responses (holdings, analytics lists are large and repetitive). The browser talks to
// this origin directly, so nginx's gzip never sees these. Event streams (AI chat) are excluded:
// compressing them would buffer tokens until the response ends.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      const type = String(res.getHeader('Content-Type') ?? '');
      if (type.includes('text/event-stream')) return false;
      return compression.filter(req, res);
    },
  }),
);

app.use(
  helmet({
    // This process serves JSON only (the SPA is a separate nginx origin), so
    // a CSP here protects nothing the SPA's own CSP does not. Left off
    // deliberately rather than by omission.
    contentSecurityPolicy: false,
    // Six months, and let the edge decide about preload.
    hsts: { maxAge: 15_552_000, includeSubDomains: true, preload: false },
  }),
);
// AI Connector endpoints: any origin, no credentials (bearer only). Must run
// before the global CORS so a browser preflight from the MCP Inspector is
// answered here instead of being refused by the frontend allow-list.
app.use(['/mcp', '/oauth', '/.well-known'], mcpCors);
const isOriginAllowed = makeOriginCheck(env.CORS_ORIGIN);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (isOriginAllowed(origin)) return callback(null, true);
      // Reject. Every branch here used to call `callback(null, true)`, which
      // made the allow-list above dead code and reflected any origin back
      // alongside `credentials: true`. Auth is Bearer-header only today so
      // that was not a live session-theft path, but it left nothing standing
      // between an arbitrary site and this API the moment any cookie-based
      // flow is added.
      logger.warn({ origin }, 'cors.origin.rejected');
      return callback(null, false);
    },
    credentials: true,
  }),
);
app.use(
  express.json({
    limit: '10mb',
    // Keep the exact bytes for routes that authenticate by signing the body.
    // Scoped by path so we are not holding a second copy of every 10MB
    // request in memory just for the handful that need it.
    verify: (req, _res, buf) => {
      const url = (req as IncomingMessage).url ?? '';
      if (url.includes('/integrations/finfactor/webhook/')) {
        (req as IncomingMessage & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      }
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(
  pinoHttp({
    logger,
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customSuccessMessage: (req: IncomingMessage, res: ServerResponse, responseTime: number) =>
      `${(req as Request).method} ${redactUrl((req as Request).url)} ${res.statusCode} ${responseTime.toFixed(1)}ms`,
    customAttributeKeys: { responseTime: 'duration_ms' },
    serializers: {
      req: (req: Request) => ({ method: req.method, url: redactUrl(req.url) }),
      res: (res: Response) => ({ statusCode: res.statusCode }),
    },
  }),
);

app.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', uptime: process.uptime() } });
});
// Readiness (database reachable). Railway's deploy healthcheck uses this one.
app.get('/ready', makeReadyHandler());

app.use(mcpOAuthRouter);
app.use(mcpRouter);
if (env.MCP_ENABLED === 'true' && !env.API_PUBLIC_URL) logger.error('mcp.disabled.no_public_url');

app.use('/api', apiSandbox);
app.use('/api', auditDownloads);
app.use('/api', standardLimiter);
registerRoutes(app);

app.use(notFoundHandler);
// Sentry error handler must come before other error handlers and after all routes.
// It is a no-op when Sentry is not initialised (no SENTRY_DSN).
Sentry.setupExpressErrorHandler(app);
app.use(errorHandler);

// Checked before serving: with a superuser/BYPASSRLS connection every RLS
// policy is off and the app would still look healthy. Logged as an error in
// production; fatal only with DB_ROLE_GUARD_STRICT=true (local Docker commonly
// connects as `postgres`, so elsewhere it's a warning).
const strictRoleGuard = env.DB_ROLE_GUARD_STRICT === 'true';
try {
  const verdict = evaluateDbRole(await readDbRoleFacts(), env.NODE_ENV, strictRoleGuard);
  if (!verdict.ok) {
    if (verdict.fatal) {
      logger.fatal(`Refusing to start: ${verdict.message}`);
      process.exit(1);
    }
    if (env.NODE_ENV === 'production') logger.error(verdict.message);
    else logger.warn(verdict.message);
  }
} catch (err) {
  if (env.NODE_ENV === 'production' && strictRoleGuard) {
    logger.fatal({ err }, 'Refusing to start: could not verify the database role');
    process.exit(1);
  }
  logger.warn({ err }, 'Could not verify the database role');
}

const { runsHttp, runsJobs } = resolveProcessRole(env.PROCESS_ROLE);

// A worker answers the platform healthcheck and nothing else: it serves no API.
const workerApp = express();
workerApp.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', role: 'worker', uptime: process.uptime() } });
});
workerApp.get('/ready', makeReadyHandler());

/**
 * In-memory, per-process queues that a request fills and this same process drains (MF analysis and
 * narration after a holdings change, policy-check narration). They have no cron and no shared state,
 * so they start in EVERY role: a web process that queued work and never drained it would drop it.
 */
function startRequestDrivenQueues(): void {
  startMfAnalysisJob();
  startMfProseJob();
  if (env.ENABLE_POLICY_CHECK_JOB !== 'false') startPolicyProseJob();
}

/** Every cron schedule, queue worker and boot-time sync. Runs in `all` and `worker` processes only. */
function startBackgroundJobs(): void {
  // Rate funds from the NAV history already stored, once, without holding up
  // the boot (it takes about an hour). See jobs/mfBootstrap.ts.
  if (env.ENABLE_MF_BOOTSTRAP === 'true' && env.NODE_ENV !== 'test') {
    void import('./jobs/mfBootstrap.js')
      .then((m) => m.runMfBootstrapOnce({ months: env.MF_BOOTSTRAP_MONTHS }))
      .catch((err: unknown) => logger.error({ err }, '[mf] bootstrap: could not start'));
  }
  startPriceJobs();
  // After the AMFI NAV sync it schedules itself against; no-ops unless
  // named-fund advice is switched on.
  startFundScoringJob();
  startImportWorker();
  registerGmailScanWorker();
  registerDocSortWorker();
  startMailboxPoller();
  startVehicleJobs();
  startCatalogJobs();
  startRentalJobs();
  startInsuranceJobs();
  startGmailScanJobs();
  startAccountDeletionJob();
  startKeyRotationJobs();
  startSecurityAlertJobs();
  startPiiAtRestJobs();
  startSecretRotationJobs();
  startAlertJobs();
  startIncomeReceiptJob();
  startSupportInboxJob();
  startWillReviewJob();
  // Policy Health Check workers (extraction + analysis share one queue; prose is in-process).
  // (The prose drain is started by startRequestDrivenQueues, in every role.)
  if (env.ENABLE_POLICY_CHECK_JOB !== 'false') {
    startPolicyCheckJobWorker();
  }
  startMcpCleanupJob();
  startNetWorthSnapshotJob();
  startDataIntegrityJob();
  // After a deploy, retry what failed while the previous build was running
  // (and run the one-time outage recovery). Delayed so it does not compete
  // with boot; bounded per job, so a permanent failure stops after a few tries.
  setTimeout(() => {
    runIngestionRecovery().catch((err) => logger.error({ err }, '[recovery] boot-time ingestion recovery failed'));
  }, 2 * 60_000).unref();
  startFoExpiryJob();
  /**
   * MF analytics pipeline. Each job only registers a cron schedule here; the
   * schedules themselves encode the dependency chain, because each stage reads
   * what the previous one wrote:
   *
   *   benchmarkPrice   20:00  daily   TRI levels; metrics need these for
   *                                     every benchmark-relative figure
   *   AMFI NAV sync (startPriceJobs, above)  ~22:00 IST
   *     -> mfNavAdjustment  22:30  quarantine + adjustedNav
   *     -> mfMetrics        23:15  per-scheme metrics, needs adjustedNav
   *     -> mfPeerRank       00:30  universes + percentiles, needs every
   *                                scheme's metrics row to rank one of them
   *
   *   riskFreeRate     Mon 06:00  weekly  T-bill yield (Sharpe/Sortino input)
   *   mfReconciliation 5th 03:00  monthly accuracy check against published
   *                               figures. NOT the 1st: AMCs publish
   *                               month-end factsheets over the first few
   *                               working days, so a 1st run would compare
   *                               our fresh numbers against last month's
   *                               published ones and breach all 30 schemes.
   *   mfMetadata       1st 02:00  monthly scheme master; deliberately outside
   *                               the nightly band because it rewrites
   *                               sebiSubCategory/planType, which DECIDE a
   *                               scheme's peer universe — running it under
   *                               mfPeerRank would re-partition universes
   *                               mid-ranking.
   *
   * Registering them in this order does not enforce the sequence — the cron
   * times do. But a reader changing one time needs to see the chain, so they
   * are grouped and commented rather than filed alphabetically.
   *
   * All three are reference-data jobs: they run under `runAsSystem`, write no
   * user-scoped rows, and are safe to re-run (every write upserts on a natural
   * key, per `01-DATA-FOUNDATION.md §5`).
   */
  startBenchmarkPriceJob();
  startRiskFreeRateJob();
  startMfMetadataJob();
  // Sun 03:00 IST, after mfMetadata's 02:00 on the 1st. Fetches full history only
  // for schemes with no MFNav rows yet (new launches the metadata job found);
  // a scheme already backfilled costs zero requests. Rows land with
  // adjustedNav NULL and the nightly mfNavAdjustment run fills them.
  startMfNavHistoryBackfillJob();
  startMfReconciliationJob();
  /**
   * The two user-scoped MF workers. Neither is on a cron: mfAnalysis is driven
   * by its three triggers (holdings change, a new score for a held scheme, a
   * rate-limited user refresh) and mfProse drains whatever mfAnalysis enqueued.
   * They are started here only so their queues exist and drain.
   *
   * Prose runs on its own queue on purpose (`05 §7`): a narration failure must
   * never change a run's status, and findings are shown with or without it.
   */
  // startMfAnalysisJob / startMfProseJob: see startRequestDrivenQueues, which runs in every role.
  /**
   * The `06 §7` operational alerts that have no natural home inside a single
   * job -- the cross-job rates (analysis PARTIAL rate, prose verification
   * failure rate) that can only be measured after the fact. Runs late enough
   * to see a full night's pipeline.
   */
  startMfOpsAlertsJob();
  startMfNavAdjustmentJob();
  startMfMetricsJob();
  startMfPeerRankJob();
  /**
   * Monthly, the 15th (`01 §5`) -- after the month's holdings and metrics are
   * in. Scores are computed per universe rather than per scheme, because the
   * rating buckets are a fixed distribution WITHIN the universe and cannot be
   * assigned without every peer's composite in hand.
   */
  startMfScoreJob();
  // Daily 07:30 IST live loan rates (EMI calculator, spec s5.4). ENABLE_LOAN_RATES_CRON=false disables it.
  startLoanRatesJob();
  // Daily 07:00 IST MoSPI CPI for Personal Inflation. ENABLE_PRICE_CRONS=false disables it.
  startCpiJob();
  // Nightly 03:15 IST spending store sync + one-off backfill. ENABLE_SPENDING_SYNC=false disables it.
  startSpendingJob();
  startRawFilePurgeJob();
  startActOnItJob();
  // These five used to start at the end of runStartupSync, so a DB error early
  // in the sync (or ENABLE_STARTUP_SYNC=false) meant they never ran at all —
  // Succession included. They do not depend on the sync's data.
  startPfFetchWorker();
  startPfNudgeJob();
  startSplitShareLinkReconcileJob();
  startSplitDigestJobs();
  startWeeklyDigestJob();
  startLegacyTransferJob();
  // Best effort: will PDFs left behind by an interrupted generate (ids only in the logs).
  sweepOrphanWillDocuments()
    .then((r) => logger.info(r, 'will.orphan_sweep'))
    .catch((err: unknown) => logger.error({ errName: err instanceof Error ? err.name : 'unknown' }, 'will.orphan_sweep_failed'));
  // Fire-and-forget: run initial data sync in background so server stays responsive
  runStartupSync().catch((err) => logger.error({ err }, 'Startup sync failed'));
}

const server = (runsHttp ? app : workerApp).listen(env.PORT, '::', () => {
  logger.info({ role: env.PROCESS_ROLE }, `EveryPaisa API listening on http://localhost:${env.PORT}`);
  // Named-fund advice must be able to run honestly before it runs at all: the
  // gate checks TER and AUM coverage and that the signed methodology is the
  // newest one. It logs the figures either way and throws only when the
  // feature is on and the data cannot support it. Checked in every role: the
  // web process is the one that serves the advice.
  void assertNamedFundReleaseGate().catch((err: unknown) => {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      '[fundRanking] refusing to serve named-fund advice',
    );
    // Exiting rather than limping: a deployment configured to name funds but
    // unable to do so would otherwise serve category-level advice silently,
    // and nobody would notice for weeks.
    process.exit(1);
  });
  startRequestDrivenQueues();
  if (runsJobs) startBackgroundJobs();
  else logger.info('PROCESS_ROLE=web: background jobs are not started here (run a worker process)');
});

// Railway's edge keeps upstream connections alive longer than Node's 5 s
// default; when Node closes an idle socket first, a request already in flight
// on it fails as a 502. Keep it above the proxy's idle timeout, and
// headersTimeout above keepAliveTimeout as Node requires.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const shutdown = createShutdown({
  server,
  stopSchedulers: () => {
    for (const task of cron.getTasks().values()) task.stop();
    stopMailboxPoller();
  },
  closeQueues,
  disconnect: () => prisma.$disconnect(),
  exit: (code) => process.exit(code),
});

/**
 * Log before dying.
 *
 * Node terminates on an unhandled rejection, and a terminated container is all
 * the platform can report: the edge returns 502 with no CORS headers and the
 * container restarts, so the browser blames CORS and the actual error is never
 * written down anywhere. That is exactly how a batch of unwrapped async route
 * handlers stayed invisible.
 *
 * This does not swallow the failure — the process still exits, because state
 * after an unhandled rejection is not to be trusted — it just makes sure the
 * reason reaches the logs first.
 */
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled rejection — exiting');
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception — exiting');
  process.exit(1);
});

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export default app;
