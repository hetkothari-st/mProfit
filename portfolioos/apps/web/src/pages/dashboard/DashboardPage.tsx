import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  TrendingUp, Wallet, LineChart as LineChartIcon, Percent, Briefcase,
  RefreshCw, Loader2, ArrowRight, Car, Home, Shield,
  AlertTriangle, Bell, CheckCircle2, XCircle, CalendarDays, Layers, ChevronDown,
  Eye, EyeOff, CreditCard, HandCoins, Receipt, Scale,
} from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
  PieChart, Pie, Cell,
} from 'recharts';
import { PageHeader } from '@/components/layout/PageHeader';
import { DownloadReportButton } from '@/components/reports/DownloadReportButton';
import { MetricCard } from '@/components/portfolio/MetricCard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Money } from '@/components/ui/money';
import { AutoFitText } from '@/components/ui/AutoFitText';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/EmptyState';
import { portfoliosApi } from '@/api/portfolios.api';
import { isOnboardingUnfinished } from '@/lib/onboardingProgress';
import { useAuthStore } from '@/stores/auth.store';
import { transactionsApi } from '@/api/transactions.api';
import { assetsApi } from '@/api/assets.api';
import { dashboardApi } from '@/api/dashboard.api';
import { reportsApi } from '@/api/reports.api';
import { mailboxesApi } from '@/api/mailboxes.api';
import { ConnectGmailCard } from '@/components/dashboard/ConnectGmailCard';
import { FamilyScopeBanner } from '@/components/family/FamilyScopeBanner';
import { UpgradeBanner } from '@/components/dashboard/UpgradeBanner';
import { GmailScanProgressCard } from '@/components/dashboard/GmailScanProgressCard';
import { DashboardFxStrip } from '@/pages/forex/DashboardFxStrip';
import { DashboardTaxStrip } from '@/components/dashboard/DashboardTaxStrip';
import { DashboardHiddenCostStrip } from '@/components/dashboard/DashboardHiddenCostStrip';
import { NetWorthTrendChart } from '@/components/dashboard/NetWorthTrendChart';
import { HealthScore } from '@/components/intelligence/HealthScore';
import { apiErrorMessage } from '@/api/client';
import { usePrivacyStore } from '@/stores/privacy.store';
import { useThemeStore } from '@/stores/theme.store';
import { useAssetSectionsStore } from '@/stores/assetSections.store';
import { assetClassSidebarKey, allocationSliceSidebarKey, topHoldingsViewAllHref } from './dashboardLinks';
import { formatINR, formatPercent, ASSET_CLASS_LABELS, Decimal, toDecimal, valuationMethodFor, formatDateIST, formatDateOnly, assetClassLabel, transactionTypeLabel } from '@everypaisa/shared';
import { invalidatePriceViews } from '@/lib/priceQueries';

const PERIOD_OPTIONS = [
  { label: '1M', days: 30 },
  { label: '3M', days: 90 },
  { label: '6M', days: 180 },
  { label: '1Y', days: 365 },
  { label: 'All', days: 0 },
];

function alertHref(type: string): string {
  switch (type) {
    case 'INSURANCE_RENEWAL':
      return '/insurance';
    case 'VEHICLE_EXPIRY':
    case 'CHALLAN_PENDING':
      return '/vehicles';
    case 'RENT_OVERDUE':
      return '/rental';
    case 'LOAN_EMI_OVERDUE':
    case 'LOAN_EMI_DUE':
    case 'LOAN_REFINANCE':
    case 'LOAN_BENCHMARK_CHANGE':
      return '/loans';
    case 'LOAN_GIVEN_DUE':
      return '/loans?view=given';
    case 'WILL_REVIEW_DUE':
      return '/will';
    case 'ADVICE':
      return '/act-on-it';
    case 'MF_RATING_CHANGE':
      return '/mutual-funds/analysis';
    default:
      return '/alerts';
  }
}

// CRED-style chart palette — vivid, high-lightness so it reads on near-black
const PIE_COLORS_DARK = [
  'hsl(70 95% 65%)',    // lime (signature accent)
  'hsl(0 0% 88%)',      // ivory
  'hsl(4 85% 66%)',     // coral
  'hsl(185 70% 55%)',   // teal
  'hsl(265 70% 72%)',   // violet
  'hsl(40 90% 62%)',    // amber
  'hsl(210 85% 65%)',   // blue
  'hsl(330 70% 68%)',   // rose
  'hsl(150 55% 55%)',   // green
  'hsl(25 80% 60%)',    // orange
  'hsl(280 60% 68%)',   // purple
  'hsl(190 60% 60%)',   // cyan
];

// Same hue families as PIE_COLORS_DARK, darkened/enriched to hold contrast on near-white
const PIE_COLORS_LIGHT = [
  'hsl(70 80% 38%)',    // olive-lime
  'hsl(0 0% 25%)',      // charcoal (replaces ivory, which vanishes on white)
  'hsl(4 75% 45%)',     // coral
  'hsl(185 65% 35%)',   // teal
  'hsl(265 55% 45%)',   // violet
  'hsl(40 85% 40%)',    // amber
  'hsl(210 75% 45%)',   // blue
  'hsl(330 55% 45%)',   // rose
  'hsl(150 55% 32%)',   // green
  'hsl(25 75% 42%)',    // orange
  'hsl(280 55% 45%)',   // purple
  'hsl(190 60% 35%)',   // cyan
];

function urgencyColor(urgency: 'HIGH' | 'MEDIUM' | 'LOW', dark: boolean) {
  if (dark) {
    if (urgency === 'HIGH') return 'text-[hsl(4_85%_70%)]';
    if (urgency === 'MEDIUM') return 'text-[hsl(40_90%_66%)]';
    return 'text-[hsl(210_85%_70%)]';
  }
  if (urgency === 'HIGH') return 'text-[hsl(4_75%_42%)]';
  if (urgency === 'MEDIUM') return 'text-[hsl(35_85%_38%)]';
  return 'text-[hsl(210_75%_42%)]';
}

function urgencyBg(urgency: 'HIGH' | 'MEDIUM' | 'LOW', dark: boolean) {
  if (dark) {
    if (urgency === 'HIGH') return 'bg-[hsl(4_85%_62%/0.12)] border-[hsl(4_85%_62%/0.35)]';
    if (urgency === 'MEDIUM') return 'bg-[hsl(40_90%_60%/0.12)] border-[hsl(40_90%_60%/0.35)]';
    return 'bg-[hsl(210_85%_65%/0.12)] border-[hsl(210_85%_65%/0.35)]';
  }
  if (urgency === 'HIGH') return 'bg-[hsl(4_75%_50%/0.08)] border-[hsl(4_75%_50%/0.3)]';
  if (urgency === 'MEDIUM') return 'bg-[hsl(35_85%_45%/0.08)] border-[hsl(35_85%_45%/0.3)]';
  return 'bg-[hsl(210_75%_50%/0.08)] border-[hsl(210_75%_50%/0.3)]';
}

function UrgencyIcon({ urgency, dark }: { urgency: 'HIGH' | 'MEDIUM' | 'LOW'; dark: boolean }) {
  if (urgency === 'HIGH') return <XCircle className={`h-4 w-4 flex-shrink-0 ${urgencyColor(urgency, dark)}`} />;
  if (urgency === 'MEDIUM') return <AlertTriangle className={`h-4 w-4 flex-shrink-0 ${urgencyColor(urgency, dark)}`} />;
  return <Bell className={`h-4 w-4 flex-shrink-0 ${urgencyColor(urgency, dark)}`} />;
}

function labelForKey(key: string): string {
  return assetClassLabel(key);
}

