import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowLeftRight } from 'lucide-react';
import { toDecimal } from '@everypaisa/shared';
import { forexApi } from '@/api/forex.api';
import { useScrollFade } from '@/hooks/useScrollFade';

// One-line rates strip for the main dashboard: the four most-referenced INR
// rates (USD, EUR, GBP, JPY) side by side. 30s auto-poll mirrors the /forex
// page. On a narrow screen the rates swipe sideways (with an edge fade);
// clicking the strip opens the full Forex section.
const DASHBOARD_PAIRS = ['USDINR', 'EURINR', 'GBPINR', 'JPYINR'];

const SOURCE_LABEL: Record<string, string> = { RBI: 'RBI', FRANKFURTER: 'Frankfurter' };

export function DashboardFxStrip() {
  const { data: rows } = useQuery({
    queryKey: ['forex', 'ticker', 'dashboard'],
    queryFn: () => forexApi.ticker(DASHBOARD_PAIRS),
    refetchInterval: 30_000,
    staleTime: 0,
  });

  const stripRef = useRef<HTMLDivElement>(null);
  useScrollFade(stripRef, rows?.length);

  if (!rows || rows.length === 0) return null;

  // One line says where the rates come from, instead of a badge on every rate.
  const sources = [...new Set(rows.map((r) => SOURCE_LABEL[r.source] ?? r.source))].join(', ');

  return (
    <Link
      to="/forex"
      aria-label="Exchange rates: open the Forex section"
      title={`Live rates in rupees · ${sources}`}
      className="group flex items-center gap-3 rounded-2xl border border-border bg-card/60 px-3 py-2.5 transition-colors hover:bg-card sm:px-4"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
        <ArrowLeftRight className="h-4 w-4" aria-hidden />
      </span>
      <div className="hidden shrink-0 sm:block">
        <p className="text-[13px] font-semibold leading-tight">Exchange rates</p>
        <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">Live · {sources}</p>
      </div>
      <span className="shrink-0 text-[11px] font-medium uppercase tracking-kerned text-muted-foreground sm:hidden">FX</span>

      <div
        ref={stripRef}
        className="flex min-w-0 flex-1 snap-x snap-proximity items-center gap-2 overflow-x-auto max-md:flex-wrap max-md:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:justify-center"
      >
        {rows.map((r) => (
          <span
            key={`${r.base}${r.quote}`}
            className="flex shrink-0 snap-start items-baseline gap-2 rounded-xl bg-muted/40 px-3 py-1.5"
          >
            <span className="text-[12px] text-muted-foreground">
              {r.base}/{r.quote}
            </span>
            <span className="text-[15px] font-semibold tabular-nums tracking-tight">{toDecimal(r.rate).toFixed(2)}</span>
          </span>
        ))}
      </div>

      <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors group-hover:text-foreground">
        <span className="hidden sm:inline">All rates</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </span>
    </Link>
  );
}
