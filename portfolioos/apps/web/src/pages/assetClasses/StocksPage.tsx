import { useMemo, useState } from 'react';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TrendingUp,
  RefreshCw,
  Plus,
  Loader2,
  Pencil,
  ChevronRight,
  ChevronDown,
  ArrowUpRight,
  ArrowDownRight,
  Trash2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { DownloadReportButton } from '@/components/reports/DownloadReportButton';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/EmptyState';
import { PriceAsOf } from '@/components/common/PriceAsOf';
import { portfoliosApi } from '@/api/portfolios.api';
import { assetsApi } from '@/api/assets.api';
import { transactionsApi } from '@/api/transactions.api';
import { listAllTransactions } from '@/api/listAllTransactions';
import { apiErrorMessage } from '@/api/client';
import { TransactionFormDialog } from '@/pages/transactions/TransactionFormDialog';
import { formatINR, formatPercent, Decimal, toDecimal, serializeMoney, serializeQuantity, formatDateOnly } from '@everypaisa/shared';
import type { HoldingRow, Money, Quantity, TransactionDTO } from '@everypaisa/shared';
import { summariseHoldings, unpricedHint } from '@/lib/holdingsSummary';

import { signOf } from '@/lib/signTone';
import { invalidatePriceViews } from '@/lib/priceQueries';
const TXN_TYPE_LABELS: Record<string, string> = {
  BUY: 'Buy',
  SELL: 'Sell',
  DIVIDEND: 'Dividend',
  BONUS: 'Bonus',
  SPLIT: 'Split',
  MERGER: 'Merger',
};

interface AggregatedHolding extends HoldingRow {
  portfolioIds: string[];
  portfolioNames: string[];
}

/* ─────────────────────────── Visual glyph ───────────────────────────────
   Tiny candlestick triplet — telegraphs "this is equity / market data"
   without leaning on a generic line-chart cliche. */

function StocksGlyph({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 26 18" fill="none" aria-hidden>
      <line x1="5" y1="2" x2="5" y2="16" className="stroke-emerald-600/70 dark:stroke-emerald-400/70" strokeWidth="0.7" />
      <rect x="3" y="6" width="4" height="6" rx="0.4" className="fill-emerald-600/80 dark:fill-emerald-400/80" />
      <line x1="13" y1="3" x2="13" y2="15" className="stroke-rose-600/70 dark:stroke-rose-400/70" strokeWidth="0.7" />
      <rect x="11" y="5" width="4" height="8" rx="0.4" className="fill-rose-600/80 dark:fill-rose-400/80" />
      <line x1="21" y1="4" x2="21" y2="16" className="stroke-emerald-600/70 dark:stroke-emerald-400/70" strokeWidth="0.7" />
      <rect x="19" y="7" width="4" height="7" rx="0.4" className="fill-emerald-600/85 dark:fill-emerald-400/85" />
    </svg>
  );
}

