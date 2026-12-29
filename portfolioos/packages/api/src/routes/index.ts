import type { Express } from 'express';
import { authRouter } from './auth.routes.js';
import { portfoliosRouter } from './portfolios.routes.js';
import { portfolioGroupsRouter } from './portfolioGroups.routes.js';
import { transactionsRouter } from './transactions.routes.js';
import { assetsRouter } from './assets.routes.js';
import { importsRouter } from './imports.routes.js';
import { ingestionFailuresRouter } from './ingestionFailures.routes.js';
import { connectorsRouter } from './connectors.routes.js';
import { mailboxesRouter } from './mailboxes.routes.js';
import { gmailRouter } from './gmail.routes.js';
import { gmailScanRouter } from './gmailScan.routes.js';
import { reportsRouter } from './reports.routes.js';
import { casRouter } from './cas.routes.js';
import { canonicalEventsRouter } from './canonicalEvents.routes.js';
import { monitoredSendersRouter } from './monitoredSenders.routes.js';
import { ingestionRouter } from './ingestion.routes.js';
import { vehiclesRouter } from './vehicles.routes.js';
import { cashFlowsRouter } from './cashflows.routes.js';
import { rentalRouter } from './rental.routes.js';
import { insuranceRouter } from './insurance.routes.js';
import { accountingRouter } from './accounting.routes.js';
import { alertsRouter } from './alerts.routes.js';
import { itemSharesRouter } from './itemShares.routes.js';
import { dashboardRouter } from './dashboard.routes.js';
import { mfCentralRouter } from './mfCentral.routes.js';
import { mfCasMailbackRouter } from './mfCasMailback.routes.js';
import { mfCasparserRouter } from './mfCasparser.routes.js';
import { mfAnalyticsRouter } from './mfAnalytics.routes.js';
import { mfPortfolioRouter } from './mfPortfolio.routes.js';
import { mfQualitativeFactsRouter } from './mfQualitativeFacts.routes.js';
import { adminLoanRatesRouter } from './adminLoanRates.routes.js';
import { adminAiRouterRouter } from './adminAiRouter.routes.js';
import { supportRouter, adminSupportRouter } from './support.routes.js';
import { foRouter } from './fo.routes.js';
import { catalogRouter, valuationRouter } from './valuation.routes.js';
import { documentsRouter } from './documents.routes.js';
import { documentSorterRouter } from './documentSorter.routes.js';
import { loansRouter } from './loans.routes.js';
import { loansGivenRouter } from './loansGiven.routes.js';
import { splitRouter } from './split.routes.js';
import { emiRouter } from './emi.routes.js';
import { willRouter } from './will.routes.js';
import { connectRouter } from './connect.routes.js';
import { legacyRouter, legacyPublicRouter, legacyViewRouter } from './legacy.routes.js';
import { loanRatesRouter } from './loanRates.routes.js';
import { creditCardsRouter } from './creditCards.routes.js';
import { bankAccountsRouter } from './bankAccounts.routes.js';
import { realEstateRouter } from './realEstate.routes.js';
import { propertyPhotosRouter, propertyLocationRouter } from './propertyMedia.routes.js';
import { pfRouter } from './pf.routes.js';
import { forexRouter } from './forex.routes.js';
import { taxRouter } from './tax.routes.js';
import { analyticsRouter } from './analytics.routes.js';
import { userPreferencesRouter } from './userPreferences.routes.js';
import { notificationsRouter } from './notifications.routes.js';
import { corporateActionsRouter } from './corporateActions.routes.js';
import { goalsRouter } from './goals.routes.js';
import { personalInflationRouter, adminCpiRouter } from './personalInflation.routes.js';
import { safeToInvestRouter } from './safeToInvest.routes.js';
import { spendingRouter } from './spending.routes.js';
import { actOnItRouter } from './actOnIt.routes.js';
import { hiddenCostsRouter } from './hiddenCosts.routes.js';
import { advisorRouter } from './advisor.routes.js';
import { incomeRouter } from './income.routes.js';
import { intelligenceRouter } from './intelligence.routes.js';
import { mountFinfactorRoutes } from './finfactor.routes.js';
import { caRouter, professionalAccessRouter, professionalInviteRouter } from './ca.routes.js';
import { familiesRouter } from './families.routes.js';
import { managedProfilesRouter } from './managedProfiles.routes.js';
import { aiAssistantRouter } from './aiAssistant.routes.js';
import { billingRouter } from './billing.routes.js';
import { env } from '../config/env.js';

