import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, LineChart, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/layout/PageHeader';
import { LockedFeature } from '@/components/common/LockedFeature';
import { useEntitlement } from '@/hooks/useEntitlement';
import { apiErrorMessage } from '@/api/client';
import { mfAnalyticsApi } from '@/api/mf/mfAnalytics.api';
import { mfAnalyticsKeys } from '@/api/mf/mfAnalyticsKeys';
import { AnalyticsDisclaimer } from './components/AnalyticsDisclaimer';
import { CostPanel } from './components/CostPanel';
import { GoalFit } from './components/GoalFit';
import { HeldFunds } from './components/HeldFunds';
import { LookThrough } from './components/LookThrough';
import { SectionUnavailable } from './components/MetricValue';
import { MfScopeNotice } from './components/MfScopeNotice';
import { OverlapMatrix } from './components/OverlapMatrix';
import { PortfolioTotals } from './components/PortfolioTotals';
import { TaxLots } from './components/TaxLots';
import { formatIsoDate } from './mfFormat';

/**
 * Portfolio-level MF analysis (`04-PORTFOLIO-ANALYSIS.md`,
 * `07-IMPLEMENTATION-PLAN.md` Task 4.3).
 *
 * This is the layer no fund website can offer, because none of them know the
 * user's holdings: their own XIRR against the fund's CAGR over the same window,
 * how much of two funds is the same twenty stocks, what their book actually
 * owns once you look through the wrappers, what it costs to keep, and what
 * selling any lot would cost today.
 *
 * **No type is declared in this file or in any component it renders.** Every
 * shape comes from `@everypaisa/shared`. CONTEXT.md §11 records why: the
 * `/advisor` page crashed on first load because the client declared its own
 * version of a server shape — the API returned `{profile, history}` while the
 * UI destructured a bare profile — and `tsc`, having only the client's word for
 * what the server sends, certified the drift instead of catching it. A local
 * `interface Totals { … }` here would do the same thing, silently, at the
 * moment the server changed.
 *
 * The sections are ordered by what a reader can act on, not by the order of the
 * DTO. Cost sits above tax because `directPlanSavingsInr` is usually the single
 * largest actionable number in a retail portfolio — a recurring charge with a
 * known size that stops when the plan changes — while everything in the tax
 * section is contingent on a decision to sell.
 *
 * Three honesty states run across the whole page and are handled by the
 * components rather than here, but they are worth naming in one place because
 * each is a way a null could become a reassuring number:
 *
 *  1. `scope.partial` — every aggregate is a floor and the hidden categories are
 *     named in prose (`MfScopeNotice`, reusing the family layer's vocabulary
 *     rather than inventing a second dialect).
 *  2. `totals.weightedTerPct` / `annualCostInr` null — no held fund disclosed a
 *     TER. Rendered as unavailable, never ₹0 or 0.00%, which would tell the
 *     reader their portfolio is free to run.
 *  3. `lookThrough.fundsWithoutHoldings` non-empty — the look-through is a
 *     floor and the section says so above its first table.
 */
export function MfPortfolioPage() {
  // The same `FEATURE_MIN_TIER` map the server's `requireFeature` reads, so the
  // page never fires a request it already knows will come back 403.
  const { allowed, requiredTier } = useEntitlement('MF_ANALYTICS');

  const { data, isLoading, error } = useQuery({
    // Not parameterised by family id: `main.tsx` prefixes every query's cache
    // hash with the active `viewingAsFamilyId`, so switching household already
    // gets its own cache entry. See `mfAnalyticsKeys.portfolio`.
    queryKey: mfAnalyticsKeys.portfolio(),
    queryFn: () => mfAnalyticsApi.portfolio(),
    enabled: allowed,
  });

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground">
        <Link to="/mutual-funds">
          <ArrowLeft className="mr-1.5 h-4 w-4" /> Mutual funds
        </Link>
      </Button>
      <PageHeader
        eyebrow="Mutual funds"
        title="Mutual Fund analysis"
        description="Returns, overlap, cost and tax across the funds you hold."
      />

      <details className="group mb-5 rounded-lg border border-border bg-card px-4 py-3 text-[13px]">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-foreground [&::-webkit-details-marker]:hidden">
          How funds are scored
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <p className="mt-2 leading-relaxed text-muted-foreground">
          Each fund is compared only with funds in its own category. We look at its returns, how bumpy the ride has been, what it costs you, and how steady it has been over time. The result is a rating from 1 to 5 stars. Past performance does not guarantee future returns.
        </p>
      </details>

      <LockedFeature requiredTier={requiredTier} featureName="Portfolio analytics" compact>
        {isLoading && (
          <div className="py-16 text-center text-muted-foreground">
            <Loader2 className="inline h-5 w-5 animate-spin" /> Analysing your mutual fund book…
          </div>
        )}

        {/* No silent catch: the server's own message is surfaced, because
            "you are not a member of that family" and "the analytics service is
            down" need different reactions from the reader. */}
        {error !== null && !isLoading && (
          <SectionUnavailable
            title="Could not analyse your mutual funds"
            reason={apiErrorMessage(error, 'The analytics service did not respond.')}
          />
        )}

        {data && data.funds.length === 0 && (
          <EmptyState
            icon={LineChart}
            title="No mutual funds to analyse yet"
            description="Add a fund transaction or import a CAS statement and your returns, overlap, cost and tax will show up here."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild>
                  <Link to="/mutual-funds">Add a fund</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/import">Import a CAS</Link>
                </Button>
              </div>
            }
          />
        )}

        {data && data.funds.length > 0 && (
          <div className="space-y-10">
            <MfScopeNotice scope={data.scope} />

            <PortfolioTotals
              totals={data.totals}
              scope={data.scope}
              asOf={formatIsoDate(data.asOf) ?? data.asOf}
              runId={data.runId}
            />

            <HeldFunds funds={data.funds} />

            {/* Everything below is derived from the funds above. On an empty
                book the service still returns well-formed empty structures, and
                each section renders its own "nothing to compare" state rather
                than vanishing — a section that disappears reads as a section
                with nothing wrong in it. */}
            <OverlapMatrix overlap={data.overlap} funds={data.funds} />

            <LookThrough lookThrough={data.lookThrough} funds={data.funds} />

            <CostPanel cost={data.cost} funds={data.funds} />

            <TaxLots tax={data.tax} />

            <GoalFit goals={data.goals} funds={data.funds} />

            <AnalyticsDisclaimer />
          </div>
        )}
      </LockedFeature>
    </div>
  );
}
