/**
 * Reusable minimum-viable asset-class page (§10 Phase 5-E).
 *
 * Shows HoldingProjection rows (aggregate) + individual transaction history
 * with edit and delete actions per row.
 */
import { useState, useEffect, useRef } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@tanstack/react-query';
import { Plus, Pencil, Loader2, ImageIcon, ChevronDown, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatINR, Decimal, type HoldingRow, formatDateOnly } from '@everypaisa/shared';
import type { AssetClass, TransactionDTO } from '@everypaisa/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogClose } from '@/components/ui/dialog';
import { EmptyState } from '@/components/common/EmptyState';
import { portfoliosApi } from '@/api/portfolios.api';
import { transactionsApi } from '@/api/transactions.api';
import { listAllTransactions } from '@/api/listAllTransactions';
import { api, apiErrorMessage } from '@/api/client';
import { TransactionFormDialog } from '@/pages/transactions/TransactionFormDialog';
import type { FormDialogProps } from './FDFormDialog';
import { DownloadReportButton } from '@/components/reports/DownloadReportButton';

import { signTone } from '@/lib/signTone';
import { summariseHoldings, unpricedHint } from '@/lib/holdingsSummary';
interface FormOption {
  label: string;
  assetClass: AssetClass;
  FormComponent: React.ComponentType<FormDialogProps>;
}

interface Props {
  title: string;
  description: string;
  icon: LucideIcon;
  assetClasses: AssetClass[];
  defaultAssetClass: AssetClass;
  FormComponent?: React.ComponentType<FormDialogProps>;
  /** When provided, "Add" becomes a dropdown letting the user pick which form to open.
   *  Each option's FormComponent is also used when editing a transaction whose
   *  assetClass matches. Falls back to FormComponent (or TransactionFormDialog) if no match. */
  formOptions?: FormOption[];
  computeLiveValue?: (h: HoldingRow & { portfolioName: string }) => string | null;
  liveIndicator?: React.ReactNode;
  onHoldingClick?: (h: HoldingRow & { portfolioName: string }) => void;
  /** Render one holdings table per asset class (in `assetClasses` order)
   *  instead of a single combined table. Useful when a section bundles
   *  multiple distinct products (e.g. FD + RD) and the user wants them
   *  visually separated. Ignored when only one asset class is present. */
  groupHoldingsByClass?: boolean;
  /** Optional content rendered immediately after the PageHeader (i.e. below
   *  the title) and before the summary cards. Use for asset-class-specific
   *  banners like the live commodity rate bar on the Gold & Silver page. */
  topSlot?: React.ReactNode;
  /** Overrides the empty-state copy when "nothing yet" would mislead (e.g. an account is linked but unfetched). */
  emptyOverride?: { title: string; description: string };
}

const ASSET_CLASS_LABELS: Partial<Record<AssetClass, string>> = {
  EQUITY: 'Equity', MUTUAL_FUND: 'Mutual Fund', ETF: 'ETF',
  BOND: 'Bond', GOVT_BOND: 'Govt Bond', CORPORATE_BOND: 'Corp Bond',
  FIXED_DEPOSIT: 'Fixed Deposit', RECURRING_DEPOSIT: 'Recurring Deposit',
  NPS: 'NPS', PPF: 'PPF', EPF: 'EPF',
  PHYSICAL_GOLD: 'Physical Gold', GOLD_BOND: 'Gold Bond', GOLD_ETF: 'Gold ETF',
  PHYSICAL_SILVER: 'Physical Silver',
  CRYPTOCURRENCY: 'Cryptocurrency', REIT: 'REIT', INVIT: 'InvIT',
  PMS: 'PMS', AIF: 'AIF', ULIP: 'ULIP',
  REAL_ESTATE: 'Real Estate', ART_COLLECTIBLES: 'Art', CASH: 'Cash', OTHER: 'Other',
  NSC: 'NSC', KVP: 'KVP', SCSS: 'SCSS', SSY: 'SSY',
  POST_OFFICE_MIS: 'PO MIS', POST_OFFICE_RD: 'PO RD',
  POST_OFFICE_TD: 'PO TD', POST_OFFICE_SAVINGS: 'PO Savings',
  FOREIGN_EQUITY: 'Foreign Equity', FOREX_PAIR: 'FX Pair',
};