export function StocksPage() {
  const [formOpen, setFormOpen] = useState(false);
  const [editTxn, setEditTxn] = useState<TransactionDTO | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const queryClient = useQueryClient();

  const { data: portfolios } = useQuery({
    queryKey: ['portfolios'],
    queryFn: () => portfoliosApi.list(),
  });

  const holdingsQueries = useQueries({
    queries:
      portfolios?.map((p) => ({
        queryKey: ['portfolio-holdings', p.id],
        queryFn: () => portfoliosApi.holdings(p.id),
      })) ?? [],
  });

  const txnQueries = useQueries({
    queries: ['EQUITY', 'ETF'].map((ac) => ({
      queryKey: ['transactions', ac],
      queryFn: () => listAllTransactions({ assetClass: ac }),
    })),
  });

  const refreshMutation = useMutation({
    mutationFn: () => assetsApi.refreshAll(),
    onSuccess: (r) => {
      toast.success(`Re-priced ${r.holdings.updated} holding${r.holdings.updated !== 1 ? 's' : ''} at the latest prices`);
      void invalidatePriceViews(queryClient);
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Refresh failed')),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => transactionsApi.remove(id),
    onSuccess: () => {
      toast.success('Transaction deleted');
      setConfirmDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['portfolio-holdings'] });
      queryClient.invalidateQueries({ queryKey: ['portfolios'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to delete')),
  });

  const allHoldings: Array<HoldingRow & { portfolioId: string; portfolioName: string }> =
    holdingsQueries.flatMap((q, idx) =>
      (q.data ?? []).map((h) => ({
        ...h,
        portfolioId: portfolios?.[idx]?.id ?? '',
        portfolioName: portfolios?.[idx]?.name ?? '',
      })),
    );
  const stocks = allHoldings.filter((h) => h.assetClass === 'EQUITY' || h.assetClass === 'ETF');

  const aggregated = Object.values(
    stocks.reduce<Record<string, AggregatedHolding>>((acc, h) => {
      const key = `${h.symbol ?? h.assetName}`;
      if (!acc[key]) {
        acc[key] = { ...h, portfolioIds: [h.portfolioId], portfolioNames: [h.portfolioName] };
      } else {
        const existing = acc[key];
        const newQtyD = toDecimal(existing.quantity).plus(toDecimal(h.quantity));
        const newCostD = toDecimal(existing.totalCost).plus(toDecimal(h.totalCost));
        existing.quantity = serializeQuantity(newQtyD) as Quantity;
        existing.totalCost = serializeMoney(newCostD) as Money;
        existing.avgCostPrice = serializeMoney(
          newQtyD.greaterThan(0) ? newCostD.dividedBy(newQtyD) : new Decimal(0),
        ) as Money;
        existing.currentValue =
          existing.currentValue != null && h.currentValue != null
            ? (serializeMoney(toDecimal(existing.currentValue).plus(toDecimal(h.currentValue))) as Money)
            : existing.currentValue ?? h.currentValue;
        existing.unrealisedPnL =
          existing.unrealisedPnL != null && h.unrealisedPnL != null
            ? (serializeMoney(toDecimal(existing.unrealisedPnL).plus(toDecimal(h.unrealisedPnL))) as Money)
            : existing.unrealisedPnL ?? h.unrealisedPnL;
        if (!existing.portfolioIds.includes(h.portfolioId)) {
          existing.portfolioIds.push(h.portfolioId);
          existing.portfolioNames.push(h.portfolioName);
        }
      }
      return acc;
    }, {}),
  );

  const allTransactions: TransactionDTO[] = txnQueries
    .flatMap((q) => q.data?.items ?? [])
    .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));

  const txnsByKey = useMemo(() => {
    const m = new Map<string, TransactionDTO[]>();
    for (const t of allTransactions) {
      const key = `${t.symbol ?? t.assetName ?? ''}`;
      const arr = m.get(key);
      if (arr) arr.push(t);
      else m.set(key, [t]);
    }
    return m;
  }, [allTransactions]);

  // Per-stock per-portfolio holding breakdown so the expanded row can show
  // "RELIANCE — 30 in Long-term, 20 in Trading" without the aggregator
  // collapsing them.
  const perPortfolioByKey = useMemo(() => {
    const m = new Map<string, Array<HoldingRow & { portfolioId: string; portfolioName: string }>>();
    for (const h of stocks) {
      const key = `${h.symbol ?? h.assetName}`;
      const arr = m.get(key);
      if (arr) arr.push(h);
      else m.set(key, [h]);
    }
    return m;
  }, [stocks]);

  function toggleExpand(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const summary = summariseHoldings(aggregated);
  const pnlCls = summary.pnl?.greaterThan(0)
    ? 'text-emerald-700 dark:text-emerald-400'
    : summary.pnl?.isNegative()
      ? 'text-rose-700 dark:text-rose-400'
      : '';

  function openEdit(txn: TransactionDTO) {
    setEditTxn(txn);
    setFormOpen(true);
  }

  function openAdd() {
    setEditTxn(null);
    setFormOpen(true);
  }

  return (
    <div>
      <PageHeader
        title="Stocks"
        description="Equity holdings aggregated across all portfolios"
        actions={
          <div className="flex flex-wrap gap-2">
            <DownloadReportButton type="holdings" assetClasses={['EQUITY']} />
            <Button variant="outline" onClick={() => refreshMutation.mutate()} disabled={refreshMutation.isPending}>
              {refreshMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh prices
            </Button>
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4" /> Add transaction
            </Button>
          </div>
        }
      />

      {aggregated.length === 0 ? (
        <EmptyState
          icon={TrendingUp}
          title="No equity holdings"
          description="Add a BUY transaction on a stock to get started."
          action={<Button onClick={openAdd}><Plus className="h-4 w-4" /> Add transaction</Button>}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            {[
              {
                label: 'Current value',
                value: formatINR(summary.value.toFixed(4)),
                hint: unpricedHint(summary.unpricedCount),
              },
              { label: 'Invested', value: formatINR(summary.cost.toFixed(4)) },
              {
                label: 'Unrealised P&L',
                value: summary.pnl ? formatINR(summary.pnl.toFixed(4)) : '—',
                cls: pnlCls,
              },
              {
                label: 'Return',
                value: summary.pnlPct != null ? formatPercent(summary.pnlPct) : '—',
                cls: pnlCls,
              },
            ].map((m) => (
              <Card key={m.label} className="overflow-hidden">
                <CardContent className="p-4 sm:p-5">
                  <div className="text-xs text-muted-foreground">{m.label}</div>
                  <div className={`mt-1.5 text-xl sm:text-2xl font-semibold tabular-nums tracking-tight break-words ${m.cls ?? ''}`}>
                    {m.value}
                  </div>
                  {m.hint && <div className="text-xs text-muted-foreground mt-1">{m.hint}</div>}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Holdings — themed equity ledger with expandable rows */}
          <Card className="mb-8 overflow-hidden border-border">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 ring-1 ring-accent/25">
                  <StocksGlyph className="h-5 w-7" />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold leading-tight text-foreground">Equity holdings</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {aggregated.length} {aggregated.length === 1 ? 'instrument' : 'instruments'} · select a row to see its transactions
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <Stat label="Invested" value={formatINR(summary.cost.toFixed(4))} />
                <Stat label="Value" value={formatINR(summary.value.toFixed(4))} bold />
                <Stat label="P&L" value={summary.pnl ? formatINR(summary.pnl.toFixed(4)) : '—'} accent={pnlCls} bold />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm rtable">
                <thead className="border-b border-border">
                  <tr className="text-xs text-muted-foreground">
                    <th className="w-9 py-3 pl-4 pr-1 font-medium"></th>
                    <th className="py-3 pr-4 text-left font-medium">Stock</th>
                    <th className="py-3 pr-4 text-right font-medium">Qty</th>
                    <th className="py-3 pr-4 text-right font-medium">Avg cost</th>
                    <th className="py-3 pr-4 text-right font-medium">LTP</th>
                    <th className="py-3 pr-4 text-right font-medium">Value</th>
                    <th className="py-3 pr-4 text-right font-medium">P&L</th>
                    <th className="py-3 pr-5 text-left font-medium">Portfolios</th>
                  </tr>
                </thead>
                <tbody>
                  {aggregated.map((h) => {
                    const key = `${h.symbol ?? h.assetName}`;
                    const isOpen = expanded.has(key);
                    const stockTxns = txnsByKey.get(key) ?? [];
                    const breakdown = perPortfolioByKey.get(key) ?? [];
                    return (
                      <StockRow
                        key={key}
                        h={h}
                        stockKey={key}
                        isOpen={isOpen}
                        onToggle={() => toggleExpand(key)}
                        txns={stockTxns}
                        portfolioBreakdown={breakdown}
                        confirmDeleteId={confirmDeleteId}
                        setConfirmDeleteId={setConfirmDeleteId}
                        deleteMutation={deleteMutation}
                        openEdit={openEdit}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <TransactionFormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setEditTxn(null); }}
        initial={editTxn}
      />
    </div>
  );
}

function Stat({
  label,
  value,
  accent,
  bold,
}: {
  label: string;
  value: string;
  accent?: string;
  bold?: boolean;
}) {
  return (
    <div className="flex flex-col items-end leading-tight">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={`mt-0.5 tabular-nums ${bold ? 'font-semibold text-[15px]' : 'font-medium text-sm'} ${accent ?? ''}`}
      >
        {value}
      </span>
    </div>
  );
}

function pnlClassFor(v: string | null | undefined): string {
  // signOf, not isPositive(): decimal.js counts zero as positive.
  const s = signOf(v);
  return s > 0 ? 'text-emerald-700 dark:text-emerald-400' : s < 0 ? 'text-rose-700 dark:text-rose-400' : '';
}

interface StockRowProps {
  h: AggregatedHolding;
  stockKey: string;
  isOpen: boolean;
  onToggle: () => void;
  txns: TransactionDTO[];
  portfolioBreakdown: Array<HoldingRow & { portfolioId: string; portfolioName: string }>;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  deleteMutation: { isPending: boolean; mutate: (id: string) => void };
  openEdit: (txn: TransactionDTO) => void;
}

function StockRow({
  h,
  isOpen,
  onToggle,
  txns,
  portfolioBreakdown,
  confirmDeleteId,
  setConfirmDeleteId,
  deleteMutation,
  openEdit,
}: StockRowProps) {
  const pnlVal = h.unrealisedPnL ?? '';
  const pnlD = pnlVal ? toDecimal(pnlVal) : null;
  const pnlCls = pnlClassFor(pnlVal);
  const pnlPct = h.unrealisedPnLPct ?? null;
  const pnlPctCls =
    pnlPct == null
      ? ''
      : pnlPct > 0
        ? 'text-emerald-700 dark:text-emerald-400'
        : pnlPct < 0
          ? 'text-rose-700 dark:text-rose-400'
          : '';
  return (
    <>
      <tr
        className={`border-t border-border/60 cursor-pointer transition-colors hover:bg-muted/40 dark:hover:bg-muted/20 ${
          isOpen ? 'bg-muted/30 dark:bg-muted/15' : ''
        }`}
        onClick={onToggle}
      >
        <td data-label="" className="py-3.5 pl-4 pr-1 text-muted-foreground">
          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </td>
        <td data-label="Stock" className="py-3.5 pr-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-[11px] font-semibold tracking-wide text-foreground/80 ring-1 ring-border"
            >
              {(h.symbol ?? h.assetName).slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold tracking-wide text-foreground">{h.symbol ?? '—'}</span>
                {h.assetClass === 'ETF' && (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border">
                    ETF
                  </span>
                )}
              </div>
              <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={h.assetName}>
                {h.assetName}
              </div>
            </div>
          </div>
        </td>
        <td data-label="Qty" className="py-3.5 pr-4 text-right tabular-nums">{toDecimal(h.quantity).toString()}</td>
        <td data-label="Avg cost" className="py-3.5 pr-4 text-right tabular-nums text-muted-foreground">{formatINR(h.avgCostPrice)}</td>
        <td data-label="LTP" className="py-3.5 pr-4 text-right tabular-nums font-medium">
          {h.currentPrice != null ? (
            <div className="flex flex-col items-end leading-tight">
              <span>{formatINR(h.currentPrice)}</span>
              <PriceAsOf asOf={h.priceAsOf} stale={h.stale} />
            </div>
          ) : (
            <span className="text-muted-foreground italic text-xs">—</span>
          )}
        </td>
        <td data-label="Value" className="py-3.5 pr-4 text-right tabular-nums font-medium">
          {h.currentValue != null ? formatINR(h.currentValue) : '—'}
        </td>
        <td data-label="P&L" className="py-3.5 pr-4 text-right tabular-nums">
          <div className={`font-medium ${pnlCls}`}>{h.unrealisedPnL != null ? formatINR(h.unrealisedPnL) : '—'}</div>
          {pnlPct != null && (
            <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-xs font-medium ${pnlPctCls} ${pnlPct > 0 ? 'bg-emerald-500/10' : pnlPct < 0 ? 'bg-rose-500/10' : 'bg-muted'}`}>
              {formatPercent(pnlPct)}
            </span>
          )}
        </td>
        <td data-label="Portfolios" className="py-3.5 pr-5 text-xs text-muted-foreground">
          <div className="flex max-w-[11rem] flex-wrap gap-1">
            {h.portfolioNames.map((n) => (
              <span key={n} className="truncate rounded-full bg-muted px-2 py-0.5 ring-1 ring-border/70">{n}</span>
            ))}
          </div>
        </td>
      </tr>
      {isOpen && (
        <tr>
          <td data-fullrow colSpan={8} className="bg-muted/20 dark:bg-muted/10 p-0 border-t border-border">
            <div className="px-4 py-4 space-y-4">
              {portfolioBreakdown.length > 1 && (
                <PortfolioBreakdown rows={portfolioBreakdown} />
              )}
              <StockTransactions
                txns={txns}
                confirmDeleteId={confirmDeleteId}
                setConfirmDeleteId={setConfirmDeleteId}
                deleteMutation={deleteMutation}
                openEdit={openEdit}
              />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function PortfolioBreakdown({
  rows,
}: {
  rows: Array<HoldingRow & { portfolioId: string; portfolioName: string }>;
}) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-[0.16em] font-semibold text-muted-foreground mb-2">
        Per-portfolio breakdown
      </div>
      <div className="overflow-x-auto rounded border border-border bg-card">
        <table className="w-full text-xs rtable">
          <thead className="bg-muted/40 dark:bg-muted/20">
            <tr className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="text-left pl-3 pr-2 py-1.5 font-semibold">Portfolio</th>
              <th className="text-right px-2 py-1.5 font-semibold">Qty</th>
              <th className="text-right px-2 py-1.5 font-semibold">Avg cost</th>
              <th className="text-right px-2 py-1.5 font-semibold">Total cost</th>
              <th className="text-right px-2 py-1.5 font-semibold">Current value</th>
              <th className="text-right px-2 py-1.5 font-semibold">P&L</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={`${r.portfolioId}:${r.id}`}
                className="border-t border-border/70 hover:bg-muted/40 dark:hover:bg-muted/20 transition-colors"
              >
                <td data-label="Portfolio" className="pl-3 pr-2 py-1.5 font-medium">{r.portfolioName}</td>
                <td data-label="Qty" className="px-2 py-1.5 text-right tabular-nums">{r.quantity}</td>
                <td data-label="Avg cost" className="px-2 py-1.5 text-right tabular-nums">{formatINR(r.avgCostPrice)}</td>
                <td data-label="Total cost" className="px-2 py-1.5 text-right tabular-nums">{formatINR(r.totalCost)}</td>
                <td data-label="Current value" className="px-2 py-1.5 text-right tabular-nums">
                  {r.currentValue != null ? formatINR(r.currentValue) : '—'}
                </td>
                <td data-label="P&L" className={`px-2 py-1.5 text-right tabular-nums ${pnlClassFor(r.unrealisedPnL)}`}>
                  {r.unrealisedPnL != null ? formatINR(r.unrealisedPnL) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TxnTypePill({ type }: { type: string }) {
  const isBuy = type === 'BUY';
  const isSell = type === 'SELL';
  if (isBuy) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ring-1 bg-emerald-100 text-emerald-700 ring-emerald-200/60 dark:bg-emerald-900/40 dark:text-emerald-300 dark:ring-emerald-700/40">
        <ArrowUpRight className="h-2.5 w-2.5" /> {TXN_TYPE_LABELS[type] ?? type}
      </span>
    );
  }
  if (isSell) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ring-1 bg-rose-100 text-rose-700 ring-rose-200/60 dark:bg-rose-900/40 dark:text-rose-300 dark:ring-rose-700/40">
        <ArrowDownRight className="h-2.5 w-2.5" /> {TXN_TYPE_LABELS[type] ?? type}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded ring-1 bg-muted text-foreground/80 ring-border">
      {TXN_TYPE_LABELS[type] ?? type}
    </span>
  );
}

function StockTransactions({
  txns,
  confirmDeleteId,
  setConfirmDeleteId,
  deleteMutation,
  openEdit,
}: {
  txns: TransactionDTO[];
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  deleteMutation: { isPending: boolean; mutate: (id: string) => void };
  openEdit: (txn: TransactionDTO) => void;
}) {
  if (txns.length === 0) {
    return (
      <div>
        <div className="text-[10px] uppercase tracking-[0.16em] font-semibold text-muted-foreground mb-2">
          Transactions
        </div>
        <div className="text-xs text-muted-foreground italic">
          No transactions on file for this stock.
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="text-[10px] uppercase tracking-[0.16em] font-semibold text-muted-foreground mb-2">
        Transactions ({txns.length})
      </div>
      <div className="overflow-x-auto rounded border border-border bg-card">
        <table className="w-full text-xs rtable">
          <thead className="bg-muted/40 dark:bg-muted/20">
            <tr className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="text-left pl-3 pr-2 py-1.5 font-semibold">Date</th>
              <th className="text-left px-2 py-1.5 font-semibold">Type</th>
              <th className="text-right px-2 py-1.5 font-semibold">Qty</th>
              <th className="text-right px-2 py-1.5 font-semibold">Price</th>
              <th className="text-right px-2 py-1.5 font-semibold">Amount</th>
              <th className="px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {txns.map((txn) => {
              const amount = new Decimal(txn.quantity).times(new Decimal(txn.price));
              const isConfirmDelete = confirmDeleteId === txn.id;
              const isDeleting = deleteMutation.isPending && confirmDeleteId === txn.id;
              return (
                <tr
                  key={txn.id}
                  className="border-t border-border/70 hover:bg-muted/40 dark:hover:bg-muted/20 transition-colors"
                >
                  <td data-label="Date" className="pl-3 pr-2 py-1.5 whitespace-nowrap tabular-nums text-muted-foreground">
                    <span className="text-accent/60 mr-1.5">▸</span>
                    {formatDateOnly(txn.tradeDate)}
                  </td>
                  <td data-label="Type" className="px-2 py-1.5">
                    <TxnTypePill type={txn.transactionType} />
                  </td>
                  <td data-label="Qty" className="px-2 py-1.5 text-right tabular-nums">
                    {new Decimal(txn.quantity).toFixed(3)}
                  </td>
                  <td data-label="Price" className="px-2 py-1.5 text-right tabular-nums">{formatINR(txn.price)}</td>
                  <td data-label="Amount" className="px-2 py-1.5 text-right tabular-nums font-semibold">
                    {formatINR(amount.toString())}
                  </td>
                  <td data-fullrow className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
                    {isConfirmDelete ? (
                      <div className="flex items-center gap-1 justify-end">
                        <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                          Sure?
                        </span>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-6 px-2 text-[10px]"
                          disabled={isDeleting}
                          onClick={() => deleteMutation.mutate(txn.id)}
                        >
                          {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Yes'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          No
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="tap-expand h-6 w-6 p-0"
                          onClick={() => openEdit(txn)}
                          title="Edit"
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="tap-expand h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() => setConfirmDeleteId(txn.id)}
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