export function registerRoutes(app: Express): void {
  app.use('/api/auth', authRouter);
  app.use('/api/portfolios', portfoliosRouter);
  app.use('/api/portfolio-groups', portfolioGroupsRouter);
  app.use('/api/transactions', transactionsRouter);
  app.use('/api/assets', assetsRouter);
  app.use('/api/imports', importsRouter);
  app.use('/api/ingestion-failures', ingestionFailuresRouter);
  app.use('/api/connectors', connectorsRouter);
  app.use('/api/mailboxes', mailboxesRouter);
  app.use('/api/gmail', gmailRouter);
  app.use('/api/gmail', gmailScanRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/cas', casRouter);
  app.use('/api/canonical-events', canonicalEventsRouter);
  app.use('/api/monitored-senders', monitoredSendersRouter);
  app.use('/api/ingestion', ingestionRouter);
  app.use('/api/vehicles', vehiclesRouter);
  app.use('/api/cashflows', cashFlowsRouter);
  app.use('/api/rental', rentalRouter);
  app.use('/api/insurance', insuranceRouter);
  app.use('/api/accounting', accountingRouter);
  app.use('/api/alerts', alertsRouter);
  app.use('/api/shares', itemSharesRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/mf-central', mfCentralRouter);
  app.use('/api/mf-cas-mailback', mfCasMailbackRouter);
  app.use('/api/mf-casparser', mfCasparserRouter);
  // Two routers share `/api/mf-analytics`. The user-scoped one is mounted
  // FIRST and uses per-route middleware, so a `/schemes/...` request falls
  // through it untouched into the reference router below. Mounted the other
  // way round, `mfAnalyticsRouter`'s router-level `requireFeature` would 403
  // the deliberately un-gated `/methodology` route before it was ever reached.
  app.use('/api/mf-analytics', mfPortfolioRouter);
  app.use('/api/mf-analytics', mfAnalyticsRouter);
  // Separate mount, and deliberately NOT under `/api/mf-analytics`: this is the
  // ADMIN write surface over shared reference data, gated by role rather than by
  // the MF_ANALYTICS plan entitlement. See the router header for why the two
  // gates must not be conflated.
  app.use('/api/admin/mf-qualitative-facts', mfQualitativeFactsRouter);
  app.use('/api/admin/loan-rates', adminLoanRatesRouter);
  app.use('/api/admin/ai-router', adminAiRouterRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin/support', adminSupportRouter);
  app.use('/api/fo', foRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/valuations', valuationRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/documents-sorter', documentSorterRouter);
  app.use('/api/loans', loansRouter);
  app.use('/api/loans-given', loansGivenRouter);
  app.use('/api/split', splitRouter);
  app.use('/api/emi', emiRouter);
  app.use('/api/will', willRouter);
  app.use('/api/connect', connectRouter);
  app.use('/api/legacy', legacyRouter);
  app.use('/api/legacy-public', legacyPublicRouter);
  app.use('/api/legacy-view', legacyViewRouter);
  app.use('/api/loan-rates', loanRatesRouter);
  app.use('/api/credit-cards', creditCardsRouter);
  app.use('/api/bank-accounts', bankAccountsRouter);
  app.use('/api/real-estate', realEstateRouter);
  app.use('/api/property-photos', propertyPhotosRouter);
  app.use('/api/property-location', propertyLocationRouter);
  app.use('/api/epfppf', pfRouter);
  app.use('/api/forex', forexRouter);
  app.use('/api/tax', taxRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/user/preferences', userPreferencesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/corporate-actions', corporateActionsRouter);
  app.use('/api/goals', goalsRouter);
  app.use('/api/personal-inflation', personalInflationRouter);
  app.use('/api/safe-to-invest', safeToInvestRouter);
  app.use('/api/spending', spendingRouter);
  app.use('/api/act-on-it', actOnItRouter);
  app.use('/api/hidden-costs', hiddenCostsRouter);
  app.use('/api/admin/cpi', adminCpiRouter);
  app.use('/api/advisor', advisorRouter);
  app.use('/api/income', incomeRouter);
  app.use('/api/intelligence', intelligenceRouter);
  mountFinfactorRoutes(app);
  if (env.ENABLE_FAMILY === 'true') {
    app.use('/api/families', familiesRouter);
    app.use('/api/managed-profiles', managedProfilesRouter);
    app.use('/api/ca', caRouter);
    app.use('/api/me/professional-access', professionalAccessRouter);
    // Inside the same flag as the rest of the relationship, but carrying no
    // plan gate of its own: this is how a professional accepts an invitation
    // from someone who already pays for the product.
    app.use('/api/professional-invitations', professionalInviteRouter);
  }
  app.use('/api/assistant', aiAssistantRouter);
  app.use('/api/billing', billingRouter);
}
