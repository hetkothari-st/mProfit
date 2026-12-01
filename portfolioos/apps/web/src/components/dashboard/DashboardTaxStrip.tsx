import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, FileDown, Loader2, Receipt } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { toDecimal } from '@everypaisa/shared';
import { taxApi } from '@/api/tax.api';
import { apiErrorMessage } from '@/api/client';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/lib/cn';

import { signTone } from '@/lib/signTone';
// Derives the current Indian financial year as "YYYY-YY"
function currentFy(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

export function DashboardTaxStrip() {
  const fy = currentFy();
  const accessToken = useAuthStore((s) => s.accessToken);
  const [downloading, setDownloading] = useState(false);

  const { data: summary, isLoading } = useQuery({
    queryKey: ['tax-summary-strip', fy],
    queryFn: () => taxApi.summary(fy),
    // Stale after 10 minutes — tax summary doesn't change often during the day
    staleTime: 10 * 60 * 1000,
  });

  // Don't render while loading or if there are no realised gains this FY
  if (isLoading) return null;
  if (!summary) return null;

  const totalGain = toDecimal(summary.totalRealisedGain);
  const totalTax = toDecimal(summary.totalEstimatedTax);

  // Hide strip entirely when there are no realised gains — nothing useful to show
  if (totalGain.isZero() && totalTax.isZero()) return null;

  const isTaxPositive = totalTax.greaterThan(0);

  // Format as Indian lakhs/crores
  function fmtINR(d: ReturnType<typeof toDecimal>): string {
    const abs = d.abs();
    const neg = d.isNegative();
    let formatted: string;
    if (abs.gte(10_000_000)) {
      formatted = `₹${abs.dividedBy(10_000_000).toDecimalPlaces(2)}Cr`;
    } else if (abs.gte(100_000)) {
      formatted = `₹${abs.dividedBy(100_000).toDecimalPlaces(2)}L`;
    } else {
      formatted = `₹${abs.toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}`;
    }
    return neg ? `-${formatted}` : formatted;
  }

  async function downloadReport() {
    if (!accessToken || downloading) return;
    const url = taxApi.capitalGainsTaxReportUrl(fy);
    setDownloading(true);
    try {
      const r = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!r.ok) throw new Error(await r.text());
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `capital-gains-tax-${fy}.pdf`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      // It used to fail silently here, so the button simply did nothing and
      // the user had no way to know the download had been attempted at all.
      toast.error(apiErrorMessage(err, 'Could not download the tax report'));
    } finally {
      setDownloading(false);
    }
  }

  const stcgGain = toDecimal(summary.capitalGains.section111A_stcgEquity.gain);
  const ltcgGain = toDecimal(summary.capitalGains.section112A_ltcgEquity.gain);
  const ltcgExemption = toDecimal(summary.rates.ltcgEquityExemption);
  const ltcgExemptUsed = ltcgGain.gt(0)
    ? ltcgGain.gte(ltcgExemption) ? ltcgExemption : ltcgGain
    : toDecimal(0);
  const ltcgExemptPct = ltcgExemption.gt(0)
    ? ltcgExemptUsed.dividedBy(ltcgExemption).times(100).toDecimalPlaces(0).toNumber()
    : 0;

  return (
    <section aria-label={`Tax summary for FY ${fy}`} className="rounded-2xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
            <Receipt className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold leading-tight">Tax this year <FeatureInfo id="dash.tax" className="ml-1 -my-1" /></p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Financial year {fy}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={downloadReport}
            disabled={downloading}
            title="Download CA-ready tax report (PDF)"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-[12.5px] font-medium transition-colors hover:bg-muted/60 disabled:opacity-50"
          >
            {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            Report
          </button>
          <Link
            to="/tax"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-[12.5px] font-medium transition-colors hover:bg-muted/60"
          >
            Details <span className="text-muted-foreground" aria-hidden>→</span>
          </Link>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <TaxStat label="Realised gain">
          <span className={cn('text-[18px] font-semibold tabular-nums tracking-tight', signTone(totalGain.toString()))}>{fmtINR(totalGain)}</span>
        </TaxStat>
        <TaxStat label="Estimated tax">
          <span className={cn('text-[18px] font-semibold tabular-nums tracking-tight', isTaxPositive ? 'text-foreground' : 'text-muted-foreground')}>
            {fmtINR(totalTax)}
          </span>
        </TaxStat>
        {stcgGain.gt(0) && (
          <TaxStat label="Short-term gain">
            <span className="text-[18px] font-semibold tabular-nums tracking-tight">{fmtINR(stcgGain)}</span>
          </TaxStat>
        )}
        {ltcgGain.gt(0) && (
          <TaxStat label="Long-term exemption used">
            <span
              className={cn(
                'text-[18px] font-semibold tabular-nums tracking-tight',
                ltcgExemptPct >= 100 ? 'text-negative' : ltcgExemptPct >= 90 ? 'text-amber-600 dark:text-amber-400' : '',
              )}
            >
              {fmtINR(ltcgExemptUsed)}
            </span>
            <span className="text-[12px] text-muted-foreground"> of {fmtINR(ltcgExemption)}</span>
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className={cn('block h-full rounded-full', ltcgExemptPct >= 100 ? 'bg-negative' : ltcgExemptPct >= 90 ? 'bg-amber-500' : 'bg-primary')}
                style={{ width: `${Math.min(100, ltcgExemptPct)}%` }}
              />
            </span>
          </TaxStat>
        )}
      </dl>

      {/* Sales with no recorded purchase are counted as 100% profit — say so
          here too, not only on the Tax page, or this card overstates tax. */}
      {summary.unmatchedSales.count > 0 && (
        <Link
          to="/tax"
          title={`${summary.unmatchedSales.count} sale(s) have no purchase recorded, so their full value is counted as profit. Add the purchase to correct the figure.`}
          className="mt-3 flex items-start gap-2.5 rounded-xl bg-amber-500/10 px-3.5 py-3 text-[13px] leading-snug text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {summary.unmatchedSales.count} sale{summary.unmatchedSales.count === 1 ? ' has' : 's have'} no purchase recorded, so the full value counts as profit. Add the purchase to correct the figure.
          </span>
        </Link>
      )}
    </section>
  );
}

function TaxStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-muted/40 px-3.5 py-3">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}