// CRED-style palette per asset class — paired with PIE_COLORS for visual coherence.
const ASSET_CLASS_COLORS_DARK: Record<string, string> = {
  EQUITY: 'hsl(70 95% 65%)',
  FUTURES: 'hsl(70 95% 65%)',
  OPTIONS: 'hsl(70 95% 65%)',
  MUTUAL_FUND: 'hsl(265 70% 72%)',
  ETF: 'hsl(265 70% 72%)',
  BOND: 'hsl(185 70% 55%)',
  GOVT_BOND: 'hsl(185 70% 55%)',
  CORPORATE_BOND: 'hsl(185 70% 55%)',
  FIXED_DEPOSIT: 'hsl(210 85% 65%)',
  RECURRING_DEPOSIT: 'hsl(235 85% 70%)',
  NPS: 'hsl(150 55% 55%)',
  PPF: 'hsl(150 55% 55%)',
  EPF: 'hsl(150 55% 55%)',
  PMS: 'hsl(190 60% 60%)',
  AIF: 'hsl(190 60% 60%)',
  PRIVATE_EQUITY: 'hsl(190 60% 60%)',
  REIT: 'hsl(25 80% 60%)',
  INVIT: 'hsl(25 80% 60%)',
  GOLD_BOND: 'hsl(40 90% 62%)',
  GOLD_ETF: 'hsl(40 90% 62%)',
  PHYSICAL_GOLD: 'hsl(40 90% 62%)',
  PHYSICAL_SILVER: 'hsl(0 0% 70%)',
  ULIP: 'hsl(330 70% 68%)',
  INSURANCE: 'hsl(330 70% 68%)',
  REAL_ESTATE: 'hsl(25 80% 60%)',
  CRYPTOCURRENCY: 'hsl(4 85% 66%)',
  CASH: 'hsl(150 55% 55%)',
  NSC: 'hsl(40 90% 62%)',
  ART_COLLECTIBLES: 'hsl(0 0% 70%)',
  OTHER: 'hsl(0 0% 70%)',
};

// Same hue families as ASSET_CLASS_COLORS_DARK, darkened for contrast on near-white
const ASSET_CLASS_COLORS_LIGHT: Record<string, string> = {
  EQUITY: 'hsl(70 80% 38%)',
  FUTURES: 'hsl(70 80% 38%)',
  OPTIONS: 'hsl(70 80% 38%)',
  MUTUAL_FUND: 'hsl(265 55% 45%)',
  ETF: 'hsl(265 55% 45%)',
  BOND: 'hsl(185 65% 35%)',
  GOVT_BOND: 'hsl(185 65% 35%)',
  CORPORATE_BOND: 'hsl(185 65% 35%)',
  FIXED_DEPOSIT: 'hsl(210 75% 45%)',
  RECURRING_DEPOSIT: 'hsl(235 65% 48%)',
  NPS: 'hsl(150 55% 32%)',
  PPF: 'hsl(150 55% 32%)',
  EPF: 'hsl(150 55% 32%)',
  PMS: 'hsl(190 60% 35%)',
  AIF: 'hsl(190 60% 35%)',
  PRIVATE_EQUITY: 'hsl(190 60% 35%)',
  REIT: 'hsl(25 75% 42%)',
  INVIT: 'hsl(25 75% 42%)',
  GOLD_BOND: 'hsl(40 85% 40%)',
  GOLD_ETF: 'hsl(40 85% 40%)',
  PHYSICAL_GOLD: 'hsl(40 85% 40%)',
  PHYSICAL_SILVER: 'hsl(0 0% 40%)',
  ULIP: 'hsl(330 55% 45%)',
  INSURANCE: 'hsl(330 55% 45%)',
  REAL_ESTATE: 'hsl(25 75% 42%)',
  CRYPTOCURRENCY: 'hsl(4 75% 45%)',
  CASH: 'hsl(150 55% 32%)',
  NSC: 'hsl(40 85% 40%)',
  ART_COLLECTIBLES: 'hsl(0 0% 50%)',
  OTHER: 'hsl(0 0% 50%)',
};

function assetClassColor(cls: string, dark: boolean): string {
  const map = dark ? ASSET_CLASS_COLORS_DARK : ASSET_CLASS_COLORS_LIGHT;
  return map[cls] ?? (dark ? 'hsl(0 0% 70%)' : 'hsl(0 0% 50%)');
}

// Map a holding to the route that should open when its row is clicked.
// Asset classes with per-holding detail pages (FD, Gold, Crypto) deep-link
// to that holding; everything else lands on its list page. Returns null
// when there is no matching route — the row is rendered non-clickable.
function holdingRoute(h: { id: string; assetClass: string }): string | null {
  switch (h.assetClass) {
    case 'EQUITY':            return '/stocks';
    case 'MUTUAL_FUND':
    case 'ETF':               return '/mutual-funds';
    case 'FUTURES':
    case 'OPTIONS':           return '/fo';
    case 'BOND':
    case 'GOVT_BOND':
    case 'CORPORATE_BOND':    return '/bonds';
    case 'FIXED_DEPOSIT':     return `/fds/${h.id}`;
    case 'RECURRING_DEPOSIT': return '/fds';
    case 'PPF':
    case 'EPF':               return '/provident-fund';
    case 'GOLD_BOND':
    case 'GOLD_ETF':
    case 'PHYSICAL_GOLD':     return `/gold/${h.id}`;
    case 'PHYSICAL_SILVER':   return '/gold';
    case 'ULIP':
    case 'INSURANCE':         return '/insurance';
    case 'REAL_ESTATE':       return '/real-estate';
    case 'CRYPTOCURRENCY':    return `/crypto/${h.id}`;
    case 'FOREIGN_EQUITY':
    case 'FOREX_PAIR':        return '/forex';
    case 'NSC':
    case 'KVP':
    case 'SCSS':
    case 'SSY':
    case 'POST_OFFICE_MIS':
    case 'POST_OFFICE_RD':
    case 'POST_OFFICE_TD':
    case 'POST_OFFICE_SAVINGS': return '/post-office';
    case 'NPS':
    case 'PMS':
    case 'AIF':
    case 'PRIVATE_EQUITY':
    case 'REIT':
    case 'INVIT':
    case 'ART_COLLECTIBLES':
    case 'CASH':
    case 'OTHER':             return '/others';
    default:                  return null;
  }
}

