import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowLeftRight } from 'lucide-react';
import { toDecimal } from '@everypaisa/shared';
import { forexApi } from '@/api/forex.api';

// Compact rates card for the main dashboard. Shows the four most-referenced
// INR rates (USD, EUR, GBP, JPY). 30s auto-poll mirrors the /forex page.
// Clicking the card routes to the full Forex section.
const DASHBOARD_PAIRS = ['USDINR', 'EURINR', 'GBPINR', 'JPYINR'];

const SOURCE_LABEL: Record<string, string> = { RBI: 'RBI', FRANKFURTER: 'Frankfurter' };

export function DashboardFxStrip() {
  const { data: rows } = useQuery({
    queryKey: ['forex', 'ticker', 'dashboard'],
    queryFn: () => forexApi.ticker(DASHBOARD_PAIRS),
    refetchInterval: 30_000,
    staleTime: 0,
  });

  if (!rows || rows.length === 0) return null;

  // One line says where the rates come from, instead of a badge on every rate.
  const sources = [...new Set(rows.map((r) => SOURCE_LABEL[r.source] ?? r.source))];

  return (
    <Link
      to="/forex"
      aria-label="Exchange rates: open the Forex section"
      className="group block rounded-2xl border border-border bg-card/60 p-4 transition-colors hover:bg-card sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <ArrowLeftRight className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold leading-tight">Exchange rates</p>
            <p className="mt-0.5 truncate text-[12px] text-muted-foreground">Live in rupees · {sources.join(', ')}</p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors group-hover:text-foreground">
          All rates <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {rows.map((r) => (
          <div key={`${r.base}${r.quote}`} className="rounded-xl bg-muted/40 px-3.5 py-3">
            <dt className="text-[12px] text-muted-foreground">
              {r.base} <span aria-hidden>→</span> {r.quote}
            </dt>
            <dd className="mt-1 text-[18px] font-semibold tabular-nums tracking-tight">{toDecimal(r.rate).toFixed(2)}</dd>
          </div>
        ))}
      </dl>
    </Link>
  );
}
