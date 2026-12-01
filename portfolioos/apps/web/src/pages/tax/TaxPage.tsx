import type { FeatureInfoKey } from '@/lib/featureInfo';
import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { AutoFitText } from '@/components/ui/AutoFitText';
import { useEffect, useMemo, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { ScrollTabs } from '@/components/ui/scroll-tabs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { FileDown, Loader2, Info, Pencil, RotateCcw, AlertTriangle, ChevronDown } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/stores/auth.store';
import { Decimal, toDecimal, formatDateOnly } from '@everypaisa/shared';
import {
  taxApi,
  type TaxGainsReport,
  type TaxIncomeReport,
  type Schedule43Report,
  type TaxHarvestReport,
  type TaxSummary,
  type GrandfatheringReport,
} from '@/api/tax.api';
import { useReportSubject } from '@/components/reports/useReportSubject';
import { LockedFeature } from '@/components/common/LockedFeature';
import { useEntitlement } from '@/hooks/useEntitlement';
import { apiErrorMessage } from '@/api/client';
import { errorFromResponse } from '@/lib/reportDownloads';
import toast from 'react-hot-toast';

import { signTone } from '@/lib/signTone';
type Tab =
  | 'summary'
  | 'schedule-112a'
  | 'schedule-112'
  | 'stcg'
  | 'ltcg'
  | 'intraday'
  | 'fno'
  | 'income'
  | 'harvest'
  | 'grandfathering';

const TABS: { key: Tab; label: string }[] = [
  { key: 'summary', label: 'Summary' },
  { key: 'schedule-112a', label: 'Schedule 112A' },
  { key: 'schedule-112', label: 'Schedule 112' },
  { key: 'stcg', label: 'STCG' },
  { key: 'ltcg', label: 'LTCG' },
  { key: 'intraday', label: 'Intraday' },
  { key: 'fno', label: 'F&O (Sec. 43(5))' },
  { key: 'income', label: 'Dividend & Interest' },
  { key: 'harvest', label: 'Tax Harvest' },
  { key: 'grandfathering', label: 'Grandfathering (112A FMV)' },
];

function currentFy(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

/** With no activity on record yet, only the current FY is meaningful. */
function fyOptionsFallback(): string[] {
  return [currentFy()];
}

function fmt(n: string | number | null | undefined, decimals = 2): string {
  if (n == null || n === '') return '—';
  let d: Decimal;
  try {
    d = toDecimal(n);
  } catch {
    return '—';
  }
  if (!d.isFinite()) return '—';
  const fixed = d.toFixed(decimals, Decimal.ROUND_HALF_EVEN);
  const [intPart, fracPart] = fixed.split('.');
  const negative = intPart!.startsWith('-');
  const digits = negative ? intPart!.slice(1) : intPart!;
  let grouped: string;
  if (digits.length <= 3) grouped = digits;
  else {
    const last3 = digits.slice(-3);
    const rest = digits.slice(0, -3);
    grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3;
  }
  const signed = negative ? '-' + grouped : grouped;
  return fracPart ? `${signed}.${fracPart}` : signed;
}

/** "₹1,234.50", or "-₹1,234.50" for a negative (the sign belongs before the rupee mark). */
function inr(n: string | number | null | undefined, decimals = 2): string {
  const f = fmt(n, decimals);
  if (f === '—') return f;
  return f.startsWith('-') ? `-₹${f.slice(1)}` : `₹${f}`;
}

function isZeroMoney(s: string | number | null | undefined): boolean {
  if (s == null || s === '') return true;
  try {
    return toDecimal(s).isZero();
  } catch {
    return true;
  }
}

/**
 * Rate actually applied to a section: tax / taxable. A year that straddles a
 * rate change mixes two rates, so this is shown instead of a single statutory
 * rate; with nothing taxable, the statutory rate (when known) is shown.
 */
function effectiveRate(section: { taxable: string; tax: string }, statutoryPct: number | null): string {
  try {
    const taxable = toDecimal(section.taxable);
    if (taxable.isZero()) return statutoryPct == null ? '—' : `${statutoryPct}%`;
    return `${toDecimal(section.tax).dividedBy(taxable).times(100).toDecimalPlaces(2).toString()}%`;
  } catch {
    return '—';
  }
}

/**
 * Computes days remaining until the oldest lot of a holding crosses the LTCG
 * threshold. Returns null if already long-term eligible.
 * Threshold: 12 months for EQUITY/ETF/MUTUAL_FUND, 24 for FOREIGN_EQUITY,
 * 36 for everything else. Uses 365/730/1095 days approximation matching the
 * backend (longTermThresholdMonths × 30 ≈ those day counts are close enough
 * at the UX level — exact to within 1–2 days).
 */
function daysToLtcg(oldestBuyDateIso: string, assetClass: string): number | null {
  const thresholdDays =
    ['EQUITY', 'ETF', 'MUTUAL_FUND'].includes(assetClass) ? 365
    : assetClass === 'FOREIGN_EQUITY' ? 730
    : 1095;
  const oldest = new Date(oldestBuyDateIso);
  const now = new Date();
  const heldDays = Math.floor((now.getTime() - oldest.getTime()) / (24 * 60 * 60 * 1000));
  const remaining = thresholdDays - heldDays;
  return remaining > 0 ? remaining : null; // null means already LTCG-eligible
}

export function TaxPage() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const reportSubject = useReportSubject();
  const [tab, setTab] = useState<Tab>('summary');
  const [fy, setFy] = useState<string>('');
  // F&O Schedule 43 is a Pro/Advisor feature; the API refuses it below that,
  // which used to leave the tab blank. Show the lock instead of asking.
  const fnoEntitlement = useEntitlement('FNO_SCHEDULE_43');

  const availableFysQ = useQuery({
    queryKey: ['tax-available-fys'],
    queryFn: () => taxApi.availableFys(),
    staleTime: 60_000,
  });

  // Pick the latest FY that has actual data; fall back to the current FY.
  // Without this the dropdown defaults to today's FY and shows ₹0 across
  // the board if the user's last transactions were in a prior FY.
  useEffect(() => {
    if (fy) return;
    const fromApi = availableFysQ.data?.fys ?? [];
    if (fromApi.length > 0) setFy(fromApi[0]!);
    else if (availableFysQ.isFetched) setFy(currentFy());
  }, [availableFysQ.data, availableFysQ.isFetched, fy]);

  const fyOptions = useMemo<string[]>(() => {
    const fromApi = availableFysQ.data?.fys ?? [];
    if (fromApi.length > 0) return fromApi;
    return fyOptionsFallback();
  }, [availableFysQ.data]);

  const summaryQ = useQuery({
    queryKey: ['tax-summary', fy],
    queryFn: () => taxApi.summary(fy),
    enabled: tab === 'summary' && !!fy,
  });
  const s112AQ = useQuery({
    queryKey: ['tax-112a', fy],
    queryFn: () => taxApi.schedule112A(fy),
    enabled: tab === 'schedule-112a' && !!fy,
  });
  const s112Q = useQuery({
    queryKey: ['tax-112', fy],
    queryFn: () => taxApi.schedule112(fy),
    enabled: tab === 'schedule-112' && !!fy,
  });
  const stcgQ = useQuery({
    queryKey: ['tax-stcg', fy],
    queryFn: () => taxApi.stcg(fy),
    enabled: tab === 'stcg' && !!fy,
  });
  const ltcgQ = useQuery({
    queryKey: ['tax-ltcg', fy],
    queryFn: () => taxApi.ltcg(fy),
    enabled: tab === 'ltcg' && !!fy,
  });
  const intradayQ = useQuery({
    queryKey: ['tax-intraday', fy],
    queryFn: () => taxApi.intraday(fy),
    enabled: tab === 'intraday' && !!fy,
  });
  const fnoQ = useQuery({
    queryKey: ['tax-fno', fy],
    queryFn: () => taxApi.schedule43(fy),
    enabled: tab === 'fno' && !!fy && fnoEntitlement.allowed,
  });
  const incomeQ = useQuery({
    queryKey: ['tax-income', fy],
    queryFn: () => taxApi.income(fy),
    enabled: tab === 'income' && !!fy,
  });
  const harvestQ = useQuery({
    queryKey: ['tax-harvest', fy],
    queryFn: () => taxApi.harvest(fy),
    enabled: tab === 'harvest' && !!fy,
  });
  const grandfatheringQ = useQuery({
    queryKey: ['tax-grandfathering', fy],
    queryFn: () => taxApi.grandfathering(fy),
    // Also needed by the Schedule 112A tab's FMV status line, not just the
    // Grandfathering tab itself.
    enabled: (tab === 'grandfathering' || tab === 'schedule-112a') && !!fy,
  });

  /**
   * Fetch a download with the "Download reports for" subject on the URL (raw
   * fetch skips the axios interceptor that would carry the family header) and
   * save it. Failures show the server's own message as a toast.
   */
  const saveDownload = (url: string, filename: string) => {
    fetch(reportSubject.appendTo(url), { headers: { Authorization: `Bearer ${accessToken}` } })
      .then(async (r) => {
        if (!r.ok) throw await errorFromResponse(r);
        const blob = await r.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
      })
      .catch((e) => toast.error(apiErrorMessage(e, 'Download failed')));
  };

  // The ITR-portal CSV uses the subject-aware Schedule 112A endpoint; the
  // Grandfathering tab's copy goes to /grandfathering.csv, which now resolves
  // the subject the same way. Both fill the FMV column where it is known.
  const downloadCsv = () =>
    saveDownload(taxApi.schedule112ACsvUrl(fy), `schedule-112a-${fy}${reportSubject.filenameSuffix}.csv`);

  const downloadGrandfatheringCsv = () =>
    saveDownload(
      taxApi.grandfatheringCsvUrl(fy),
      `schedule-112a-grandfathering-${fy}${reportSubject.filenameSuffix}.csv`,
    );

  const downloadTaxReport = () =>
    saveDownload(
      taxApi.capitalGainsTaxReportUrl(fy),
      `capital-gains-tax-report-${fy}${reportSubject.filenameSuffix}.pdf`,
    );

  return (
    <div>
      <PageHeader
        eyebrow="Planning"
        title="Tax Planning"
        description="Capital gains, business income and tax-harvesting across all portfolios, laid out for the ITR."
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card/60 p-3.5 sm:p-4">
        <div className="min-w-[8.5rem] flex-1 sm:flex-none">
          <Label>Financial year</Label>
          <Select className="mt-1 w-full sm:w-auto" value={fy} onChange={(e) => setFy(e.target.value)}>
            {fyOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </div>
        {/* Governs the downloads on this page only. The tables below stay
            your own, so the label says "Download" rather than implying the
            whole page follows the selection. Tax artefacts are per-assessee
            — there is no "whole family" option here, and the server refuses
            one, because a combined return is not a valid filing for
            anybody. */}
        {reportSubject.enabled && (
          <div className="min-w-[11rem] flex-1 sm:flex-none">
            <Label>Download reports for</Label>
            <Select
              className="mt-1 w-full sm:w-52"
              value={reportSubject.subject}
              onChange={(e) => reportSubject.setSubject(e.target.value)}
            >
              {reportSubject.options
                .filter((o) => o.value !== 'family')
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </Select>
          </div>
        )}
        {tab === 'schedule-112a' && (
          <Button variant="outline" className="w-full sm:ml-auto sm:w-auto" onClick={downloadCsv}>
            <FileDown className="h-4 w-4" /> ITR-portal CSV
          </Button>
        )}
        {tab === 'grandfathering' && (
          <Button variant="outline" className="w-full sm:ml-auto sm:w-auto" onClick={downloadGrandfatheringCsv}>
            <FileDown className="h-4 w-4" /> Schedule 112A CSV (with FMV)
          </Button>
        )}
        {tab === 'summary' && (
          <>
            <Button variant="outline" className="w-full gap-1 sm:ml-auto sm:w-auto" onClick={downloadTaxReport}>
              <FileDown className="h-4 w-4" />
              CA Tax Report (PDF)
            </Button>
            <p className="basis-full text-[12px] leading-snug text-muted-foreground">
              One PDF for your CA: tax summary, unrealised snapshot, harvesting opportunities and full transaction detail.
            </p>
          </>
        )}
      </div>

      <ScrollTabs aria-label="Tax report sections" activeKey={tab} className="mb-5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-current={tab === t.key ? 'page' : undefined}
            className={cn(
              'focus-ring inline-flex shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] transition-colors',
              tab === t.key
                ? 'bg-card font-medium text-foreground shadow-sm ring-1 ring-border/60'
                : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </ScrollTabs>

      {tab === 'summary' && (
        <SummaryView data={summaryQ.data} loading={summaryQ.isLoading} />
      )}
      {tab === 'schedule-112a' && (
        <GainsView
          data={s112AQ.data}
          loading={s112AQ.isLoading}
          kind="Schedule 112A · LTCG on listed equity / equity MF"
          showRate
          grandfatheringData={grandfatheringQ.data}
          onEditFmv={() => setTab('grandfathering')}
        />
      )}
      {tab === 'schedule-112' && (
        <GainsView
          data={s112Q.data}
          loading={s112Q.isLoading}
          kind="Schedule 112 · LTCG on other assets (with indexation)"
          showIndexed
        />
      )}
      {tab === 'stcg' && (
        <GainsView data={stcgQ.data} loading={stcgQ.isLoading} kind="Short-Term Capital Gains" />
      )}
      {tab === 'ltcg' && (
        <GainsView data={ltcgQ.data} loading={ltcgQ.isLoading} kind="Long-Term Capital Gains" showIndexed />
      )}
      {tab === 'intraday' && (
        <GainsView data={intradayQ.data} loading={intradayQ.isLoading} kind="Intraday (Sec. 43(5) Speculative)" />
      )}
      {tab === 'fno' &&
        (fnoEntitlement.allowed ? (
          <Schedule43View data={fnoQ.data} loading={fnoQ.isLoading} />
        ) : (
          <LockedFeature requiredTier={fnoEntitlement.requiredTier} featureName="F&O (Sec. 43(5))" compact>
            {null}
          </LockedFeature>
        ))}
      {tab === 'income' && <IncomeView data={incomeQ.data} loading={incomeQ.isLoading} />}
      {tab === 'harvest' && <HarvestView data={harvestQ.data} loading={harvestQ.isLoading} />}
      {tab === 'grandfathering' && (
        <GrandfatheringView data={grandfatheringQ.data} loading={grandfatheringQ.isLoading} fy={fy} />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div className="flex items-center gap-2 text-muted-foreground p-8 text-sm">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading…
    </div>
  );
}

interface BreakdownLine {
  key: string;
  section: string;
  description: React.ReactNode;
  gain: string;
  taxable: string;
  rate: string;
  tax: string;
}

const BREAKDOWN_COLS = 'md:grid-cols-[92px_minmax(0,1fr)_repeat(4,104px)]';

function BreakdownRow({ line }: { line: BreakdownLine }) {
  return (
    <li
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5 md:items-center md:gap-y-0',
        BREAKDOWN_COLS,
      )}
    >
      <div className="min-w-0 md:contents">
        <span className="mb-1 inline-flex w-fit items-center rounded-md bg-muted px-2 py-0.5 text-[11.5px] font-semibold text-foreground/80 md:mb-0">
          {line.section}
        </span>
        <p className="text-[13.5px] leading-snug">{line.description}</p>
      </div>
      <div className="col-span-2 grid grid-cols-3 gap-2 md:contents">
        <div className="md:text-right">
          <p className="text-[11px] text-muted-foreground md:hidden">Gain</p>
          <p className={cn('text-[13.5px] tabular-nums', signTone(line.gain))}>{inr(line.gain)}</p>
        </div>
        <div className="md:text-right">
          <p className="text-[11px] text-muted-foreground md:hidden">Taxable</p>
          <p className="text-[13.5px] tabular-nums">{inr(line.taxable)}</p>
        </div>
        <div className="md:text-right">
          <p className="text-[11px] text-muted-foreground md:hidden">Rate</p>
          <p className="text-[13.5px] tabular-nums">{line.rate}</p>
        </div>
      </div>
      <p className="col-start-2 row-start-1 text-right text-[15px] font-semibold tabular-nums md:col-start-auto md:row-start-auto md:text-[13.5px]">
        <span className="mr-1.5 text-[11px] font-normal text-muted-foreground md:hidden">Tax</span>{inr(line.tax)}
      </p>
    </li>
  );
}

function SummaryView({ data, loading }: { data: TaxSummary | undefined; loading: boolean }) {
  if (loading) return <Loading />;
  if (!data) return null;
  const cg = data.capitalGains;

  const lines: BreakdownLine[] = [
    {
      key: '111a',
      section: 'Sec. 111A',
      description: 'STCG on listed equity (STT paid)',
      gain: cg.section111A_stcgEquity.gain,
      taxable: cg.section111A_stcgEquity.taxable,
      rate: effectiveRate(cg.section111A_stcgEquity, data.rates.stcgEquityPct),
      tax: cg.section111A_stcgEquity.tax,
    },
    {
      key: '112a',
      section: 'Sec. 112A',
      description: `LTCG on listed equity (exemption used ${inr(cg.section112A_ltcgEquity.exemption, 0)} of ${inr(data.rates.ltcgEquityExemption, 0)})`,
      gain: cg.section112A_ltcgEquity.gain,
      taxable: cg.section112A_ltcgEquity.taxable,
      rate: effectiveRate(cg.section112A_ltcgEquity, data.rates.ltcgEquityPct),
      tax: cg.section112A_ltcgEquity.tax,
    },
    {
      key: '112',
      section: 'Sec. 112',
      description: 'LTCG on other assets (with / without indexation)',
      gain: cg.section112_ltcgOther.gain,
      taxable: cg.section112_ltcgOther.taxable,
      rate: effectiveRate(cg.section112_ltcgOther, data.rates.ltcgOtherNonIndexedPct),
      tax: cg.section112_ltcgOther.tax,
    },
    {
      key: 'slab',
      section: 'Slab',
      description: 'STCG on non-equity (debt, bonds, gold, etc.)',
      gain: cg.stcgOther.gain,
      taxable: cg.stcgOther.taxable,
      rate: `${data.rates.slabPct}%`,
      tax: cg.stcgOther.tax,
    },
    {
      key: 'intraday',
      section: 'Sec. 43(5)',
      description: 'Intraday speculative business income',
      gain: cg.intradaySpeculative.gain,
      taxable: cg.intradaySpeculative.taxable,
      rate: `${data.rates.slabPct}%`,
      tax: cg.intradaySpeculative.tax,
    },
    ...(!isZeroMoney(cg.virtualDigitalAssets.gain)
      ? [
          {
            key: '115bbh',
            section: 'Sec. 115BBH',
            description: 'Virtual digital assets (losses cannot be set off)',
            gain: cg.virtualDigitalAssets.gain,
            taxable: cg.virtualDigitalAssets.taxable,
            rate: effectiveRate(cg.virtualDigitalAssets, null),
            tax: cg.virtualDigitalAssets.tax,
          },
        ]
      : []),
    {
      key: 'fno',
      section: 'Sec. 43(5)',
      description: (
        <>
          F&O non-speculative
          {data.fnoBusinessIncome.auditApplicable && <span className="ml-1.5 text-[12px] text-amber-600 dark:text-amber-400">· Sec. 44AB audit</span>}
        </>
      ),
      gain: data.fnoBusinessIncome.netPnl,
      taxable: data.fnoBusinessIncome.netPnl,
      rate: `${data.rates.slabPct}%`,
      tax: data.fnoBusinessIncome.tax,
    },
  ];
  // Sections with nothing in them stay available, tucked below the active ones,
  // so the list opens on what actually produced gain or tax.
  const isIdle = (l: BreakdownLine) => isZeroMoney(l.gain) && isZeroMoney(l.taxable) && isZeroMoney(l.tax);
  const active = lines.filter((l) => !isIdle(l));
  const idle = lines.filter(isIdle);

  const g = toDecimal(data.totalRealisedGain);
  const effective =
    g.isZero() || g.isNegative() ? '—' : `${toDecimal(data.totalEstimatedTax).dividedBy(g).times(100).toFixed(2)}%`;

  const carry = [
    { label: 'Short-term', v: data.carryForward.shortTermLoss },
    { label: 'Long-term', v: data.carryForward.longTermLoss },
    { label: 'Speculative', v: data.carryForward.speculativeLoss },
  ];
  const hasCarry = carry.some((c) => !isZeroMoney(c.v));

  return (
    <div className="space-y-4">
      {data.unmatchedSales.count > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 text-[13px] leading-relaxed">
            <p className="text-[14px] font-semibold">
              {data.unmatchedSales.count} sale{data.unmatchedSales.count === 1 ? ' has' : 's have'} no purchase recorded
              {data.unmatchedSales.assets.length > 0 && (
                <span className="font-normal">
                  {' '}({data.unmatchedSales.assets.slice(0, 3).join(', ')}
                  {data.unmatchedSales.assets.length > 3 ? ' …' : ''})
                </span>
              )}
            </p>
            <p className="mt-1">
              The full sale value ({inr(data.unmatchedSales.proceeds)}) is counted as profit, so the gain and tax below
              are higher than they will be. Add the missing purchase in{' '}
              <Link to="/transactions" className="font-medium underline">Transactions</Link> to correct it.
            </p>
          </div>
        </div>
      )}

      <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <p className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">Total realised gain · FY {data.financialYear} <FeatureInfo id="tax.realised" /></p>
        <p className={cn('mt-1 break-words text-[32px] font-semibold leading-tight tabular-nums tracking-tight sm:text-[40px]', signTone(data.totalRealisedGain))}>
          {inr(data.totalRealisedGain)}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p className="flex items-center gap-1 text-[12px] text-muted-foreground">Estimated tax <FeatureInfo id="tax.esttax" /></p>
            <AutoFitText className="mt-1"><p className="text-[19px] font-semibold tabular-nums">{inr(data.totalEstimatedTax)}</p></AutoFitText>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">Excludes surcharge & cess</p>
          </div>
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p className="flex items-center gap-1 text-[12px] text-muted-foreground">Effective rate <FeatureInfo id="tax.effrate" /></p>
            <p className="mt-1 text-[19px] font-semibold tabular-nums">{effective}</p>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">Tax / realised gain</p>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="px-4 pb-3 pt-4 sm:px-5">
          <div className="flex items-center gap-2"><h2 className="text-[15px] font-semibold">Capital gains breakdown</h2><FeatureInfo id="tax.breakdown" /></div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">By section of the Income-tax Act</p>
        </div>

        <div className={cn('hidden border-y border-border/60 bg-muted/30 px-5 py-2 text-[11.5px] text-muted-foreground md:grid', BREAKDOWN_COLS)}>
          <span>Section</span>
          <span>Description</span>
          <span className="text-right">Gain</span>
          <span className="text-right">Taxable</span>
          <span className="text-right">Rate</span>
          <span className="text-right">Tax</span>
        </div>

        <ul className="divide-y divide-border/60 border-t border-border/60 md:border-t-0">
          {active.length === 0 ? (
            <li className="px-5 py-5 text-[13px] text-muted-foreground">No gains or tax in any section this year.</li>
          ) : (
            active.map((l) => <BreakdownRow key={l.key} line={l} />)
          )}
        </ul>

        {idle.length > 0 && (
          <details className="group border-t border-border/60">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[12.5px] text-muted-foreground hover:text-foreground sm:px-5">
              <span>
                {idle.length} section{idle.length === 1 ? '' : 's'} with nothing this year
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <ul className="divide-y divide-border/60 border-t border-border/60">
              {idle.map((l) => (
                <BreakdownRow key={l.key} line={l} />
              ))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-border bg-muted/30 px-4 py-3.5 text-[14px] font-semibold sm:px-5">
          <span>Total</span>
          <span className="flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
            <span>
              <span className="mr-1.5 text-[11.5px] font-normal text-muted-foreground">Gain</span>{inr(data.totalRealisedGain)}
            </span>
            <span>
              <span className="mr-1.5 text-[11.5px] font-normal text-muted-foreground">Tax</span>{inr(data.totalEstimatedTax)}
            </span>
          </span>
        </div>

        {(data.slabIsEstimate || hasCarry) && (
          <div className="space-y-2.5 border-t border-border/60 px-4 py-3.5 text-[12.5px] text-muted-foreground sm:px-5">
            {data.slabIsEstimate && (
              <p className="flex items-start gap-2">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>
                  Slab-rate lines use {data.rates.slabPct}% because your income-tax slab is not on file. Add it in your
                  risk profile for an exact figure.
                </span>
              </p>
            )}
            {hasCarry && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1">Losses to carry forward</span><FeatureInfo id="tax.carry" className="mr-1" />
                {carry
                  .filter((c) => !isZeroMoney(c.v))
                  .map((c) => (
                    <span key={c.label} className="rounded-full bg-muted px-2.5 py-0.5 tabular-nums text-foreground/80 ring-1 ring-border/70">
                      {c.label} {inr(c.v)}
                    </span>
                  ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center gap-2"><h2 className="text-[15px] font-semibold">Other income</h2><FeatureInfo id="tax.otherincome" /></div>
        <p className="mt-0.5 text-[12px] text-muted-foreground">Taxed at your slab, outside the estimate above</p>
        <div className="mt-3.5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p className="text-[12px] text-muted-foreground">Dividends</p>
            <p className="mt-1 text-[15px] font-semibold tabular-nums">{inr(data.otherIncome.dividend)}</p>
          </div>
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p className="text-[12px] text-muted-foreground">Interest</p>
            <p className="mt-1 text-[15px] font-semibold tabular-nums">{inr(data.otherIncome.interest)}</p>
          </div>
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p
              className="text-[12px] text-muted-foreground"
              title="Interest built up inside your FDs, RDs, NSC and post-office deposits this year, counted up to today even if nothing was paid out. Taxable at slab rate for most investors; an estimate."
            >
              Deposit interest accrued
            </p>
            <p className="mt-1 text-[15px] font-semibold tabular-nums">{inr(data.otherIncome.accruedDepositInterest)}</p>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">FD, RD, NSC</p>
          </div>
          <div className="rounded-xl bg-muted/40 px-3.5 py-3">
            <p className="text-[12px] text-muted-foreground">Maturity proceeds</p>
            <p className="mt-1 text-[15px] font-semibold tabular-nums">{inr(data.otherIncome.maturity)}</p>
          </div>
        </div>
      </section>

      <details className="group rounded-2xl border border-border bg-card/60">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-[13px] font-medium sm:px-5">
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 text-muted-foreground" aria-hidden />
            How this is worked out
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-2.5 border-t border-border/60 px-4 py-3.5 text-[12.5px] leading-relaxed text-muted-foreground sm:px-5">
          <p>
            Taxable amounts are after setting off losses (short-term losses against any capital gain, long-term losses
            against long-term gains only) and the 112A exemption; rates follow each sale&apos;s date.
          </p>
          <p>
            Estimates use current statutory rates and exclude surcharge, cess, deductions (Sec. 80C / Sec. 80D) and
            set-off of brought-forward losses. Sec. 112A gains on pre-31-Jan-2018 equity already use the 31-Jan-2018 FMV
            where it is known (grandfathering). Confirm with your CA before filing.
          </p>
        </div>
      </details>
    </div>
  );
}

/* ── Shared pieces for the report tabs ───────────────────────────────── */

function Tile({
  label,
  value,
  sub,
  tone,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: string;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0 rounded-xl bg-muted/40 px-3.5 py-3', className)}>
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className={cn('mt-1 break-words text-[17px] font-semibold tabular-nums', tone)}>{value}</p>
      {sub && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

const GAIN_INFO: Record<string, FeatureInfoKey> = {
  'Short-Term Capital Gains': 'tax.stcg',
  'Long-Term Capital Gains': 'tax.ltcg',
  'Intraday (Sec. 43(5) Speculative)': 'tax.intraday',
  'Schedule 112A · LTCG on listed equity / equity MF': 'tax.s112a',
  'Schedule 112 · LTCG on other assets (with indexation)': 'tax.s112',
};

function Panel({
  title,
  subtitle,
  children,
  flush,
  info,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  flush?: boolean;
  info?: FeatureInfoKey;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="px-4 pb-3 pt-4 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold leading-snug">{title}</h2>
          {info && <FeatureInfo id={info} />}
        </div>
        {subtitle && <p className="mt-0.5 text-[12px] text-muted-foreground">{subtitle}</p>}
      </div>
      <div className={flush ? '' : 'px-4 pb-4 sm:px-5'}>{children}</div>
    </section>
  );
}

function Alert({ tone = 'amber', children }: { tone?: 'amber'; children: React.ReactNode }) {
  void tone;
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-[13px] leading-relaxed text-amber-800 dark:text-amber-200"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The long "how to read this" notes, kept but tucked away. */
function Notes({ children }: { children: React.ReactNode }) {
  return (
    <details className="group rounded-2xl border border-border bg-card/60">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-[13px] font-medium sm:px-5">
        <span className="flex items-center gap-2">
          <Info className="h-4 w-4 text-muted-foreground" aria-hidden />
          How this is worked out
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-2.5 border-t border-border/60 px-4 py-3.5 text-[12.5px] leading-relaxed text-muted-foreground sm:px-5">
        {children}
      </div>
    </details>
  );
}

function Facts({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border/60 pt-3">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words text-[13px] font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-8 text-center text-[13px] text-muted-foreground">{children}</p>;
}

function Chip({ children, className, title }: { children: React.ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cn('inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground', className)}
    >
      {children}
    </span>
  );
}

const PHONE = '(max-width: 767px)';

/* ── Capital-gain tabs (112A, 112, STCG, LTCG, Intraday) ─────────────── */

function GainsView({
  data,
  loading,
  kind,
  showRate,
  showIndexed,
  grandfatheringData,
  onEditFmv,
}: {
  data: TaxGainsReport | undefined;
  loading: boolean;
  kind: string;
  showRate?: boolean;
  showIndexed?: boolean;
  grandfatheringData?: GrandfatheringReport;
  onEditFmv?: () => void;
}) {
  const isPhone = useMediaQuery(PHONE);
  if (loading) return <Loading />;
  if (!data) return null;
  const fmvRowsWithData = grandfatheringData
    ? grandfatheringData.rows.filter((r) => !r.needsUserInput).length
    : undefined;
  const fmvRowsTotal = grandfatheringData?.rows.length;
  return (
    <div className="space-y-3">
      {grandfatheringData && fmvRowsTotal !== undefined && fmvRowsTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-muted/40 px-4 py-2.5 text-sm">
          <span
            className={cn(
              'text-[12.5px]',
              fmvRowsWithData === fmvRowsTotal ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400',
            )}
          >
            FMV data: {fmvRowsWithData} of {fmvRowsTotal} rows have FMV
          </span>
          {onEditFmv && (
            <button
              type="button"
              onClick={onEditFmv}
              className="text-[12.5px] font-medium text-accent hover:underline"
            >
              Edit FMV values →
            </button>
          )}
        </div>
      )}
      {data.rowsNeedingReview > 0 && (
        <Alert>
          {data.rowsNeedingReview} row(s) need a check before you rely on the figure — for
          example a sale with no recorded purchase (counted at nil cost), or an asset whose
          indexation or fund category could not be resolved.{' '}
          {isPhone ? 'Each flagged row shows its reason.' : 'Hover the Review tag on a row for the exact reason.'}
        </Alert>
      )}

      <Panel title={kind} subtitle={`${data.count} rows`} flush info={GAIN_INFO[kind]}>
        <div className="grid grid-cols-2 gap-2.5 px-4 pb-4 sm:px-5 lg:grid-cols-5">
          <Tile label="Total gain" value={`${inr(data.totalGain)}`} tone={signTone(data.totalGain)} />
          {data.exemptionLimit && <Tile label="Exemption" value={`${inr(data.exemptionLimit)}`} />}
          {data.taxable && <Tile label="Taxable" value={`${inr(data.taxable)}`} />}
          {showRate && data.ratePct !== undefined && <Tile label="Rate" value={`${data.ratePct}%`} />}
          {data.estimatedTax && <Tile label="Estimated tax" value={`${inr(data.estimatedTax)}`} />}
        </div>

        {isPhone ? (
          <ul className="space-y-2.5 border-t border-border/60 p-3.5">
            {data.rows.map((r, i) => (
              <li
                key={i}
                className={cn('rounded-xl border border-border/70 p-3.5', r.needsReview && 'border-amber-500/40 bg-amber-500/5')}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-[14px] font-semibold leading-snug">{r.assetName || r.isin || '—'}</p>
                    {r.isin && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{r.isin}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-[16px] font-semibold tabular-nums', signTone(r.gainLoss))}>{inr(r.gainLoss)}</p>
                    <p className="text-[11px] text-muted-foreground">gain / loss</p>
                  </div>
                </div>
                <Facts
                  items={[
                    ['Bought', formatDateOnly(r.buyDate)],
                    ['Sold', formatDateOnly(r.sellDate)],
                    ['Quantity', fmt(r.quantity, 4)],
                    ['Taxable gain', `${inr(r.taxableGain)}`],
                    ['Cost', `${inr(r.buyAmount)}`],
                    ['Proceeds', `${inr(r.sellAmount)}`],
                    ...(showIndexed
                      ? ([['Indexed cost', r.indexedCostOfAcquisition ? `${inr(r.indexedCostOfAcquisition)}` : '—']] as Array<[string, React.ReactNode]>)
                      : []),
                  ]}
                />
                {r.needsReview && (
                  <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-[12px] leading-snug text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      <span className="font-medium">Review: </span>
                      {r.reviewReason ?? 'Needs manual verification before filing.'}
                    </span>
                  </p>
                )}
              </li>
            ))}
            {data.rows.length === 0 && <Empty>No records for selected FY.</Empty>}
          </ul>
        ) : (
          <div className="overflow-auto border-t border-border/60 px-2">
            <table className="text-sm w-full rtable">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left p-2">Asset</th>
                  <th className="text-left p-2">ISIN</th>
                  <th className="text-left p-2">Buy</th>
                  <th className="text-left p-2">Sell</th>
                  <th className="text-right p-2">Qty</th>
                  <th className="text-right p-2">Cost</th>
                  <th className="text-right p-2">Proceeds</th>
                  {showIndexed && <th className="text-right p-2">Indexed Cost</th>}
                  <th className="text-right p-2">Gain/Loss</th>
                  <th className="text-right p-2">Taxable</th>
                  <th className="text-left p-2">Review</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className={cn('border-b', r.needsReview && 'bg-amber-50/30')}>
                    <td data-label="Asset" className="p-2">{r.assetName || r.isin || '—'}</td>
                    <td data-label="ISIN" className="p-2 text-xs text-muted-foreground">{r.isin ?? '—'}</td>
                    <td data-label="Buy" className="p-2">{formatDateOnly(r.buyDate)}</td>
                    <td data-label="Sell" className="p-2">{formatDateOnly(r.sellDate)}</td>
                    <td data-label="Qty" className="p-2 text-right">{fmt(r.quantity, 4)}</td>
                    <td data-label="Cost" className="p-2 text-right">{fmt(r.buyAmount)}</td>
                    <td data-label="Proceeds" className="p-2 text-right">{fmt(r.sellAmount)}</td>
                    {showIndexed && (
                      <td data-label="Indexed Cost" className="p-2 text-right">
                        {r.indexedCostOfAcquisition ? fmt(r.indexedCostOfAcquisition) : '—'}
                      </td>
                    )}
                    <td data-label="Gain/Loss" className={cn('p-2 text-right', signTone(r.gainLoss))}>
                      {fmt(r.gainLoss)}
                    </td>
                    <td data-label="Taxable" className="p-2 text-right">{fmt(r.taxableGain)}</td>
                    <td data-label="Review" className="p-2">
                      {r.needsReview && (
                        <span
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium bg-amber-500/10 text-amber-700"
                          title={r.reviewReason ?? 'Needs manual verification before filing.'}
                        >
                          <AlertTriangle className="h-3 w-3" /> Review
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={showIndexed ? 11 : 10} className="p-6 text-center text-muted-foreground">
                      No records for selected FY.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ── F&O (Schedule 43) ───────────────────────────────────────────────── */

function Schedule43View({ data, loading }: { data: Schedule43Report | undefined; loading: boolean }) {
  const isPhone = useMediaQuery(PHONE);
  if (loading) return <Loading />;
  if (!data) return null;
  const ns = data.nonSpeculative;
  return (
    <div className="space-y-4">
      <Panel title="F&O Schedule 43 / ITR-3 Schedule BP" subtitle={`FY ${data.financialYear}`} info="tax.fo">
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
          <Tile label="Gross profit" value={`${inr(ns.grossProfit)}`} tone="text-positive" />
          <Tile label="Gross loss" value={`${inr(ns.grossLoss)}`} tone="text-negative" />
          <Tile label="Net P&L" value={`${inr(ns.netPnl)}`} tone={signTone(ns.netPnl)} />
          <Tile label="Turnover (ICAI)" value={`${inr(ns.turnover)}`} />
          <Tile label="Trades" value={ns.tradeCount} />
        </div>
        <div
          className={cn(
            'mt-3 rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed',
            data.taxAuditApplicable
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
              : 'border-border bg-muted/30 text-muted-foreground',
          )}
        >
          {data.taxAuditNote}
        </div>
      </Panel>

      <Panel title="Per-instrument breakdown" flush info="tax.foinst">
        {isPhone ? (
          <ul className="space-y-2.5 border-t border-border/60 p-3.5">
            {data.perInstrumentRows.map((r, i) => (
              <li key={i} className="rounded-xl border border-border/70 p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-[14px] font-semibold leading-snug">{r.underlying}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Chip>{r.instrumentType}</Chip>
                      <Chip>{r.side}</Chip>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-[16px] font-semibold tabular-nums', signTone(r.realizedPnl))}>{inr(r.realizedPnl)}</p>
                    <p className="text-[11px] text-muted-foreground">P&L</p>
                  </div>
                </div>
                <Facts
                  items={[
                    ['Strike', r.strikePrice ?? '—'],
                    ['Expiry', formatDateOnly(r.expiryDate)],
                    ['Turnover', `${inr(r.turnover)}`],
                    ['Trades', r.closedTradeCount],
                  ]}
                />
              </li>
            ))}
            {data.perInstrumentRows.length === 0 && <Empty>No F&O trades closed in this FY.</Empty>}
          </ul>
        ) : (
          <div className="overflow-auto border-t border-border/60 px-2">
            <table className="text-sm w-full rtable">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left p-2">Underlying</th>
                  <th className="text-left p-2">Type</th>
                  <th className="text-left p-2">Strike</th>
                  <th className="text-left p-2">Expiry</th>
                  <th className="text-left p-2">Side</th>
                  <th className="text-right p-2">P&L</th>
                  <th className="text-right p-2">Turnover</th>
                  <th className="text-right p-2">Trades</th>
                </tr>
              </thead>
              <tbody>
                {data.perInstrumentRows.map((r, i) => (
                  <tr key={i} className="border-b">
                    <td data-label="Underlying" className="p-2">{r.underlying}</td>
                    <td data-label="Type" className="p-2 text-xs">{r.instrumentType}</td>
                    <td data-label="Strike" className="p-2">{r.strikePrice ?? '—'}</td>
                    <td data-label="Expiry" className="p-2">{formatDateOnly(r.expiryDate)}</td>
                    <td data-label="Side" className="p-2 text-xs">{r.side}</td>
                    <td data-label="P&L" className={cn('p-2 text-right', signTone(r.realizedPnl))}>
                      {fmt(r.realizedPnl)}
                    </td>
                    <td data-label="Turnover" className="p-2 text-right">{fmt(r.turnover)}</td>
                    <td data-label="Trades" className="p-2 text-right">{r.closedTradeCount}</td>
                  </tr>
                ))}
                {data.perInstrumentRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-muted-foreground">
                      No F&O trades closed in this FY.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ── Dividend & interest ─────────────────────────────────────────────── */

function IncomeView({ data, loading }: { data: TaxIncomeReport | undefined; loading: boolean }) {
  const isPhone = useMediaQuery(PHONE);
  if (loading) return <Loading />;
  if (!data) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile label="Dividends" value={`${inr(data.dividend)}`} />
        <Tile label="Interest" value={`${inr(data.interest)}`} />
        <Tile label="Maturity" value={`${inr(data.maturity)}`} />
        <Tile label="Total" value={`${inr(data.total)}`} />
      </div>

      <Panel title="Income this year" flush info="tax.income">
        {isPhone ? (
          <ul className="divide-y divide-border/60 border-t border-border/60">
            {data.rows.map((r) => (
              <li key={r.id} className="px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-[14px] font-semibold leading-snug">{r.assetName}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Chip>{r.type}</Chip>
                      <span className="text-[12px] text-muted-foreground">{formatDateOnly(r.date)}</span>
                    </div>
                  </div>
                  <p className="shrink-0 text-[16px] font-semibold tabular-nums">{inr(r.amount)}</p>
                </div>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {r.portfolioName}
                  {r.narration ? ` · ${r.narration}` : ''}
                </p>
              </li>
            ))}
            {data.rows.length === 0 && <li><Empty>No income in this FY.</Empty></li>}
          </ul>
        ) : (
          <div className="overflow-auto border-t border-border/60 px-2">
            <table className="text-sm w-full rtable">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left p-2">Date</th>
                  <th className="text-left p-2">Type</th>
                  <th className="text-left p-2">Portfolio</th>
                  <th className="text-left p-2">Asset</th>
                  <th className="text-right p-2">Amount</th>
                  <th className="text-left p-2">Narration</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-b">
                    <td data-label="Date" className="p-2">{formatDateOnly(r.date)}</td>
                    <td data-label="Type" className="p-2 text-xs">{r.type}</td>
                    <td data-label="Portfolio" className="p-2 text-xs">{r.portfolioName}</td>
                    <td data-label="Asset" className="p-2">{r.assetName}</td>
                    <td data-label="Amount" className="p-2 text-right">{fmt(r.amount)}</td>
                    <td data-label="Narration" className="p-2 text-xs text-muted-foreground">{r.narration ?? ''}</td>
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted-foreground">
                      No income in this FY.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ── Tax harvest ─────────────────────────────────────────────────────── */

/** Days until the lot turns long-term: a tick once it has, else a coloured countdown. */
function LtcgCountdown({ r }: { r: TaxHarvestReport['rows'][number] }) {
  // Already long-term — show a check, no countdown needed
  if (r.longTermEligible) return <span className="text-muted-foreground">LTCG ✓</span>;
  const days = daysToLtcg(r.oldestBuyDate, r.assetClass);
  if (days === null) return <span className="text-muted-foreground">LTCG ✓</span>;
  // Colour-code urgency: green if > 30 days, amber if ≤ 30, red if ≤ 7
  const urgency =
    days <= 7
      ? 'text-positive font-medium'
      : days <= 30
        ? 'text-amber-600 dark:text-amber-400 font-medium'
        : 'text-muted-foreground';
  return (
    <span className={urgency} title={`Oldest buy: ${formatDateOnly(r.oldestBuyDate)}`}>
      {days}d
    </span>
  );
}

function classificationTone(c: string): string {
  return cn(
    c === 'STCG_LOSS' && 'bg-negative/10 text-negative',
    c === 'LTCG_LOSS' && 'bg-amber-500/10 text-amber-700',
    c === 'STCG_GAIN' && 'bg-positive/10 text-positive',
    c === 'LTCG_GAIN' && 'bg-blue-500/10 text-blue-700',
  );
}

function HarvestView({ data, loading }: { data: TaxHarvestReport | undefined; loading: boolean }) {
  const isPhone = useMediaQuery(PHONE);
  if (loading) return <Loading />;
  if (!data) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        <Tile
          className="col-span-2 md:col-span-1"
          label="Total unrealised loss"
          value={`${inr(data.totals.unrealisedLoss)}`}
          tone="text-negative"
        />
        <Tile
          label="STCG loss available"
          value={`${inr(data.totals.stcgLossAvailable)}`}
          sub={`Realised STCG this FY: ${inr(data.totals.realisedStcgInFy)}`}
        />
        <Tile
          label="LTCG loss available"
          value={`${inr(data.totals.ltcgLossAvailable)}`}
          sub={`Realised LTCG this FY: ${inr(data.totals.realisedLtcgInFy)}`}
        />
      </div>

      <Panel title="Harvest candidates" subtitle="Holdings sorted by unrealised loss" flush info="tax.harvest">
        {isPhone ? (
          <ul className="space-y-2.5 border-t border-border/60 p-3.5">
            {data.rows.map((r, i) => (
              <li key={i} className="rounded-xl border border-border/70 p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-[14px] font-semibold leading-snug">{r.assetName || r.isin || '—'}</p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">{r.assetClass}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-[16px] font-semibold tabular-nums', signTone(r.unrealisedPnL))}>{inr(r.unrealisedPnL)}</p>
                    <p className="text-[11px] tabular-nums text-muted-foreground">{r.pctReturn}%</p>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Chip className={classificationTone(r.classification)}>{r.classification.replace('_', ' ')}</Chip>
                  <span className="text-[12px] tabular-nums">
                    <span className="text-muted-foreground">Days to LTCG </span>
                    <LtcgCountdown r={r} />
                  </span>
                </div>
                <Facts
                  items={[
                    ['Portfolio', r.portfolioName],
                    ['Quantity', fmt(r.quantity, 4)],
                    ['Avg price', `${inr(r.avgCostPrice)}`],
                    ['Current price', `${inr(r.currentPrice)}`],
                    ['Invested', `${inr(r.totalCost)}`],
                    ['Value', `${inr(r.currentValue)}`],
                  ]}
                />
              </li>
            ))}
            {data.rows.length === 0 && <Empty>No holdings to analyse.</Empty>}
          </ul>
        ) : (
          <div className="overflow-auto border-t border-border/60 px-2">
            <table className="text-sm w-full rtable">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left p-2">Asset</th>
                  <th className="text-left p-2">Class</th>
                  <th className="text-left p-2">Portfolio</th>
                  <th className="text-right p-2">Qty</th>
                  <th className="text-right p-2">Avg</th>
                  <th className="text-right p-2">CMP</th>
                  <th className="text-right p-2">Invested</th>
                  <th className="text-right p-2">Value</th>
                  <th className="text-right p-2">P&L</th>
                  <th className="text-right p-2">%</th>
                  <th className="text-left p-2">Classification</th>
                  <th className="text-right p-2">Days to LTCG</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className="border-b">
                    <td data-label="Asset" className="p-2">{r.assetName || r.isin || '—'}</td>
                    <td data-label="Class" className="p-2 text-xs text-muted-foreground">{r.assetClass}</td>
                    <td data-label="Portfolio" className="p-2 text-xs">{r.portfolioName}</td>
                    <td data-label="Qty" className="p-2 text-right">{fmt(r.quantity, 4)}</td>
                    <td data-label="Avg" className="p-2 text-right">{fmt(r.avgCostPrice)}</td>
                    <td data-label="CMP" className="p-2 text-right">{fmt(r.currentPrice)}</td>
                    <td data-label="Invested" className="p-2 text-right">{fmt(r.totalCost)}</td>
                    <td data-label="Value" className="p-2 text-right">{fmt(r.currentValue)}</td>
                    <td data-label="P&L" className={cn('p-2 text-right', signTone(r.unrealisedPnL))}>
                      {fmt(r.unrealisedPnL)}
                    </td>
                    <td data-label="%" className="p-2 text-right">{r.pctReturn}%</td>
                    <td data-label="Classification" className="p-2 text-xs">
                      <span className={cn('inline-flex items-center rounded px-1.5 py-0.5 font-medium', classificationTone(r.classification))}>
                        {r.classification.replace('_', ' ')}
                      </span>
                    </td>
                    <td data-label="Days to LTCG" className="p-2 text-right text-xs tabular-nums">
                      <LtcgCountdown r={r} />
                    </td>
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={12} className="p-6 text-center text-muted-foreground">
                      No holdings to analyse.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Notes>
        <p>
          STCG losses can offset both STCG and LTCG. LTCG losses can offset only LTCG.
          Unabsorbed losses can be carried forward for 8 AYs (Sec. 74). Holding-period
          classification uses the oldest BUY in the lot — actual FIFO matching at sell
          time may differ.
        </p>
      </Notes>
    </div>
  );
}

/* ── Grandfathering (Sec. 55(2)(ac) FMV) ─────────────────────────────── */

function GrandfatheringView({
  data,
  loading,
  fy,
}: {
  data: GrandfatheringReport | undefined;
  loading: boolean;
  fy: string;
}) {
  const isPhone = useMediaQuery(PHONE);
  // Local state for inline editing
  const [editingIsin, setEditingIsin] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();

  if (loading) return <Loading />;
  if (!data) return null;

  const handleSave = async (isin: string, scripName: string) => {
    if (!editValue) return;
    try {
      if (!toDecimal(editValue).isFinite()) return;
    } catch {
      return;
    }
    setSaving(true);
    try {
      await taxApi.putFmvOverride(isin, editValue, scripName);
      queryClient.invalidateQueries({ queryKey: ['tax-grandfathering'] });
      queryClient.invalidateQueries({ queryKey: ['tax-summary'] });
      queryClient.invalidateQueries({ queryKey: ['tax-112a'] });
      setEditingIsin(null);
    } catch (e) {
      // Keep the editor open with the typed value so it can be corrected.
      toast.error(apiErrorMessage(e, 'Could not save the FMV'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (isin: string) => {
    try {
      await taxApi.deleteFmvOverride(isin);
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not revert the FMV'));
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['tax-grandfathering'] });
    queryClient.invalidateQueries({ queryKey: ['tax-summary'] });
  };

  type Row = GrandfatheringReport['rows'][number];

  /** Tax saved by the FMV on this lot: the drop in gain times the LTCG rate that applied on the sale date. */
  const taxSaving = (r: Row): string => {
    if (!r.gainDifference) return '—';
    const diff = toDecimal(r.gainDifference);
    if (!diff.isNegative()) return '—'; // no FMV benefit for this row
    const isPostRateChange = new Date(r.sellDate) >= new Date('2024-07-23T00:00:00Z');
    const ltcgRatePct = isPostRateChange ? 12.5 : 10;
    const taxSaved = diff.abs().times(ltcgRatePct).dividedBy(100);
    return `${inr(taxSaved.toFixed(2))}`;
  };

  /** The FMV cell: edit inline, show with its source, or ask for it. Same in the table and the phone card. */
  const fmvCell = (r: Row) =>
    !r.isin ? (
      // No ISIN on this row — nothing to key the override on.
      <span className="text-muted-foreground text-xs">no ISIN</span>
    ) : editingIsin === r.isin ? (
      <div className="flex items-center gap-1 justify-end">
        <span className="text-muted-foreground text-xs">₹</span>
        <input
          type="number"
          step="0.01"
          min="0"
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          className="w-24 text-right border border-border rounded px-1 py-0.5 text-sm"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave(r.isin!, r.assetName);
            if (e.key === 'Escape') setEditingIsin(null);
          }}
        />
        <button
          className="text-positive text-xs font-medium"
          onClick={() => handleSave(r.isin!, r.assetName)}
          disabled={saving}
        >
          {saving ? '…' : '✓'}
        </button>
        <button className="text-muted-foreground text-xs" onClick={() => setEditingIsin(null)}>
          ✕
        </button>
      </div>
    ) : r.fmvPerUnit ? (
      <div className={cn('flex items-center gap-1.5 justify-end', !isPhone && 'group')}>
        <span>{inr(r.fmvPerUnit)}</span>
        <span
          className={cn(
            'text-[11px] px-1 rounded font-medium',
            r.fmvSource === 'USER' ? 'bg-accent/10 text-accent' : 'bg-muted text-muted-foreground',
          )}
        >
          {r.fmvSource === 'USER' ? 'edited' : 'seed'}
        </span>
        <button
          className={cn('text-muted-foreground hover:text-foreground', !isPhone && 'opacity-0 group-hover:opacity-100')}
          onClick={() => {
            setEditingIsin(r.isin!);
            setEditValue(r.fmvPerUnit!);
          }}
          title="Edit FMV"
          aria-label="Edit FMV"
        >
          <Pencil className="h-3 w-3" />
        </button>
        {r.fmvSource === 'USER' && (
          <button
            className={cn('text-muted-foreground hover:text-negative', !isPhone && 'opacity-0 group-hover:opacity-100')}
            onClick={() => r.isin && handleDelete(r.isin)}
            title="Revert to seed value"
            aria-label="Revert to seed value"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </div>
    ) : (
      <button
        className="text-amber-600 text-xs font-medium hover:underline flex items-center gap-1"
        onClick={() => {
          setEditingIsin(r.isin!);
          setEditValue('');
        }}
      >
        <AlertTriangle className="h-3 w-3" /> Enter FMV
      </button>
    );

  return (
    <div className="space-y-4">
      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile
          label="Rows requiring FMV"
          value={data.summary.rowsNeedingInput}
          tone={data.summary.rowsNeedingInput > 0 ? 'text-amber-600' : 'text-positive'}
          sub={data.summary.rowsNeedingInput > 0 ? 'Enter FMV to get accurate tax' : 'All FMVs are filled in'}
        />
        <Tile
          label="Gain without FMV"
          value={`${inr(data.summary.totalUncorrectedGain)}`}
          tone={signTone(data.summary.totalUncorrectedGain)}
          sub="Using actual purchase cost"
        />
        <Tile
          label="Gain with FMV"
          value={`${inr(data.summary.totalCorrectedGain)}`}
          tone={signTone(data.summary.totalCorrectedGain)}
          sub="Using Sec. 55(2)(ac) basis"
        />
        <Tile
          label="Tax benefit from FMV"
          value={`${inr(data.summary.totalTaxSaving)}`}
          tone="text-positive"
          sub="Est. at applicable LTCG rate"
        />
      </div>

      {/* Warning banner if rows need input */}
      {data.summary.rowsNeedingInput > 0 && (
        <Alert>
          {data.summary.rowsNeedingInput} holding(s) bought before 31-Jan-2018 need the BSE/NSE
          closing price on that date. Enter the FMV per unit inline below or check the NSE/BSE
          bhavcopy archive for that date.
        </Alert>
      )}

      {/* Main list */}
      <Panel title="Pre-31-Jan-2018 lots" subtitle={`${data.count} lots · FY ${fy} · Sec. 55(2)(ac) grandfathering`} flush info="tax.grandfather">
        {isPhone ? (
          <ul className="space-y-2.5 border-t border-border/60 p-3.5">
            {data.rows.map((r, i) => (
              <li
                key={i}
                className={cn('rounded-xl border border-border/70 p-3.5', r.needsUserInput && 'border-amber-500/40 bg-amber-500/5')}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-[14px] font-semibold leading-snug">{r.assetName || '—'}</p>
                    {r.isin && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{r.isin}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-[16px] font-semibold tabular-nums', r.correctedGain ? signTone(r.correctedGain) : '')}>
                      {r.correctedGain ? `${inr(r.correctedGain)}` : '—'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">corrected gain</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2">
                  <span className="text-[12px] text-muted-foreground">FMV / unit</span>
                  <div className="text-[13px] font-medium tabular-nums">{fmvCell(r)}</div>
                </div>
                <Facts
                  items={[
                    ['Bought', formatDateOnly(r.buyDate)],
                    ['Sold', formatDateOnly(r.sellDate)],
                    ['Quantity', fmt(r.quantity, 4)],
                    ['Adjusted basis', r.adjustedCostBasis ? `${inr(r.adjustedCostBasis)}` : '—'],
                    ['Cost', `${inr(r.buyAmount)}`],
                    ['Proceeds', `${inr(r.sellAmount)}`],
                    ['Tax saving', <span key="ts" className="text-positive">{taxSaving(r)}</span>],
                  ]}
                />
              </li>
            ))}
            {data.rows.length === 0 && <Empty>No pre-31-Jan-2018 equity/MF lots sold in this FY.</Empty>}
          </ul>
        ) : (
          <div className="overflow-auto border-t border-border/60 px-2">
            <table className="text-sm w-full rtable">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th className="text-left p-2">Asset</th>
                  <th className="text-left p-2">ISIN</th>
                  <th className="text-left p-2">Buy Date</th>
                  <th className="text-left p-2">Sell Date</th>
                  <th className="text-right p-2">Qty</th>
                  <th className="text-right p-2">Cost</th>
                  <th className="text-right p-2">Proceeds</th>
                  <th className="text-right p-2">FMV / unit</th>
                  <th className="text-right p-2">Adjusted basis</th>
                  <th className="text-right p-2">Corrected gain</th>
                  <th className="text-right p-2">Tax saving</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className={cn('border-b', r.needsUserInput && 'bg-amber-50/30')}>
                    <td data-label="Asset" className="p-2">{r.assetName || '—'}</td>
                    <td data-label="ISIN" className="p-2 text-xs text-muted-foreground">{r.isin ?? '—'}</td>
                    <td data-label="Buy Date" className="p-2">{formatDateOnly(r.buyDate)}</td>
                    <td data-label="Sell Date" className="p-2">{formatDateOnly(r.sellDate)}</td>
                    <td data-label="Qty" className="p-2 text-right">{fmt(r.quantity, 4)}</td>
                    <td data-label="Cost" className="p-2 text-right">{fmt(r.buyAmount)}</td>
                    <td data-label="Proceeds" className="p-2 text-right">{fmt(r.sellAmount)}</td>
                    <td data-label="FMV / unit" className="p-2 text-right">{fmvCell(r)}</td>
                    <td data-label="Adjusted basis" className="p-2 text-right">
                      {r.adjustedCostBasis ? `${inr(r.adjustedCostBasis)}` : '—'}
                    </td>
                    <td
                      data-label="Corrected gain"
                      className={cn('p-2 text-right', r.correctedGain ? signTone(r.correctedGain) : '')}
                    >
                      {r.correctedGain ? `${inr(r.correctedGain)}` : '—'}
                    </td>
                    <td data-label="Tax saving" className="p-2 text-right text-positive text-xs">
                      {taxSaving(r)}
                    </td>
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="p-6 text-center text-muted-foreground">
                      No pre-31-Jan-2018 equity/MF lots sold in this FY.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Notes>
        <p>
          FMV per Sec. 55(2)(ac) is the higher of actual purchase cost and the BSE/NSE closing price
          on 31-Jan-2018. Seed values are approximate — verify against the official BSE bhavcopy for
          EQ310118. The adjusted cost basis cannot exceed the actual sale proceeds (per the CBDT
          FAQ). Confirm with your CA before filing.
        </p>
      </Notes>
    </div>
  );
}