export function DashboardPage() {
  const [selectedId, setSelectedId] = useState<string>('ALL');
  const [period, setPeriod] = useState<number>(365);
  // Phones: narrower value axis + room for the last date label on the chart.
  const isPhone = useMediaQuery('(max-width: 767px)');
  // Net-worth-only privacy toggle. Hidden by default so a screen-share or
  // co-worker glance doesn't reveal the headline number; everything else on
  // the page (MetricCards, charts, holdings) stays visible. This is local to
  // the dashboard — the global `usePrivacyStore` still controls the
  // page-wide privacy mode via the header toggle.
  const [netWorthHidden, setNetWorthHidden] = useState<boolean>(true);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const hideSensitive = usePrivacyStore((s) => s.hideSensitive);
  const dark = useThemeStore((s) => s.dark);
  const PIE_COLORS = dark ? PIE_COLORS_DARK : PIE_COLORS_LIGHT;
  // In-session collapse for the alerts bar. Intentionally NOT persisted —
  // every fresh load shows alerts expanded so the user re-sees them.
  const [alertsCollapsed, setAlertsCollapsed] = useState(false);

  // Sidebar asset class preferences — drive dashboard ordering + visibility.
  const assetSections = useAssetSectionsStore((s) => s.sections);
  const sectionVisibility = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const s of assetSections) m.set(s.key, s.visible);
    return m;
  }, [assetSections]);
  const sectionOrder = useMemo(() => {
    const m = new Map<string, number>();
    assetSections.forEach((s, i) => m.set(s.key, i));
    return m;
  }, [assetSections]);
  const isClassVisible = (cls: string) => sectionVisibility.get(assetClassSidebarKey(cls)) !== false;
  const isKeyVisible = (key: string) => sectionVisibility.get(key) !== false;
  const orderOf = (key: string) => sectionOrder.get(key) ?? 999;

  const portfoliosQuery = useQuery({
    queryKey: ['portfolios'],
    queryFn: () => portfoliosApi.list(),
  });
  const portfolios = portfoliosQuery.data ?? [];

  useEffect(() => {
    if (portfoliosQuery.isLoading) return;
    if (portfolios.length > 0) {
      // Belt-and-braces: this account clearly has a portfolio, so this
      // browser never needs to see onboarding again — set the flag here
      // too, not just on wizard completion, so a stale/missing flag on an
      // otherwise-onboarded browser can't trigger a re-run later.
      if (!localStorage.getItem('onboarding_v2_done')) {
        localStorage.setItem('onboarding_v2_done', '1');
      }
      return;
    }
    if (!localStorage.getItem('onboarding_v2_done')) {
      navigate('/onboarding', { replace: true });
    }
  }, [portfoliosQuery.isLoading, portfolios.length, navigate]);

  // An account that left onboarding unfinished (e.g. reloaded mid-setup)
  // goes back to it rather than an empty dashboard.
  const signedInUserId = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    if (isOnboardingUnfinished(signedInUserId)) navigate('/onboarding', { replace: true });
  }, [signedInUserId, navigate]);

  const netWorthQuery = useQuery({
    queryKey: ['dashboard', 'net-worth', selectedId],
    queryFn: () => dashboardApi.netWorth(selectedId !== 'ALL' ? selectedId : undefined),
  });

  const summariesQuery = useQuery({
    queryKey: ['dashboard', 'summaries', portfolios.map((p) => p.id).join(',')],
    queryFn: async () => Promise.all(portfolios.map((p) => portfoliosApi.summary(p.id))),
    enabled: portfolios.length > 0,
  });

  const recentTxQuery = useQuery({
    queryKey: ['transactions', 'recent'],
    queryFn: () => transactionsApi.list({ pageSize: 5 }),
  });

  const valuationQuery = useQuery({
    queryKey: ['dashboard', 'valuation', selectedId, period, portfolios.map((p) => p.id).join(',')],
    queryFn: async () => {
      const ids = selectedId === 'ALL' ? portfolios.map((p) => p.id) : [selectedId];
      const allSeries = await Promise.all(ids.map((id) => portfoliosApi.historicalValuation(id, period)));
      const merged: Record<string, { value: Decimal; invested: Decimal }> = {};
      for (const series of allSeries) {
        for (const pt of series) {
          const m = merged[pt.date] ?? { value: new Decimal(0), invested: new Decimal(0) };
          m.value = m.value.plus(toDecimal(pt.value));
          m.invested = m.invested.plus(toDecimal(pt.invested));
          merged[pt.date] = m;
        }
      }
      return Object.entries(merged)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, m]) => ({
          date,
          label: formatDateIST(date, { day: '2-digit', month: 'short', year: '2-digit' }),
          value: m.value.toNumber(),
          invested: m.invested.toNumber(),
        }));
    },
    enabled: portfolios.length > 0,
  });

  const userXirrQuery = useQuery({
    queryKey: ['user-xirr'],
    queryFn: () => reportsApi.userXirr(),
    enabled: portfolios.length > 0,
  });

  const holdingsQuery = useQuery({
    queryKey: ['dashboard', 'holdings', selectedId, portfolios.map((p) => p.id).join(',')],
    queryFn: async () => {
      const ids = selectedId === 'ALL' ? portfolios.map((p) => p.id) : [selectedId];
      // Through the shared per-portfolio cache that Stocks, Mutual Funds and
      // Portfolio detail read, so every page shows the same price snapshot
      // instead of the dashboard holding an older copy of its own.
      const all = await Promise.all(
        ids.map((id) =>
          queryClient.fetchQuery({
            queryKey: ['portfolio-holdings', id],
            queryFn: () => portfoliosApi.holdings(id),
          }),
        ),
      );
      // Sort by effective value: live price if available, otherwise cost basis
      return all.flat().sort((a, b) => {
        const av = toDecimal(a.currentValue ?? a.totalCost);
        const bv = toDecimal(b.currentValue ?? b.totalCost);
        return bv.comparedTo(av);
      });
    },
    enabled: portfolios.length > 0,
  });

  const refreshMutation = useMutation({
    mutationFn: () => assetsApi.refreshAll(),
    onSuccess: async (r) => {
      const n = r.holdings.updated;
      toast.success(
        n > 0
          ? `Re-priced ${n} holding${n !== 1 ? 's' : ''} at the latest prices`
          : 'Data refreshed — no new prices available',
      );
      await invalidatePriceViews(queryClient);
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Refresh failed')),
  });

  const totals = useMemo(() => {
    const summaries = summariesQuery.data ?? [];
    const filtered = selectedId === 'ALL' ? summaries : summaries.filter((s) => s.id === selectedId);
    const sum = (key: 'currentValue' | 'totalInvestment' | 'unrealisedPnL' | 'todaysChange') =>
      filtered.reduce((acc, s) => (s[key] != null ? acc.plus(toDecimal(s[key])) : acc), new Decimal(0));
    const currentValueD = sum('currentValue');
    const totalInvestmentD = sum('totalInvestment');
    const unrealisedPnLD = sum('unrealisedPnL');
    const todaysChangeD = sum('todaysChange');
    const unrealisedPct = totalInvestmentD.greaterThan(0)
      ? unrealisedPnLD.dividedBy(totalInvestmentD).times(100).toNumber() : 0;
    const priorValueD = currentValueD.minus(todaysChangeD);
    const todaysChangePct = priorValueD.greaterThan(0)
      ? todaysChangeD.dividedBy(priorValueD).times(100).toNumber() : null;
    // One portfolio's XIRR is that portfolio's. Several portfolios are NOT averaged:
    // an unweighted mean lets a tiny portfolio with a wild XIRR outvote the big
    // ones, so a −15% book read as +2.8%. The pooled all-portfolio XIRR (from the
    // user-level report) is used for the combined view instead.
    const singleXirr = filtered.length === 1 ? filtered[0]!.xirr : null;
    return {
      currentValue: currentValueD.toFixed(4),
      totalInvestment: totalInvestmentD.toFixed(4),
      unrealisedPnL: unrealisedPnLD.toFixed(4),
      unrealisedPnLD,
      unrealisedPct,
      todaysChange: todaysChangeD.toFixed(4),
      todaysChangeD,
      todaysChangePct,
      holdingCount: filtered.reduce((a, s) => a + (s.holdingCount ?? 0), 0),
      xirr: singleXirr ?? null,
    };
  }, [summariesQuery.data, selectedId]);

  if (portfoliosQuery.isLoading) return <DashboardSkeleton />;

  if (portfolios.length === 0) {
    return (
      <div className="space-y-4">
        <UpgradeBanner />
        <PageHeader title="Dashboard" description="Your financial command centre" />
        <EmptyState
          icon={Briefcase}
          title="No portfolios yet"
          description="Create your first portfolio to start tracking investments and other assets."
          action={<Button asChild><Link to="/onboarding">Get started</Link></Button>}
        />
      </div>
    );
  }

  const nw = netWorthQuery.data;
  const chartData = valuationQuery.data ?? [];
  const allHoldings = holdingsQuery.data ?? [];
  // Filter out holdings whose asset class section is hidden in the sidebar.
  const visibleHoldings = allHoldings.filter((h) => isClassVisible(h.assetClass));
  const topHoldings = visibleHoldings.slice(0, 10);
  const pieData = (nw?.allocationBreakdown ?? [])
    .filter((s) => s.numericValue > 0)
    .filter((s) => isKeyVisible(allocationSliceSidebarKey(s)));
  const alerts = nw?.alerts ?? [];

  return (
    <div className="space-y-4 sm:space-y-7">
      <FamilyScopeBanner />
      <UpgradeBanner />
      <PageHeader
        eyebrow="Dashboard"
        title="Your financial portrait"
        description="A complete, hand-curated view of every asset, liability, and signal — engineered for investors who read between the lines."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className="w-52">
              <option value="ALL">All portfolios ({portfolios.length})</option>
              {portfolios.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <DownloadReportButton type="dashboard" label="Export" />
            <Button variant="outline" onClick={() => refreshMutation.mutate()} disabled={refreshMutation.isPending}>
              {refreshMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh
            </Button>
          </div>
        }
      />

      {/* A failed fetch used to leave zeros ("0 holdings") with no sign anything
          was wrong. Say so, and let the user retry. */}
      {(summariesQuery.isError || holdingsQuery.isError || valuationQuery.isError || netWorthQuery.isError) && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-[200px]">
            Some of your figures could not be loaded just now, so the numbers below may be missing or zero.
            This usually clears in a few seconds.
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
              void queryClient.invalidateQueries({ queryKey: ['portfolios'] });
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Net Worth Hero — editorial */}
      {nw && (
        <Card tone="hero" className="reveal">
          <div className="relative px-4 py-5 sm:px-7 sm:py-7 md:px-9 md:py-8">
            <div className="flex items-start justify-between gap-6 flex-wrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-2">
                  <p
                    className="text-[11px] font-medium uppercase tracking-kerned text-accent-ink/85"
                    title="Gross: investments + real estate + vehicles, before loans & credit-card liabilities."
                  >
                    Total Net Worth · Consolidated <FeatureInfo id="dash.networth" className="ml-1 -my-1" />
                  </p>
                  <button
                    type="button"
                    onClick={() => setNetWorthHidden((v) => !v)}
                    aria-label={netWorthHidden ? 'Show net worth' : 'Hide net worth'}
                    aria-pressed={!netWorthHidden}
                    title={netWorthHidden ? 'Show net worth' : 'Hide net worth'}
                    className="tap-expand inline-flex h-6 w-6 items-center justify-center rounded-md text-accent-ink/70 hover:text-foreground hover:bg-foreground/5 transition-colors"
                  >
                    {netWorthHidden
                      ? <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
                      : <EyeOff className="h-3.5 w-3.5" strokeWidth={1.7} />}
                  </button>
                </div>
                <Money
                  hero
                  className="numeric-display-lg text-[clamp(1.8rem,5.6vw,4rem)] leading-[1.02] text-foreground break-words"
                  symbolClassName="text-[0.6em] -translate-y-[0.18em] text-accent-ink"
                >
                  {netWorthHidden ? '₹ • • • • • • •' : formatINR(nw.totalNetWorth)}
                </Money>
                <div className="mt-5 flex flex-wrap items-stretch gap-3 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 text-accent-ink/70" strokeWidth={1.7} />
                    <span className="tracking-tight">
                      {formatDateIST(new Date())}
                    </span>
                  </span>
                  <span className="w-px self-stretch bg-border/80" />
                  <span className="inline-flex items-baseline gap-1.5">
                    <span className="numeric text-[12px] font-medium text-foreground/90 tabular-nums">{totals.holdingCount}</span>
                    <span className="uppercase tracking-kerned text-[11px]">
                      {totals.holdingCount === 1 ? 'Holding' : 'Holdings'}
                    </span>
                  </span>
                  <span className="w-px self-stretch bg-border/80" />
                  <span className="inline-flex items-baseline gap-1.5">
                    <span className="numeric text-[12px] font-medium text-foreground/90 tabular-nums">{portfolios.length}</span>
                    <span className="uppercase tracking-kerned text-[11px]">
                      {portfolios.length === 1 ? 'Portfolio' : 'Portfolios'}
                    </span>
                  </span>
                  <span className="w-px self-stretch bg-border/80" />
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-accent-ink/70" strokeWidth={1.7} />
                    <span className="uppercase tracking-kerned text-[11px]">
                      {selectedId === 'ALL' ? 'All accounts' : 'Filtered'}
                    </span>
                  </span>
                </div>
              </div>
              <div className="hidden md:flex flex-col items-end gap-2 text-right max-w-[280px]">
                <span className="text-[11px] uppercase tracking-kerned text-muted-foreground">Composition</span>
                <p className="font-display-italic text-[18px] leading-[1.25] text-foreground/85">
                  &ldquo;Diversification is the only free lunch.&rdquo;
                </p>
                <span className="text-[11px] uppercase tracking-kerned text-muted-foreground/80">— Harry Markowitz</span>
              </div>
            </div>

            {/* Ornamental divider */}
            <div className="my-6 rule-ornament"><span /></div>

            {/* Breakdown row */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-x-5 gap-y-5 md:gap-x-0">
              {[
                { label: 'Investments', value: nw.portfolio.currentValue, color: 'hsl(70 95% 65%)', show: true },
                { label: 'Bank balances', value: nw.bankAccounts.totalValue, color: 'hsl(190 70% 60%)', show: toDecimal(nw.bankAccounts.totalValue).greaterThan(0) },
                { label: 'Real Estate', value: nw.realEstate.totalValue, color: 'hsl(25 80% 60%)', show: toDecimal(nw.realEstate.totalValue).greaterThan(0) },
                { label: 'Vehicles', value: nw.vehicles.totalValue, color: 'hsl(40 90% 62%)', show: toDecimal(nw.vehicles.totalValue).greaterThan(0) },
                { label: 'Insurance cover', hint: 'Total sum assured on active policies. Cover is protection, not an asset, so it is not added to your net worth.', value: nw.insurance.totalSumAssured, color: 'hsl(330 70% 68%)', show: nw.insurance.activePoliciesCount > 0 },
              ]
                .filter((item) => item.show)
                .map((item, i, arr) => (
                  <div
                    key={item.label}
                    className={`min-w-0 md:px-5 ${i === 0 ? 'md:pl-0' : ''} ${i < arr.length - 1 ? 'md:border-r md:border-border/60' : ''}`}
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="inline-block h-2 w-2 rounded-[1px] rotate-45 flex-shrink-0" style={{ background: item.color }} />
                      <span
                        className={`text-[11px] uppercase tracking-kerned text-muted-foreground ${'hint' in item && item.hint ? 'cursor-help' : ''}`}
                        title={'hint' in item ? item.hint : undefined}
                      >
                        {item.label}
                      </span>
                    </div>
                    <AutoFitText className="mt-0.5">
                      <Money className="numeric-display text-[19px] text-foreground">{formatINR(item.value)}</Money>
                    </AutoFitText>
                  </div>
                ))}
            </div>
          </div>
        </Card>
      )}

      <HealthScore />

      <GmailDashboardCards />

      {/* Alerts bar — collapsible. In-session only; reload re-expands. */}
      {alerts.length > 0 && (() => {
        const shown = alerts.slice(0, 4);
        const highest = shown.some(a => a.urgency === 'HIGH') ? 'HIGH'
          : shown.some(a => a.urgency === 'MEDIUM') ? 'MEDIUM' : 'LOW';
        return (
          <div className="space-y-2">
            {!alertsCollapsed ? (
              <>
                {shown.map((a, i) => (
                  <div key={i} className={`flex items-stretch rounded-lg border text-sm ${urgencyBg(a.urgency, dark)}`}>
                    <Link
                      to={alertHref(a.type)}
                      className="flex flex-1 items-center sm:items-start gap-2.5 sm:gap-3 px-3 sm:px-4 py-2.5 min-w-0 rounded-l-lg transition-colors hover:bg-foreground/[0.03] focus:outline-none focus:ring-2 focus:ring-primary/40"
                      title="Open section"
                    >
                      <UrgencyIcon urgency={a.urgency} dark={dark} />
                      {/* Phones: title on its own line, the reason under it (two
                          lines at most), so the why is readable without a tap. */}
                      <div className="flex-1 min-w-0">
                        <span className="block font-medium sm:inline">{a.title}</span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground line-clamp-2 sm:mt-0 sm:ml-2 sm:inline sm:text-sm sm:line-clamp-none">{a.description}</span>
                      </div>
                      {a.daysUntil != null && (
                        <span className={`text-xs font-medium flex-shrink-0 ${urgencyColor(a.urgency, dark)}`}>
                          {a.daysUntil <= 0 ? 'Overdue' : `${a.daysUntil}d`}
                        </span>
                      )}
                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0 sm:mt-0.5" strokeWidth={1.8} />
                    </Link>
                    {i === 0 && (
                      <button
                        type="button"
                        onClick={() => setAlertsCollapsed(true)}
                        aria-label="Collapse alerts"
                        title="Collapse alerts"
                        className="flex-shrink-0 px-2 grid place-items-center text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition-colors rounded-r-lg"
                      >
                        <ChevronDown className="h-4 w-4 rotate-180" strokeWidth={1.8} />
                      </button>
                    )}
                  </div>
                ))}
              </>
            ) : (
              <button
                type="button"
                onClick={() => setAlertsCollapsed(false)}
                aria-label="Expand alerts"
                className={`w-full flex items-center gap-3 rounded-lg border px-4 py-2 text-sm text-left transition-colors hover:bg-foreground/[0.02] ${urgencyBg(highest, dark)}`}
              >
                <UrgencyIcon urgency={highest} dark={dark} />
                <span className="flex-1 font-medium">
                  {alerts.length} alert{alerts.length === 1 ? '' : 's'}
                  <span className="text-muted-foreground font-normal ml-2">— click to expand</span>
                </span>
                <ChevronDown className="h-4 w-4 text-muted-foreground" strokeWidth={1.8} />
              </button>
            )}
          </div>
        );
      })()}

      {/* Liabilities summary — net worth after loans + CC debt */}
      {nw && toDecimal(nw.totalLiabilities).greaterThan(0) && (
        <Card className="reveal">
          <CardHeader className="flex-row items-start justify-between pb-3 sm:pb-4 flex-wrap gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-kerned text-accent-ink/80 mb-1.5">
                Liabilities · FY {nw.liabilities.financialYear}
              </p>
              <CardTitle className="text-[20px] sm:text-[22px] font-semibold tracking-tight">
                Loans &amp; credit cards <FeatureInfo id="dash.liabilities" className="ml-1.5" />
              </CardTitle>
            </div>
            <Link
              to="/loans"
              className="text-sm text-primary hover:underline inline-flex items-center gap-1.5 font-medium"
            >
              Manage <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3 overflow-hidden">
              {/* Net after debts — highlighted */}
              <div className="col-span-2 lg:col-span-1 rounded-xl border border-accent/30 bg-gradient-to-br from-accent/10 via-accent/5 to-transparent p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-7 w-7 rounded-md grid place-items-center bg-accent/15 text-accent-ink">
                    <Scale className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </div>
                  <div className="text-[11.5px] uppercase tracking-kerned text-muted-foreground font-medium">
                    Net after debts
                  </div>
                </div>
                <AutoFitText className="mt-0.5">
                  <Money className="numeric-display text-[18px] sm:text-[22px] lg:text-[26px] leading-tight font-semibold text-foreground">
                    {formatINR(nw.netWorthAfterLiabilities)}
                  </Money>
                </AutoFitText>
                <div className="text-[11px] text-muted-foreground mt-1">
                  Assets minus liabilities
                </div>
              </div>

              {/* Total outstanding */}
              <div className="rounded-xl border border-border/70 bg-card/40 p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-7 w-7 rounded-md grid place-items-center bg-negative/10 text-negative">
                    <Receipt className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0 break-words text-[11.5px] uppercase tracking-kerned text-muted-foreground font-medium">
                    Total outstanding
                  </div>
                </div>
                <AutoFitText className="mt-0.5">
                  <Money className="numeric-display text-[17px] sm:text-[20px] leading-tight font-semibold text-negative">
                    {formatINR(nw.totalLiabilities)}
                  </Money>
                </AutoFitText>
                <div className="text-[11px] text-muted-foreground mt-1">
                  Across all debts
                </div>
              </div>

              {/* Monthly EMI */}
              <div className="rounded-xl border border-border/70 bg-card/40 p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-7 w-7 rounded-md grid place-items-center bg-muted/70 text-foreground/80">
                    <HandCoins className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </div>
                  <div className="text-[11.5px] uppercase tracking-kerned text-muted-foreground font-medium">
                    Monthly EMI
                  </div>
                </div>
                <AutoFitText className="mt-0.5">
                  <Money className="numeric-display text-[17px] sm:text-[20px] leading-tight font-semibold">
                    {formatINR(nw.liabilities.monthlyEmiTotal)}
                  </Money>
                </AutoFitText>
                <div className="text-[11px] text-muted-foreground mt-1">
                  {nw.liabilities.loanCount} loan{nw.liabilities.loanCount === 1 ? '' : 's'}
                </div>
              </div>

              {/* Card balance */}
              <div className="rounded-xl border border-border/70 bg-card/40 p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-7 w-7 rounded-md grid place-items-center bg-muted/70 text-foreground/80">
                    <CreditCard className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </div>
                  <div className="text-[11.5px] uppercase tracking-kerned text-muted-foreground font-medium">
                    Card balance
                  </div>
                </div>
                <AutoFitText className="mt-0.5">
                  <Money className="numeric-display text-[17px] sm:text-[20px] leading-tight font-semibold">
                    {formatINR(nw.liabilities.totalCreditCardOutstanding)}
                  </Money>
                </AutoFitText>
                <div className="text-[11px] text-muted-foreground mt-1">
                  {nw.liabilities.creditCardCount} card{nw.liabilities.creditCardCount === 1 ? '' : 's'}
                </div>
              </div>

              {/* Interest paid YTD */}
              <div className="rounded-xl border border-border/70 bg-card/40 p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-7 w-7 rounded-md grid place-items-center bg-negative/10 text-negative">
                    <Percent className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </div>
                  <div className="text-[11.5px] uppercase tracking-kerned text-muted-foreground font-medium">
                    Interest paid YTD
                  </div>
                </div>
                <AutoFitText className="mt-0.5">
                  <Money className="numeric-display text-[17px] sm:text-[20px] leading-tight font-semibold text-negative">
                    {formatINR(nw.liabilities.interestPaidYTD)}
                  </Money>
                </AutoFitText>
                <div className="text-[11px] text-muted-foreground mt-1">
                  Principal: {formatINR(nw.liabilities.principalPaidYTD)}
                </div>
              </div>
            </div>
            {(nw.liabilities.upcomingEmis.length > 0 || nw.liabilities.overdueEmis.length > 0) && (
              <div className="mt-5 pt-4 border-t border-border/60 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
                {nw.liabilities.overdueEmis.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-negative">
                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                    {nw.liabilities.overdueEmis.length} EMI{nw.liabilities.overdueEmis.length === 1 ? '' : 's'} overdue
                  </span>
                )}
                {(() => {
                  const next = nw.liabilities.upcomingEmis[0];
                  if (!next) return null;
                  return (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <CalendarDays className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>
                        Next EMI:{' '}
                        <span className="text-foreground font-medium">{next.lenderName}</span>
                        {' '}on{' '}
                        <span className="text-foreground font-medium">
                          {formatDateIST(next.emiDate)}
                        </span>
                        {' '}—{' '}
                        <span className="text-foreground font-medium">{formatINR(next.emiAmount)}</span>
                      </span>
                    </span>
                  );
                })()}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Net worth trend — placed right after the headline number, the
          "look how far you've come" element per the feature spec. */}
      <NetWorthTrendChart />

      {/* Live FX rates strip — quick glance + click-through to /forex */}
      <DashboardFxStrip />

      {/* Tax estimate strip — FY summary + CA report download */}
      <DashboardTaxStrip />

      {/* Hidden costs — this year's fees and commissions, links to /hidden-costs */}
      <DashboardHiddenCostStrip />

      {/* Investment metric cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="reveal reveal-delay-1" title="Tradable + accrual holdings only. Excludes real estate, vehicles and insurance (those sit in Total Net Worth).">
          <MetricCard
            label="Portfolio value"
            value={formatINR(totals.currentValue)}
            icon={Wallet}
            hint={`${totals.holdingCount} holdings`}
          />
        </div>
        <div className="reveal reveal-delay-2" title="Sum of cost basis across all holdings (what you put in).">
          <MetricCard
            label="Total invested"
            value={formatINR(totals.totalInvestment)}
            icon={TrendingUp}
            hint={(() => {
              const pooled = userXirrQuery.data;
              const x =
                totals.xirr ??
                (selectedId === 'ALL' && pooled && pooled.reliable !== false ? pooled.xirr : null);
              const t = userXirrQuery.data?.twr;
              const parts: string[] = [];
              if (x != null) parts.push(`XIRR ${formatPercent(x * 100, 1)}`);
              if (t != null) parts.push(`TWR ${formatPercent(t * 100, 1)}`);
              return parts.length > 0 ? parts.join(' · ') : undefined;
            })()}
          />
        </div>
        <div className="reveal reveal-delay-3" title="Current value minus invested, across holdings only. Accrual assets contribute earned interest; not annualized.">
          <MetricCard
            label="Unrealised P&L"
            value={formatINR(totals.unrealisedPnL, { showSign: true })}
            icon={LineChartIcon}
            trend={{
              direction: totals.unrealisedPnLD.greaterThan(0) ? 'up' : totals.unrealisedPnLD.isNegative() ? 'down' : 'flat',
              value: formatPercent(totals.unrealisedPct, 2, true),
            }}
          />
        </div>
        <div className="reveal reveal-delay-4" title="Day move on market-priced holdings only (equities, MF, crypto, gold). Accrual/cost assets have no intraday change.">
          <MetricCard
            label="Today's change"
            value={formatINR(totals.todaysChange, { showSign: true })}
            icon={Percent}
            trend={{
              direction: totals.todaysChangeD.greaterThan(0) ? 'up' : totals.todaysChangeD.isNegative() ? 'down' : 'flat',
              value: totals.todaysChangePct != null ? formatPercent(totals.todaysChangePct, 2, true) : '—',
            }}
          />
        </div>
      </div>

      {/* Chart + Full Allocation Pie */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <div>
              <p className="text-[11px] uppercase tracking-kerned text-accent-ink/80 mb-1">Trajectory</p>
              <CardTitle className="text-[16px]">Portfolio value over time <FeatureInfo id="dash.value" className="ml-1.5" /></CardTitle>
            </div>
            <div className="flex gap-0.5 rounded-md border border-border/70 bg-background/40 p-0.5">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  onClick={() => setPeriod(opt.days)}
                  className={`px-2.5 py-1.5 sm:py-1 rounded-[5px] text-[11px] font-medium tracking-wide transition-all ${
                    period === opt.days
                      ? 'bg-foreground text-background shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {valuationQuery.isLoading ? (
              <div className="h-64 flex items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : chartData.length === 0 ? (
              <div className="h-64 grid place-items-center text-sm text-muted-foreground border border-dashed rounded-md">
                Add transactions to see your portfolio value over time
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart data={chartData} margin={{ top: 8, right: isPhone ? 32 : 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradValue" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%"  stopColor="hsl(var(--foreground))" stopOpacity={0.22} />
                      <stop offset="55%" stopColor="hsl(var(--foreground))" stopOpacity={0.06} />
                      <stop offset="100%" stopColor="hsl(var(--foreground))" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradInvested" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(var(--muted-foreground))" stopOpacity={0.10} />
                      <stop offset="95%" stopColor="hsl(var(--muted-foreground))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))', fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                    minTickGap={64}
                    dy={6}
                    padding={{ left: 8, right: 8 }}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))', fontFamily: 'JetBrains Mono' }}
                    axisLine={false} tickLine={false} width={isPhone ? 52 : 72}
                    tickFormatter={(v: number) =>
                      hideSensitive ? '•••'
                        : v >= 10_000_000 ? `₹${(v / 10_000_000).toFixed(1)}Cr`
                          : v >= 100_000 ? `₹${(v / 100_000).toFixed(1)}L`
                            : v >= 1_000 ? `₹${(v / 1_000).toFixed(0)}K`
                              : `₹${v.toFixed(0)}`}
                  />
                  <Tooltip
                    cursor={{ stroke: 'hsl(var(--foreground))', strokeWidth: 1, strokeDasharray: '3 3', strokeOpacity: 0.4 }}
                    contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: '8px', fontSize: 12, padding: '10px 12px', boxShadow: '0 12px 28px -16px hsl(var(--shadow-color) / 0.35)' }}
                    formatter={(v: number, name: string) => [hideSensitive ? '•••' : formatINR(v.toFixed(4)), name === 'value' ? 'Market value' : 'Invested']}
                    labelFormatter={(label, payload) => {
                      const iso = (payload?.[0]?.payload as { date?: string } | undefined)?.date;
                      return iso ? formatDateOnly(iso) : String(label);
                    }}
                    labelStyle={{ color: 'hsl(var(--muted-foreground))', marginBottom: 4, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.1em' }}
                  />
                  {/* Portfolio market value over time. The gross-cumulative
                      `invested` series is intentionally not plotted: it dwarfs
                      actual value (gross outflow ≫ current holdings) and forced
                      the Y-axis to a scale that flattened the value line. */}
                  <Area type="monotone" dataKey="value" stroke="hsl(var(--foreground))" strokeWidth={2} fill="url(#gradValue)" dot={chartData.length <= 10 ? { r: 2.5, fill: 'hsl(var(--foreground))', stroke: 'hsl(var(--card))', strokeWidth: 1.5 } : false} activeDot={{ r: 5, fill: 'hsl(var(--foreground))', stroke: 'hsl(var(--card))', strokeWidth: 2 }} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Full net-worth allocation pie */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Net worth breakdown <FeatureInfo id="dash.breakdown" className="ml-1.5" /></CardTitle>
          </CardHeader>
          <CardContent>
            {netWorthQuery.isLoading ? (
              <div className="h-64 flex items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : pieData.length === 0 ? (
              <div className="h-64 grid place-items-center text-sm text-muted-foreground border border-dashed rounded-md">Add holdings to see breakdown</div>
            ) : (
              <div>
                <ResponsiveContainer width="100%" height={180}>
                  <PieChart>
                    <Pie data={pieData} dataKey="numericValue" nameKey="label" cx="50%" cy="50%" innerRadius={48} outerRadius={80} paddingAngle={2}>
                      {pieData.map((entry, index) => (
                        <Cell key={`${entry.category}:${entry.key}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: '8px', fontSize: 12, padding: '10px 12px', boxShadow: '0 12px 28px -16px hsl(var(--shadow-color) / 0.35)' }}
                      itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
                      labelStyle={{ color: 'hsl(var(--muted-foreground))', marginBottom: 4, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.1em' }}
                      formatter={(v: number, _n: string, p: { payload?: { percent?: number; label?: string } }) => [
                        hideSensitive ? '•••' : `${formatINR(v.toFixed(4))} (${(p.payload?.percent ?? 0).toFixed(1)}%)`,
                        p.payload?.label ?? _n,
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-1 space-y-1.5 max-h-44 overflow-y-auto pr-1 max-md:max-h-none max-md:overflow-visible">
                  {pieData.map((s, i) => (
                    <div key={`${s.category}:${s.key}`} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="inline-block h-2.5 w-2.5 rounded-full flex-shrink-0" style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                        <span className="truncate text-muted-foreground">{labelForKey(s.key)}</span>
                      </div>
                      <div className="flex items-center gap-2 ml-2 flex-shrink-0">
                        <Money className="tabular-nums text-muted-foreground">{formatINR(s.value)}</Money>
                        <span className="tabular-nums font-medium w-12 text-right">{s.percent.toFixed(1)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Holdings — editorial ledger */}
      <Card className="overflow-hidden">
        <CardHeader className="flex-row items-end justify-between gap-4 pb-3 border-b border-dashed border-border/60">
          <div className="space-y-0.5">
            <CardTitle>Top holdings <FeatureInfo id="dash.topholdings" className="ml-1.5" /></CardTitle>
            <p className="text-xs text-muted-foreground">
              Ranked by current value{topHoldings.length > 0 ? ` · ${topHoldings.length} position${topHoldings.length === 1 ? '' : 's'}` : ''}
            </p>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link to={topHoldingsViewAllHref(selectedId)}>View all <ArrowRight className="h-3 w-3 ml-1" /></Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {holdingsQuery.isLoading ? (
            <div className="flex items-center justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : topHoldings.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">Add transactions to see your top holdings</p>
          ) : (
            <>
            {/* Compact mobile list — two lines per holding (name + value, then
                class + return). Replaces the card-ified table below md so the
                10-row list stays tight. */}
            <ul className="md:hidden divide-y divide-border/40 px-[var(--card-pad)]">
              {topHoldings.map((h, idx) => {
                const pnlD = toDecimal(h.unrealisedPnL ?? '0');
                const pos = pnlD.greaterThan(0), neg = pnlD.lessThan(0);
                const color = assetClassColor(h.assetClass, dark);
                const route = holdingRoute(h);
                const method = valuationMethodFor(h.assetClass);
                return (
                  <li key={h.id}>
                    <div
                      role={route ? 'link' : undefined}
                      tabIndex={route ? 0 : undefined}
                      aria-label={route ? `Open ${h.assetName}` : undefined}
                      onClick={route ? () => navigate(route) : undefined}
                      onKeyDown={route ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(route); } } : undefined}
                      className={`flex items-center gap-2.5 py-2 ${route ? 'cursor-pointer active:bg-muted/30' : ''}`}
                    >
                      <span className="w-4 shrink-0 text-[11px] tabular-nums text-muted-foreground/55">{String(idx + 1).padStart(2, '0')}</span>
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-medium text-foreground truncate">{h.assetName}</span>
                          <AutoFitText className="shrink-0 max-w-[48%] text-right">
                            <Money className="text-sm font-medium tabular-nums text-foreground">{h.currentValue ? formatINR(h.currentValue) : formatINR(h.totalCost)}</Money>
                          </AutoFitText>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-[11px] text-muted-foreground truncate">{ASSET_CLASS_LABELS[h.assetClass] ?? h.assetClass}</span>
                          {h.currentValue ? (
                            <span className={`shrink-0 inline-flex items-center gap-1 text-[11px] tabular-nums font-medium ${pos ? 'text-positive' : neg ? 'text-negative' : 'text-muted-foreground'}`}>
                              {pos && <span aria-hidden className="text-[8px] leading-none">▲</span>}
                              {neg && <span aria-hidden className="text-[8px] leading-none">▼</span>}
                              {h.unrealisedPnLPct != null
                                ? `${pos ? '+' : ''}${h.unrealisedPnLPct.toFixed(2)}%`
                                : (h.unrealisedPnL ? formatINR(h.unrealisedPnL, { showSign: true }) : '—')}
                              {method !== 'MARKET' && (
                                <span className="text-[11px] uppercase tracking-wide text-muted-foreground/65">{method === 'ACCRUAL' ? 'accrued' : 'cost'}</span>
                              )}
                            </span>
                          ) : (
                            <span className="shrink-0 text-[11px] text-muted-foreground/70">no price</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground/70 bg-muted/20">
                    <th className="w-10 py-2 pl-6 font-normal text-left" aria-hidden></th>
                    <th className="py-2 pr-4 font-normal text-left">Asset</th>
                    <th className="py-2 pr-4 font-normal text-left hidden sm:table-cell">Class</th>
                    <th className="py-2 pr-4 font-normal text-right hidden md:table-cell">Qty</th>
                    <th className="py-2 pr-4 font-normal text-right hidden md:table-cell">Avg cost</th>
                    <th className="py-2 pr-4 font-normal text-right">Value</th>
                    <th className="py-2 pr-6 font-normal text-right">Unrealised&nbsp;P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {topHoldings.map((h, idx) => {
                    const pnlD = toDecimal(h.unrealisedPnL ?? '0');
                    const pos = pnlD.greaterThan(0), neg = pnlD.lessThan(0);
                    const color = assetClassColor(h.assetClass, dark);
                    const route = holdingRoute(h);
                    return (
                      <tr
                        key={h.id}
                        role={route ? 'link' : undefined}
                        tabIndex={route ? 0 : undefined}
                        aria-label={route ? `Open ${h.assetName}` : undefined}
                        onClick={route ? () => navigate(route) : undefined}
                        onKeyDown={route ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(route); }
                        } : undefined}
                        className={`group border-t border-dashed border-border/40 hover:bg-muted/25 transition-colors animate-in fade-in fill-mode-both ${route ? 'cursor-pointer focus:outline-none focus:bg-muted/30' : ''}`}
                        style={{ animationDelay: `${idx * 25}ms`, animationDuration: '350ms' }}
                      >
                        {/* Rank + class-coloured hover accent */}
                        <td data-label="" className="relative w-10 py-2 pl-6 pr-2 align-middle">
                          <span
                            aria-hidden
                            className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r opacity-0 group-hover:opacity-100 transition-opacity"
                            style={{ backgroundColor: color }}
                          />
                          <span className="text-xs leading-none text-muted-foreground/60 tabular-nums group-hover:text-foreground/75 transition-colors">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                        </td>

                        {/* Asset */}
                        <td data-label="Asset" className="py-2 pr-4 align-middle">
                          <div className="text-sm font-medium leading-tight text-foreground truncate max-w-[220px]">{h.assetName}</div>
                          {h.symbol && (
                            <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground mt-0.5">{h.symbol}</div>
                          )}
                        </td>

                        {/* Class — colour dot + label */}
                        <td data-label="Class" className="py-2 pr-4 align-middle hidden sm:table-cell">
                          <div className="inline-flex items-center gap-2">
                            <span
                              aria-hidden
                              className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span className="text-xs text-muted-foreground">
                              {ASSET_CLASS_LABELS[h.assetClass] ?? h.assetClass}
                            </span>
                          </div>
                        </td>

                        {/* Qty */}
                        <td data-label="Qty" className="py-2 pr-4 text-right text-xs text-muted-foreground tabular-nums hidden md:table-cell">
                          {parseFloat(h.quantity).toLocaleString('en-IN', { maximumFractionDigits: 4 })}
                        </td>

                        {/* Avg cost */}
                        <td data-label="Avg cost" className="py-2 pr-4 text-right hidden md:table-cell">
                          <Money className="text-xs text-muted-foreground tabular-nums">{formatINR(h.avgCostPrice)}</Money>
                        </td>

                        {/* Value */}
                        <td data-label="Value" className="py-2 pr-4 text-right align-middle">
                          <AutoFitText>
                            <Money className="text-sm font-medium tabular-nums text-foreground">{h.currentValue ? formatINR(h.currentValue) : formatINR(h.totalCost)}</Money>
                          </AutoFitText>
                          {!h.currentValue && (
                            <div className="text-[11px] text-muted-foreground/70 mt-0.5">cost basis</div>
                          )}
                        </td>

                        {/* P&L */}
                        <td data-label="Unrealised P&L" className="py-2 pr-6 text-right align-middle">
                          {h.currentValue ? (
                            <>
                              <AutoFitText>
                                <div className={`inline-flex items-center justify-end gap-1.5 ${pos ? 'text-positive' : neg ? 'text-negative' : 'text-muted-foreground'}`}>
                                  {pos && <span aria-hidden className="text-[11px] leading-none translate-y-px">▲</span>}
                                  {neg && <span aria-hidden className="text-[11px] leading-none translate-y-px">▼</span>}
                                  <Money className="text-sm font-medium tabular-nums">{h.unrealisedPnL ? formatINR(h.unrealisedPnL, { showSign: true }) : '—'}</Money>
                                </div>
                              </AutoFitText>
                              {h.unrealisedPnLPct != null && (
                                <div className={`text-[11px] tabular-nums mt-0.5 ${pos ? 'text-positive/75' : neg ? 'text-negative/75' : 'text-muted-foreground'}`}>
                                  {pos ? '+' : ''}{h.unrealisedPnLPct.toFixed(2)}%
                                </div>
                              )}
                              {valuationMethodFor(h.assetClass) !== 'MARKET' && (
                                <div className="text-[11px] uppercase tracking-wide text-muted-foreground/70 mt-0.5">
                                  {valuationMethodFor(h.assetClass) === 'ACCRUAL' ? 'accrued' : 'at cost'}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-muted-foreground/70">no price</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Real Estate | Vehicles | Insurance — reorder + hide via sidebar prefs */}
      {nw && (() => {
        const realEstateCard = (
          <Card key="/real-estate">
            <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
              <div className="flex min-w-0 items-center gap-2">
                <Home className="h-4 w-4 shrink-0 text-muted-foreground" />
                <CardTitle className="flex items-center whitespace-nowrap">Real Estate <FeatureInfo id="page.realestate" className="ml-1.5" /></CardTitle>
              </div>
              <Button asChild variant="ghost" size="sm" className="shrink-0">
                <Link to="/rental">Manage <ArrowRight className="h-3 w-3 ml-1" /></Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              {nw.realEstate.count === 0 ? (
                <p className="text-sm text-muted-foreground">No properties added yet.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    <div className="flex flex-col justify-between rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Property value</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold">{formatINR(nw.realEstate.totalValue)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">{nw.realEstate.count} {nw.realEstate.count === 1 ? 'property' : 'properties'}</p>
                    </div>
                    <div className="flex flex-col justify-between rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Monthly rent</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold">{formatINR(nw.realEstate.monthlyRent)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">active tenancies</p>
                    </div>
                    <div className="flex flex-col justify-between rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Income YTD</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold text-green-600 dark:text-green-400">{formatINR(nw.realEstate.incomeYTD)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">rent received</p>
                    </div>
                    <div className="flex flex-col justify-between rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Net P&L YTD</p>
                      <AutoFitText className="mt-0.5">
                        <Money className={`text-sm sm:text-base font-semibold ${toDecimal(nw.realEstate.netYTD).greaterThanOrEqualTo(0) ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                          {formatINR(nw.realEstate.netYTD, { showSign: true })}
                        </Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">after expenses</p>
                    </div>
                  </div>
                  {nw.realEstate.overdueCount > 0 && (
                    <div className="flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-sm text-red-700 dark:text-red-400">
                      <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                      {nw.realEstate.overdueCount} overdue receipt{nw.realEstate.overdueCount > 1 ? 's' : ''}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        );

        const vehiclesCard = (
          <Card key="/vehicles">
            <CardHeader className="flex-row items-center justify-between pb-2">
              <div className="flex items-center gap-2">
                <Car className="h-4 w-4 text-muted-foreground" />
                <CardTitle>Vehicles <FeatureInfo id="page.vehicles" className="ml-1.5" /></CardTitle>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/vehicles">Manage <ArrowRight className="h-3 w-3 ml-1" /></Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              {nw.vehicles.count === 0 ? (
                <p className="text-sm text-muted-foreground">No vehicles added yet.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    <div className="rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Total value</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold">{formatINR(nw.vehicles.totalValue)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">{nw.vehicles.count} vehicle{nw.vehicles.count !== 1 ? 's' : ''}</p>
                    </div>
                    <div className="rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Pending challans</p>
                      <p className={`text-sm sm:text-base font-semibold mt-0.5 numeric ${nw.vehicles.pendingChallans > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                        {nw.vehicles.pendingChallans > 0 ? nw.vehicles.pendingChallans : 'None'}
                      </p>
                      <p className="text-xs text-muted-foreground">traffic fines</p>
                    </div>
                  </div>
                  {nw.vehicles.expiringItems.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Expiring soon</p>
                      {nw.vehicles.expiringItems.slice(0, 4).map((item, i) => (
                        <div key={i} className={`flex items-center justify-between rounded px-2.5 py-1.5 text-xs border ${urgencyBg(item.daysUntil <= 7 ? 'HIGH' : item.daysUntil <= 15 ? 'MEDIUM' : 'LOW', dark)}`}>
                          <span className="font-medium truncate">{item.type} — {item.label}</span>
                          <span className={`ml-2 flex-shrink-0 font-semibold ${urgencyColor(item.daysUntil <= 7 ? 'HIGH' : item.daysUntil <= 15 ? 'MEDIUM' : 'LOW', dark)}`}>
                            {item.daysUntil <= 0 ? 'Expired' : `${item.daysUntil}d`}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/30 px-3 py-2 text-sm text-green-700 dark:text-green-400">
                      <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                      All documents up to date
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        );

        const insuranceCard = (
          <Card key="/insurance">
            <CardHeader className="flex-row items-center justify-between pb-2">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-muted-foreground" />
                <CardTitle>Insurance <FeatureInfo id="page.insurance" className="ml-1.5" /></CardTitle>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to="/insurance">Manage <ArrowRight className="h-3 w-3 ml-1" /></Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-2 sm:space-y-3">
              {nw.insurance.activePoliciesCount === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {nw.insurance.lapsedPoliciesCount > 0
                    ? `No active cover — ${nw.insurance.lapsedPoliciesCount} ${nw.insurance.lapsedPoliciesCount === 1 ? 'policy' : 'policies'} may have lapsed.`
                    : 'No policies added yet.'}{' '}
                  {nw.insurance.lapsedPoliciesCount > 0 && <Link to="/insurance" className="underline">Review</Link>}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    <div className="rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Total sum assured</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold">{formatINR(nw.insurance.totalSumAssured)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">{nw.insurance.activePoliciesCount} active {nw.insurance.activePoliciesCount === 1 ? 'policy' : 'policies'}</p>
                    </div>
                    <div className="rounded-lg bg-muted/50 p-2 sm:p-3">
                      <p className="text-xs text-muted-foreground">Annual premium</p>
                      <AutoFitText className="mt-0.5">
                        <Money className="text-sm sm:text-base font-semibold">{formatINR(nw.insurance.annualPremiumTotal)}</Money>
                      </AutoFitText>
                      <p className="text-xs text-muted-foreground">per year total</p>
                    </div>
                  </div>
                  {nw.insurance.lapsedPoliciesCount > 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      {nw.insurance.lapsedPoliciesCount} more {nw.insurance.lapsedPoliciesCount === 1 ? 'policy' : 'policies'} may have lapsed (premium unpaid past grace) and {nw.insurance.lapsedPoliciesCount === 1 ? 'is' : 'are'} not counted here.{' '}
                      <Link to="/insurance" className="underline">Review</Link>
                    </p>
                  )}
                  {nw.insurance.upcomingRenewals.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Upcoming premiums</p>
                      {nw.insurance.upcomingRenewals.slice(0, 4).map((r) => (
                        <div key={r.policyId} className={`flex items-center justify-between rounded px-2.5 py-1.5 text-xs border ${urgencyBg(r.daysUntil <= 7 ? 'HIGH' : r.daysUntil <= 15 ? 'MEDIUM' : 'LOW', dark)}`}>
                          <div className="min-w-0">
                            <span className="font-medium">{r.insurer}</span>
                            <span className="text-muted-foreground ml-1">({r.type})</span>
                          </div>
                          <div className="ml-2 flex-shrink-0 text-right">
                            <div className={`font-semibold ${urgencyColor(r.daysUntil <= 7 ? 'HIGH' : r.daysUntil <= 15 ? 'MEDIUM' : 'LOW', dark)}`}>
                              {r.daysUntil <= 0 ? 'Due now' : `${r.daysUntil}d`}
                            </div>
                            <AutoFitText>
                              <Money className="text-muted-foreground">{formatINR(r.amount)}</Money>
                            </AutoFitText>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/30 px-3 py-2 text-sm text-green-700 dark:text-green-400">
                      <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                      No premiums due in the next 30 days
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        );

        const trio = [
          { key: '/real-estate', node: realEstateCard },
          { key: '/vehicles', node: vehiclesCard },
          { key: '/insurance', node: insuranceCard },
        ]
          .filter((c) => isKeyVisible(c.key))
          .sort((a, b) => orderOf(a.key) - orderOf(b.key));

        if (trio.length === 0) return null;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {trio.map((c) => c.node)}
          </div>
        );
      })()}

      {/* Recent transactions */}
      <Card>
        <CardHeader className="flex-row items-center justify-between pb-2">
          <CardTitle>Recent transactions <FeatureInfo id="dash.recent" className="ml-1.5" /></CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link to="/transactions">View all <ArrowRight className="h-3 w-3 ml-1" /></Link>
          </Button>
        </CardHeader>
        <CardContent>
          {recentTxQuery.data && recentTxQuery.data.items.length > 0 ? (
            <div className="space-y-0">
              {recentTxQuery.data.items.map((t) => (
                <div key={t.id} className="flex items-center justify-between py-2.5 border-b last:border-0 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{t.assetName}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatDateOnly(t.tradeDate)} · {transactionTypeLabel(t.transactionType)}
                    </div>
                  </div>
                  <div className="text-right tabular-nums ml-3 flex-shrink-0">
                    <div className="font-medium">{formatINR(t.netAmount)}</div>
                    <div className="text-xs text-muted-foreground">
                      {parseFloat(t.quantity).toLocaleString('en-IN', { maximumFractionDigits: 4 })} @ {formatINR(t.price)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-4 text-center">Add a manual transaction to see activity here.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" />
      <Card className="h-24 animate-pulse bg-muted/60" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => <Card key={i} className="h-28 animate-pulse bg-muted/60" />)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 h-80 animate-pulse bg-muted/60" />
        <Card className="h-80 animate-pulse bg-muted/60" />
      </div>
    </div>
  );
}

function GmailDashboardCards() {
  const q = useQuery({
    queryKey: ['mailboxes'],
    queryFn: () => mailboxesApi.list(),
  });
  const hasGmail = (q.data ?? []).some(
    (m) => m.provider === 'GMAIL_OAUTH' && m.isActive,
  );
  return (
    <div className="space-y-3">
      {!hasGmail && <ConnectGmailCard />}
      {hasGmail && <GmailScanProgressCard />}
    </div>
  );
}