const TXN_TYPE_LABELS: Record<string, string> = {
  BUY: 'Buy', SELL: 'Sell',
  DEPOSIT: 'Deposit', WITHDRAWAL: 'Withdrawal',
  INTEREST_RECEIVED: 'Interest', MATURITY: 'Maturity',
  OPENING_BALANCE: 'Opening Bal', REDEMPTION: 'Redemption',
  DIVIDEND: 'Dividend',
};

export function SimpleAssetPage({
  title,
  description,
  icon: Icon,
  assetClasses,
  defaultAssetClass,
  FormComponent,
  formOptions,
  computeLiveValue,
  liveIndicator,
  onHoldingClick,
  groupHoldingsByClass,
  topSlot,
  emptyOverride,
}: Props) {
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editTxn, setEditTxn] = useState<TransactionDTO | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeFormAssetClass, setActiveFormAssetClass] = useState<AssetClass>(defaultAssetClass);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);

  // Close add-menu on outside click
  useEffect(() => {
    if (!addMenuOpen) return;
    function handler(e: MouseEvent) {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [addMenuOpen]);

  // Choose the form component: per-class match from formOptions, else FormComponent, else default.
  const ActiveForm =
    formOptions?.find((o) => o.assetClass === activeFormAssetClass)?.FormComponent
    ?? FormComponent
    ?? TransactionFormDialog;

  const { data: portfolios } = useQuery({
    queryKey: ['portfolios'],
    queryFn: () => portfoliosApi.list(),
  });

  // Holdings (aggregate projections)
  const holdingsQueries = useQueries({
    queries: (portfolios ?? []).map((p) => ({
      queryKey: ['portfolio-holdings', p.id],
      queryFn: () => portfoliosApi.holdings(p.id),
    })),
  });

  // Transactions — one query per asset class
  const txnQueries = useQueries({
    queries: assetClasses.map((ac) => ({
      queryKey: ['transactions', ac],
      queryFn: () => listAllTransactions({ assetClass: ac }),
    })),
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

  const isLoading =
    !portfolios ||
    holdingsQueries.some((q) => q.isLoading) ||
    txnQueries.some((q) => q.isLoading);

  // Flatten + filter holdings by asset class
  const classSet = new Set<string>(assetClasses);
  const rawHoldings: Array<HoldingRow & { portfolioName: string }> = [];
  (portfolios ?? []).forEach((p, i) => {
    const rows: HoldingRow[] = holdingsQueries[i]?.data ?? [];
    rows
      .filter((h) => classSet.has(h.assetClass))
      .forEach((h) => rawHoldings.push({ ...h, portfolioName: p.name }));
  });

  // Enrich with live prices when provided
  const allHoldings: Array<HoldingRow & { portfolioName: string }> = computeLiveValue
    ? rawHoldings.map((h) => {
        const liveVal = computeLiveValue(h);
        if (!liveVal) return h;
        const livePnL = new Decimal(liveVal).minus(new Decimal(h.totalCost)).toFixed(4);
        return { ...h, currentValue: liveVal, unrealisedPnL: livePnL } as HoldingRow & { portfolioName: string };
      })
    : rawHoldings;

  // Merge + sort transactions newest-first
  const allTransactions: TransactionDTO[] = txnQueries
    .flatMap((q) => q.data?.items ?? [])
    .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));

  const photosByHolding = new Map<string, PhotoRef[]>();
  for (const t of allTransactions) {
    if (!t.photos?.length) continue;
    const k = holdingPhotoKey(t);
    const list = photosByHolding.get(k) ?? [];
    for (const ph of t.photos) list.push({ txnId: t.id, id: ph.id });
    photosByHolding.set(k, list);
  }

  // Summary — unpriced holdings (Bonds, NPS, Other… have no price feed)
  // at cost, gain from priced ones only: the dashboard's rule.
  const {
    cost: totalInvested,
    value: totalValue,
    pnl: totalPnL,
    pnlPct,
    unpricedCount,
  } = summariseHoldings(allHoldings);
  const pnlText = totalPnL
    ? `${totalPnL.gte(0) ? '+' : ''}${formatINR(totalPnL.toString())}${pnlPct != null ? ` (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)` : ''}`
    : '—';

  function openAdd(assetClass?: AssetClass) {
    if (assetClass) setActiveFormAssetClass(assetClass);
    else setActiveFormAssetClass(defaultAssetClass);
    setEditTxn(null);
    setFormOpen(true);
    setAddMenuOpen(false);
  }

  function openEdit(txn: TransactionDTO) {
    setActiveFormAssetClass(txn.assetClass as AssetClass);
    setEditTxn(txn);
    setFormOpen(true);
  }

  function handleFormClose(open: boolean) {
    setFormOpen(open);
    if (!open) setEditTxn(null);
  }

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <DownloadReportButton type="holdings" assetClasses={assetClasses} />
            {formOptions && formOptions.length > 0 ? (
              <div className="relative" ref={addMenuRef}>
                <Button onClick={() => setAddMenuOpen((v) => !v)}>
                  <Plus className="h-4 w-4" /> Add <ChevronDown className="h-3.5 w-3.5 ml-1 opacity-70" />
                </Button>
                {addMenuOpen && (
                  <div className="absolute right-0 top-full mt-1 w-44 rounded-md border bg-popover text-popover-foreground shadow-md z-20 py-1">
                    {formOptions.map((opt) => (
                      <button
                        key={opt.assetClass}
                        type="button"
                        className="w-full text-left px-3 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                        onClick={() => openAdd(opt.assetClass)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <Button onClick={() => openAdd()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            )}
          </div>
        }
      />

      {topSlot}

      {/* Summary strip */}
      {!isLoading && allHoldings.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
          {[
            { label: 'Invested', value: formatINR(totalInvested.toString()), extra: null, note: null },
            {
              label: 'Current value',
              value: formatINR(totalValue.toString()),
              extra: liveIndicator ?? null,
              note: unpricedHint(unpricedCount) ?? null,
            },
            {
              label: 'Unrealised P&L',
              value: pnlText,
              className: totalPnL ? signTone(totalPnL.toString()) : 'text-muted-foreground',
              extra: null,
              note: totalPnL && unpricedCount > 0 ? 'Priced holdings only' : null,
            },
          ].map((m) => (
            <Card key={m.label}>
              <CardContent className="px-4 py-3">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
                    {m.label}
                  </p>
                  {m.extra}
                </div>
                <p className={`text-lg sm:text-xl font-semibold tabular-nums mt-1 break-words ${m.className ?? ''}`}>
                  {m.value}
                </p>
                {m.note && <p className="text-xs text-muted-foreground mt-0.5">{m.note}</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {isLoading && (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="h-14 animate-pulse bg-muted/60" />
          ))}
        </div>
      )}

      {!isLoading && allHoldings.length === 0 && allTransactions.length === 0 && (
        <EmptyState
          icon={Icon}
          // Acronym titles (NPS) stay as written; "No nps yet" read as a typo.
          title={emptyOverride?.title ?? `No ${title === title.toUpperCase() ? title : title.toLowerCase()} yet`}
          description={emptyOverride?.description ?? 'Add a transaction to start tracking this asset class.'}
          action={
            <Button onClick={() => openAdd()}>
              <Plus className="h-4 w-4" /> Add first entry
            </Button>
          }
        />
      )}

      {/* Holdings table — single combined OR one per asset class */}
      {!isLoading && allHoldings.length > 0 && (
        groupHoldingsByClass && assetClasses.length > 1 ? (
          <div className="space-y-6 mb-8">
            {assetClasses.map((ac) => {
              const rows = allHoldings.filter((h) => h.assetClass === ac);
              if (rows.length === 0) return null;
              return (
                <HoldingsSection
                  key={ac}
                  title={ASSET_CLASS_LABELS[ac] ?? ac}
                  count={rows.length}
                  holdings={rows}
                  photosByHolding={photosByHolding}
                  onHoldingClick={onHoldingClick}
                />
              );
            })}
          </div>
        ) : (
          <div className="mb-8">
            <HoldingsSection
              holdings={allHoldings}
              photosByHolding={photosByHolding}
              onHoldingClick={onHoldingClick}
              showTypeColumn
            />
          </div>
        )
      )}

      {/* Transactions section */}
      {!isLoading && allTransactions.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
            Transactions
          </h3>
          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-sm rtable rtable-cards">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Date</th>
                  <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Name</th>
                  <th className="text-left px-4 py-2.5 font-medium text-muted-foreground hidden sm:table-cell">Type</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground hidden sm:table-cell">Qty</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground hidden md:table-cell">Price</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Amount</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {allTransactions.map((txn) => {
                  const amount = new Decimal(txn.quantity).times(new Decimal(txn.price));
                  const isConfirmDelete = confirmDeleteId === txn.id;
                  const isDeleting = deleteMutation.isPending && confirmDeleteId === txn.id;
                  return (
                    <tr key={txn.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                      <td data-label="Date" className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                        {formatDateOnly(txn.tradeDate)}
                      </td>
                      <td data-label="Name" className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0">
                            <p className="font-medium truncate max-w-[200px]">
                              {txn.assetName ?? txn.symbol ?? '—'}
                            </p>
                            {txn.isin && (
                              <p className="text-xs text-muted-foreground">{txn.isin}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td data-label="Type" className="px-4 py-3 hidden sm:table-cell">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium
                          ${['BUY','DEPOSIT','INTEREST_RECEIVED','OPENING_BALANCE','MATURITY'].includes(txn.transactionType)
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                            : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'}`}>
                          {TXN_TYPE_LABELS[txn.transactionType] ?? txn.transactionType}
                        </span>
                      </td>
                      <td data-label="Qty" className="px-4 py-3 text-right tabular-nums hidden sm:table-cell text-muted-foreground">
                        {new Decimal(txn.quantity).toFixed(3)}
                      </td>
                      <td data-label="Price" className="px-4 py-3 text-right tabular-nums hidden md:table-cell text-muted-foreground">
                        {formatINR(txn.price)}
                      </td>
                      <td data-label="Amount" className="px-4 py-3 text-right tabular-nums font-medium">
                        {formatINR(amount.toString())}
                      </td>
                      <td data-fullrow className="px-4 py-3">
                        {isConfirmDelete ? (
                          <div className="flex items-center gap-1 justify-end w-full">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">Sure?</span>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={isDeleting}
                              onClick={() => deleteMutation.mutate(txn.id)}
                            >
                              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Yes'}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              No
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 justify-end w-full">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              onClick={() => openEdit(txn)}
                              title="Edit"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                              onClick={() => setConfirmDeleteId(txn.id)}
                              title="Delete"
                            >
                              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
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
      )}

      <ActiveForm
        open={formOpen}
        onOpenChange={handleFormClose}
        initial={editTxn}
        defaultPortfolioId={portfolios?.[0]?.id}
        defaultAssetClass={activeFormAssetClass}
      />
    </div>
  );
}

function HoldingsSection({
  title,
  count,
  holdings,
  photosByHolding,
  onHoldingClick,
  showTypeColumn,
}: {
  title?: string;
  count?: number;
  holdings: Array<HoldingRow & { portfolioName: string }>;
  photosByHolding?: Map<string, PhotoRef[]>;
  onHoldingClick?: (h: HoldingRow & { portfolioName: string }) => void;
  showTypeColumn?: boolean;
}) {
  return (
    <div>
      {title && (
        <div className="flex items-baseline gap-2 mb-2 px-1">
          <h3 className="text-sm font-semibold text-foreground/90 uppercase tracking-wider">
            {title}
          </h3>
          {count !== undefined && (
            <span className="text-xs text-muted-foreground">({count})</span>
          )}
        </div>
      )}
      <div className="rounded-md border overflow-x-auto">
        <table className="w-full text-sm rtable rtable-cards">
          <thead>
            <tr className="border-b bg-muted/40">
              <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Name</th>
              {showTypeColumn && (
                <th className="text-left px-4 py-2.5 font-medium text-muted-foreground hidden sm:table-cell">Type</th>
              )}
              <th className="text-left px-4 py-2.5 font-medium text-muted-foreground hidden md:table-cell">Portfolio</th>
              <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Qty / Units</th>
              <th className="text-right px-4 py-2.5 font-medium text-muted-foreground hidden sm:table-cell">Avg cost</th>
              <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Invested</th>
              <th className="text-right px-4 py-2.5 font-medium text-muted-foreground hidden lg:table-cell">Current</th>
              <th className="text-right px-4 py-2.5 font-medium text-muted-foreground hidden lg:table-cell">P&L</th>
            </tr>
          </thead>
          <tbody>
            {holdings.map((h) => {
              const pnl =
                h.currentValue && h.totalCost
                  ? new Decimal(h.currentValue).minus(new Decimal(h.totalCost))
                  : null;
              return (
                <tr
                  key={h.id}
                  className={`border-b last:border-0 hover:bg-muted/20 transition-colors ${onHoldingClick ? 'cursor-pointer' : ''}`}
                  onClick={() => onHoldingClick?.(h)}
                >
                  <td data-label="Name" className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <HoldingPhotos photos={photosByHolding?.get(holdingPhotoKey(h))} />
                      <div className="min-w-0">
                        <p className="font-medium truncate max-w-[180px]">{h.assetName}</p>
                        {h.isin && <p className="text-xs text-muted-foreground">{h.isin}</p>}
                      </div>
                    </div>
                  </td>
                  {showTypeColumn && (
                    <td data-label="Type" className="px-4 py-3 hidden sm:table-cell text-muted-foreground text-xs">
                      {ASSET_CLASS_LABELS[h.assetClass as AssetClass] ?? h.assetClass}
                    </td>
                  )}
                  <td data-label="Portfolio" className="px-4 py-3 hidden md:table-cell text-muted-foreground text-xs">
                    {h.portfolioName}
                  </td>
                  <td data-label="Qty / Units" className="px-4 py-3 text-right tabular-nums">
                    {new Decimal(h.quantity).toFixed(2)}
                  </td>
                  <td data-label="Avg cost" className="px-4 py-3 text-right tabular-nums hidden sm:table-cell">
                    {formatINR(h.avgCostPrice)}
                  </td>
                  <td data-label="Invested" className="px-4 py-3 text-right tabular-nums font-medium">
                    {formatINR(h.totalCost)}
                  </td>
                  <td data-label="Current" className="px-4 py-3 text-right tabular-nums hidden lg:table-cell">
                    {h.currentValue ? formatINR(h.currentValue) : (
                      // No price source: carried at cost, like the summary and the dashboard.
                      <span title="No market price — shown at cost">
                        {formatINR(h.totalCost)} <span className="text-xs text-muted-foreground">at cost</span>
                      </span>
                    )}
                  </td>
                  <td data-label="P&L" className="px-4 py-3 text-right tabular-nums hidden lg:table-cell">
                    {pnl ? (
                      <span className={signTone(pnl.toString())}>
                        {pnl.gte(0) ? '+' : ''}
                        {formatINR(pnl.toString())}
                      </span>
                    ) : '—'}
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

interface PhotoRef { txnId: string; id: string }

function holdingPhotoKey(h: { assetClass: string; assetKey?: string | null; assetName?: string | null }): string {
  return `${h.assetClass}|${h.assetKey ?? h.assetName ?? ''}`;
}

/** Photos for a holding live on its transactions; show them on the holding row. */
function HoldingPhotos({ photos }: { photos?: PhotoRef[] }) {
  if (!photos || photos.length === 0) return null;
  return (
    <div className="flex shrink-0 gap-1.5" onClick={(e) => e.stopPropagation()}>
      {photos.slice(0, 3).map((p) => (
        <PhotoThumb key={p.id} txnId={p.txnId} photoId={p.id} />
      ))}
      {photos.length > 3 && (
        <div className="flex h-14 w-14 items-center justify-center rounded-md border bg-muted/40 text-xs text-muted-foreground">
          +{photos.length - 3}
        </div>
      )}
    </div>
  );
}

function PhotoThumb({ txnId, photoId }: { txnId: string; photoId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    api.get(`/api/transactions/${txnId}/photos/${photoId}`, { responseType: 'blob' })
      .then(({ data }) => { objectUrl = URL.createObjectURL(data); setSrc(objectUrl); })
      .catch(() => {});
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [txnId, photoId]);

  if (!src) {
    return (
      <div className="h-14 w-14 rounded-md border bg-muted/40 flex items-center justify-center">
        <ImageIcon className="h-4 w-4 text-muted-foreground" />
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setZoomOpen(true)}
        className="h-14 w-14 rounded-md border bg-white dark:bg-muted overflow-hidden flex items-center justify-center hover:ring-2 hover:ring-primary/40 transition"
        title="View photo"
      >
        <img src={src} alt="" className="max-h-full max-w-full object-contain" />
      </button>
      <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
        <DialogContent className="max-w-3xl p-2 bg-background">
          <DialogClose className="absolute right-3 top-3 z-10 rounded-full bg-background/80 p-1.5 hover:bg-background border">
            <X className="h-4 w-4" />
          </DialogClose>
          <div className="flex items-center justify-center p-2">
            <img src={src} alt="" className="max-h-[80vh] max-w-full object-contain rounded" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
