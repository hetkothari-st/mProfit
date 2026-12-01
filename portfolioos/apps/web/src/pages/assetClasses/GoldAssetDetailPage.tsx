import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Pencil,
  ImageIcon,
  Hash,
  Coins,
  Scale,
  Activity,
  Upload,
  Trash2,
  Loader2,
} from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { Decimal, formatINR, type HoldingRow, type AssetClass, formatDateOnly } from '@everypaisa/shared';
import type { TransactionDTO } from '@everypaisa/shared';
import { Button } from '@/components/ui/button';
import { transactionsApi } from '@/api/transactions.api';
import { listAllTransactions } from '@/api/listAllTransactions';
import { assetsApi } from '@/api/assets.api';
import { api, apiErrorMessage } from '@/api/client';
import { NEUTRAL_COLOR, POS_COLOR, NEG_COLOR } from '../analytics/chartColors';
import { INR_COMPACT, TOOLTIP_STYLE, TOOLTIP_LABEL_STYLE, formatDate } from '@/lib/depositMath';
import { GoldFormDialog } from './GoldFormDialog';
import { MetalIngot } from './GoldSilverTopBar';

const ASSET_CLASS_LABELS: Partial<Record<AssetClass, string>> = {
  PHYSICAL_GOLD: 'Physical Gold',
  GOLD_BOND: 'Sovereign Gold Bond',
  GOLD_ETF: 'Gold ETF',
  PHYSICAL_SILVER: 'Physical Silver',
};

const TXN_LABELS: Record<string, string> = {
  BUY: 'Acquired',
  SELL: 'Sold',
  INTEREST_RECEIVED: 'Interest',
  MATURITY: 'Maturity',
  OPENING_BALANCE: 'Opening',
};

function detectCarat(name: string): number {
  const m = name.match(/\b(\d+)\s*[kK]\b/);
  if (m) {
    const k = parseInt(m[1]!);
    if (k >= 6 && k <= 24) return k;
  }
  return 24;
}
function detectSilverPurityMultiplier(name: string): string {
  const m = name.match(/^(999|925|800)\b/);
  if (m) return ({ '999': '1', '925': '0.925', '800': '0.8' } as Record<string, string>)[m[1]!] ?? '1';
  return '1';
}

// ── Photo carousel (refined) ─────────────────────────────────────
interface PhotoEntry { id: string; txnId: string; fileName: string }

function PhotoCarousel({
  photos,
  accent,
  onDelete,
  deletingId,
}: {
  photos: PhotoEntry[];
  accent: 'gold' | 'silver';
  onDelete: (photo: PhotoEntry) => void;
  deletingId: string | null;
}) {
  const [idx, setIdx] = useState(0);
  const [srcs, setSrcs] = useState<Record<string, string>>({});
  /**
   * Photos whose blob fetch failed.
   *
   * Swallowing that error left the frame showing "Loading" for as long as the
   * page stayed open, which reads as a slow network rather than a photo that
   * is never going to arrive.
   */
  const [failed, setFailed] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (idx >= photos.length) setIdx(0);
  }, [photos.length, idx]);

  useEffect(() => {
    const loaded: Record<string, string> = {};
    const missing = new Set<string>();
    Promise.all(
      photos.map(async (p) => {
        try {
          const { data } = await api.get(`/api/transactions/${p.txnId}/photos/${p.id}`, { responseType: 'blob' });
          loaded[p.id] = URL.createObjectURL(data);
        } catch {
          missing.add(p.id);
        }
      }),
    ).then(() => {
      setSrcs({ ...loaded });
      setFailed(missing);
    });
    return () => Object.values(loaded).forEach(URL.revokeObjectURL);
  }, [photos]);

  const current = photos[idx];
  const src = current ? srcs[current.id] : null;

  const frameTone = accent === 'gold'
    ? 'from-amber-100/80 via-amber-50/40 to-yellow-50/30 dark:from-amber-900/30 dark:via-amber-950/20 dark:to-yellow-950/10'
    : 'from-slate-100/80 via-slate-50/40 to-zinc-50/30 dark:from-slate-800/40 dark:via-slate-900/20 dark:to-zinc-950/10';

  return (
    <div className="relative">
      {/* decorative outer frame */}
      <div className={`relative rounded-[28px] p-3 bg-gradient-to-br ${frameTone} shadow-[0_30px_60px_-25px_rgba(0,0,0,0.25)] ring-1 ring-black/5 dark:ring-white/5`}>
        <div className="relative aspect-square rounded-[20px] overflow-hidden bg-[hsl(var(--card))] select-none">
          {src ? (
            <img src={src} alt={current?.fileName} className="w-full h-full object-contain p-2 transition-transform duration-700 hover:scale-[1.03]" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <ImageIcon className="h-10 w-10 opacity-30" />
              <span className="text-xs tracking-widest uppercase">
                {current && failed.has(current.id) ? 'Unavailable' : 'Loading'}
              </span>
            </div>
          )}

          {current && (
            <button
              onClick={() => onDelete(current)}
              disabled={deletingId === current.id}
              className="absolute top-3 left-3 h-8 w-8 rounded-full bg-black/45 hover:bg-red-600/80 backdrop-blur flex items-center justify-center text-white transition disabled:opacity-60"
              aria-label="Delete photo"
            >
              {deletingId === current.id
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <Trash2 className="h-4 w-4" />}
            </button>
          )}

          {photos.length > 1 && (
            <>
              <button
                onClick={() => setIdx((i) => (i - 1 + photos.length) % photos.length)}
                className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur flex items-center justify-center text-white transition"
                aria-label="Previous photo"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                onClick={() => setIdx((i) => (i + 1) % photos.length)}
                className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur flex items-center justify-center text-white transition"
                aria-label="Next photo"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
                {photos.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => setIdx(i)}
                    className={`h-1.5 rounded-full transition-all ${i === idx ? 'w-5 bg-white' : 'w-1.5 bg-white/50'}`}
                  />
                ))}
              </div>
              <div className="absolute top-3 right-3 bg-black/50 backdrop-blur text-white text-[11px] tracking-[0.18em] uppercase px-2.5 py-1 rounded-full font-medium">
                {idx + 1} / {photos.length}
              </div>
            </>
          )}
        </div>
      </div>

      {/* serial caption */}
      <div className="mt-4 flex items-center justify-between text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80 px-1">
        <span>Folio · {current?.fileName?.slice(0, 18) ?? 'Inventory'}</span>
        <span>{photos.length || 0} {photos.length === 1 ? 'image' : 'images'}</span>
      </div>
    </div>
  );
}

function AddPhotoButton({ onUpload, uploading }: { onUpload: (file: File) => void; uploading: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="shrink-0">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUpload(file);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="group inline-flex items-center gap-2 rounded-full border border-dashed border-border hover:border-[hsl(var(--accent))] bg-[hsl(var(--card))]/60 hover:bg-[hsl(var(--card))] pl-2 pr-3.5 py-1.5 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
      >
        <span className="h-6 w-6 rounded-full bg-background flex items-center justify-center ring-1 ring-black/5 dark:ring-white/10">
          {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        </span>
        <span className="text-[11px] tracking-[0.18em] uppercase font-medium">
          {uploading ? 'Uploading…' : 'Add Photo'}
        </span>
      </button>
    </div>
  );
}

// ── Editorial stat (no card chrome — just typography) ───────────
function Ledger({
  label,
  value,
  hint,
  highlight,
}: {
  label: string;
  value: string;
  hint?: string;
  highlight?: 'positive' | 'negative' | 'accent';
}) {
  const colour =
    highlight === 'positive' ? 'text-[hsl(var(--positive))]' :
    highlight === 'negative' ? 'text-[hsl(var(--negative))]' :
    highlight === 'accent'   ? 'text-[hsl(var(--accent))]' :
    'text-foreground';
  return (
    <div className="px-4 py-4 min-w-0">
      <p className="text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80 font-medium truncate">{label}</p>
      <p className={`mt-2 text-base sm:text-lg lg:text-xl font-semibold leading-tight tabular-nums whitespace-nowrap ${colour}`}>{value}</p>
      {hint && <p className="mt-1.5 text-[11px] text-muted-foreground/70 truncate">{hint}</p>}
    </div>
  );
}

// ── Cost vs Live comparison chart ─────────────────────────────────
// Only two real data points exist (cost at acquisition, live value today —
// there's no tracked daily gold-price history to interpolate through), so
// the "trend" is an honest two-point line: flat "Invested" reference line
// vs a "Current value" line sloping from cost to today's live value.
function CostBar({ invested, current, sinceDate }: { invested: Decimal; current: Decimal | null; sinceDate: string | null }) {
  if (!current || invested.isZero()) return null;
  const gain = current.gte(invested);
  const investedNum = invested.toNumber();
  const currentNum = current.toNumber();
  const valueColor = gain ? POS_COLOR : NEG_COLOR;
  const data = [
    { label: sinceDate ? formatDate(sinceDate) : 'Purchase', invested: investedNum, value: investedNum },
    { label: 'Today', invested: investedNum, value: currentNum },
  ];
  // Gold/silver often moves a fraction of a percent day to day — a 0-based
  // axis would render both lines as one indistinguishable stroke. Zoom the
  // domain to the pair's actual spread (standard practice for trend/price
  // lines, unlike bar length which must stay 0-based) so the gap is always
  // legible, with a floor so a ~0 spread still gets visible padding.
  const lo = Math.min(investedNum, currentNum);
  const hi = Math.max(investedNum, currentNum);
  const pad = Math.max((hi - lo) * 0.8, hi * 0.015, 1);
  const yDomain: [number, number] = [Math.max(0, lo - pad), hi + pad];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80">Cost · Value</span>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: valueColor }} /> Current value
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3" style={{ background: NEUTRAL_COLOR }} /> Invested
          </span>
        </div>
      </div>
      <div className="h-[150px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="label" fontSize={10} tickLine={false} axisLine={false} stroke="hsl(var(--muted-foreground))" />
            <YAxis domain={yDomain} fontSize={10} tickLine={false} axisLine={false} width={52} stroke="hsl(var(--muted-foreground))" tickFormatter={INR_COMPACT} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={TOOLTIP_LABEL_STYLE}
              formatter={(v: number, name: string) => [formatINR(String(v)), name === 'value' ? 'Current value' : 'Invested']}
            />
            <Line
              type="monotone" dataKey="value" stroke={valueColor} strokeWidth={2.5}
              dot={{ r: 3, fill: valueColor, strokeWidth: 0 }}
              activeDot={{ r: 5, fill: 'hsl(var(--foreground))', stroke: 'hsl(var(--card))', strokeWidth: 2 }}
            />
            {/* Drawn last so the dash pattern stays visible where the two
                lines nearly coincide (e.g. a fresh purchase near cost). */}
            <Line type="monotone" dataKey="invested" stroke={NEUTRAL_COLOR} strokeWidth={1.5} strokeDasharray="4 4" dot={{ r: 3 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ── Main page ────────────────────────────────────────────────────
export function GoldAssetDetailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  useParams<{ holdingId: string }>();
  const [editTxn, setEditTxn] = useState<TransactionDTO | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const holding = location.state?.holding as (HoldingRow & { portfolioName: string; currentValue?: string | null }) | undefined;

  useEffect(() => {
    if (!holding) navigate('/gold', { replace: true });
  }, [holding, navigate]);

  const { data: live } = useQuery({
    queryKey: ['commodities-live'],
    queryFn: () => assetsApi.commoditiesLive(),
    refetchInterval: 60_000,
    staleTime: 60_000,
  });

  // Single source of truth for the txnData query key — every invalidation
  // below must reuse this exact array, or the refetch silently no-ops.
  const txnQueryKey = ['transactions', holding?.assetClass, holding?.assetKey ?? holding?.assetName];

  const { data: txnData, isLoading: txnLoading } = useQuery({
    queryKey: txnQueryKey,
    queryFn: () => listAllTransactions({ assetClass: holding!.assetClass }),
    enabled: !!holding,
  });

  const assetName = holding?.assetName ?? '';
  const holdingKey = holding?.assetKey ?? null;
  const transactions = useMemo(
    () => (txnData?.items ?? [])
      // Group by the stable assetKey (case/whitespace-insensitive), not the
      // raw assetName — multiple transactions can carry differently-cased
      // assetName strings while belonging to the same holding.
      .filter((t) => (holdingKey ? t.assetKey === holdingKey : (t.assetName ?? '') === assetName))
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate)),
    [txnData, holdingKey, assetName],
  );

  const queryClient = useQueryClient();
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);

  const uploadPhotoMutation = useMutation({
    mutationFn: (file: File) => {
      const target = transactions[0];
      if (!target) throw new Error('Add a transaction before uploading a photo');
      return transactionsApi.uploadPhoto(target.id, file);
    },
    onSuccess: () => {
      toast.success('Photo uploaded');
      queryClient.invalidateQueries({ queryKey: txnQueryKey });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to upload photo')),
  });

  const deletePhotoMutation = useMutation({
    mutationFn: (photo: PhotoEntry) => transactionsApi.deletePhoto(photo.txnId, photo.id),
    onMutate: (photo) => setDeletingPhotoId(photo.id),
    onSuccess: () => {
      toast.success('Photo deleted');
      queryClient.invalidateQueries({ queryKey: txnQueryKey });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to delete photo')),
    onSettled: () => setDeletingPhotoId(null),
  });

  const deleteTxnMutation = useMutation({
    mutationFn: (id: string) => transactionsApi.remove(id),
    onSuccess: () => {
      toast.success('Transaction deleted');
      setConfirmDeleteId(null);
      queryClient.invalidateQueries({ queryKey: txnQueryKey });
      queryClient.invalidateQueries({ queryKey: ['portfolio-holdings'] });
      // Deleting the only remaining transaction means this holding no
      // longer exists — the page's stats are a static snapshot from
      // navigation state, so bounce back rather than show a zombie page.
      if (transactions.length <= 1) navigate('/gold', { replace: true });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to delete transaction')),
  });

  if (!holding) return null;

  const allPhotos: PhotoEntry[] = transactions.flatMap((t) =>
    (t.photos ?? []).map((p) => ({ id: p.id, txnId: t.id, fileName: p.fileName })),
  );

  // Live per-unit rate per asset class (market information; the value is the stored price)
  const GOLD_ETF_PATTERN = /\b(GOLDBEES|GOLDIETF|AXISGOLD|HDFCGOLD|KOTAKGOLD|SETFGOLD|LICMFGOLD|QGOLDHALF)\b/;
  let livePricePerUnit: Decimal | null = null;
  if (holding.assetClass === 'PHYSICAL_GOLD' && live?.GOLD) {
    const carat = detectCarat(assetName);
    livePricePerUnit = new Decimal(live.GOLD).times(carat).div(24);
  } else if (holding.assetClass === 'GOLD_BOND' && live?.GOLD) {
    livePricePerUnit = new Decimal(live.GOLD);
  } else if (holding.assetClass === 'GOLD_ETF') {
    const ticker = (assetName.toUpperCase().match(GOLD_ETF_PATTERN) ?? [])[1]
      ?? (holding.symbol?.toUpperCase().match(GOLD_ETF_PATTERN) ?? [])[1];
    const nav = ticker ? live?.etfNavs?.[ticker] : null;
    if (nav) {
      livePricePerUnit = new Decimal(nav);
    }
  } else if (holding.assetClass === 'PHYSICAL_SILVER' && live?.SILVER) {
    const mult = detectSilverPurityMultiplier(assetName);
    livePricePerUnit = new Decimal(live.SILVER).times(mult);
  }

  const invested = new Decimal(holding.totalCost);
  // Valued like every other page: the stored price. The live rate above is
  // market information (and drives the premium figure), not the value.
  const currentVal = holding.currentValue ? new Decimal(holding.currentValue) : null;
  const pnl = currentVal ? currentVal.minus(invested) : null;
  const pnlPct = pnl && !invested.isZero() ? pnl.div(invested).times(100).toNumber() : null;
  const isGain = pnl ? pnl.gte(0) : null;
  const avgCost = new Decimal(holding.avgCostPrice);
  const premiumPct = livePricePerUnit && !avgCost.isZero()
    ? livePricePerUnit.minus(avgCost).div(avgCost).times(100).toNumber()
    : null;

  // Transaction-derived stats
  const buyTxns  = transactions.filter((t) => ['BUY', 'OPENING_BALANCE'].includes(t.transactionType));
  const sellTxns = transactions.filter((t) => t.transactionType === 'SELL');
  const totalBought = buyTxns.reduce((acc, t) => acc.plus(new Decimal(t.quantity).times(new Decimal(t.price))), new Decimal(0));
  const totalSold   = sellTxns.reduce((acc, t) => acc.plus(new Decimal(t.quantity).times(new Decimal(t.price))), new Decimal(0));
  const firstTxnDate = transactions.length ? transactions[transactions.length - 1]!.tradeDate : null;
  const lastTxnDate  = transactions.length ? transactions[0]!.tradeDate : null;

  const isPhysical = ['PHYSICAL_GOLD', 'PHYSICAL_SILVER'].includes(holding.assetClass);
  const unitLabel = isPhysical ? 'g' : 'unit';
  const accent: 'gold' | 'silver' = holding.assetClass === 'PHYSICAL_SILVER' ? 'silver' : 'gold';

  // Display name + purity
  const goldCaratMatch = assetName.match(/^(\d{2}[kK])\s*/);
  const silverPurityMatch = assetName.match(/^(999|925|800)\s*/);
  const purityTag = goldCaratMatch?.[1]?.toUpperCase() ?? silverPurityMatch?.[1] ?? null;
  const displayName = purityTag ? assetName.replace(/^[\d]+[kK]?\s*/, '').trim() || assetName : assetName;

  // Holding period — fall back to (today - firstTxnDate) if backend hasn't populated it
  const holdDays = (() => {
    if (holding.holdingPeriodDays != null) return holding.holdingPeriodDays;
    if (!firstTxnDate) return null;
    const ms = Date.now() - new Date(firstTxnDate).getTime();
    return Math.max(0, Math.floor(ms / 86_400_000));
  })();
  const holdHuman = (() => {
    if (holdDays == null) return null;
    const y = Math.floor(holdDays / 365);
    const m = Math.floor((holdDays % 365) / 30);
    if (y === 0 && m === 0) return `${holdDays} ${holdDays === 1 ? 'day' : 'days'}`;
    if (y === 0) return `${m}mo`;
    return `${y}y ${m}mo`;
  })();

  return (
    <div className="min-h-screen bg-background relative">
      {/* subtle paper-grain backdrop */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.035] dark:opacity-[0.06] mix-blend-multiply dark:mix-blend-screen"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%25' height='100%25' filter='url(%23n)' opacity='0.5'/></svg>\")",
        }}
      />

      {/* Top crumb */}
      <div className="sticky top-0 z-20 bg-background/85 backdrop-blur border-b border-border/70 px-4 sm:px-8 py-3 flex items-center gap-3">
        <Button variant="ghost" size="sm" className="gap-1.5 -ml-2 hover:bg-muted/40" onClick={() => navigate('/gold')}>
          <ArrowLeft className="h-4 w-4" />
          Gold &amp; Silver
        </Button>
        <span className="h-4 w-px bg-border" />
        <p className="font-medium text-sm truncate">{displayName || assetName}</p>
      </div>

      <div className="relative max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-10 sm:py-14">

        {/* ────────────── HERO ────────────── */}
        <div className={`grid gap-8 sm:gap-10 lg:gap-16 mb-8 sm:mb-12 sm:mb-16 ${allPhotos.length > 0 ? 'lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]' : 'lg:grid-cols-1'}`}>

          {/* Left — imagery (only once a photo exists) */}
          {allPhotos.length > 0 && (
            <div className="w-full max-w-md mx-auto lg:mx-0">
              <PhotoCarousel
                photos={allPhotos}
                accent={accent}
                onDelete={(photo) => deletePhotoMutation.mutate(photo)}
                deletingId={deletingPhotoId}
              />
            </div>
          )}

          {/* Right — editorial info column */}
          <div className="flex flex-col">

            {/* Eyebrow line + add-photo button */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 text-[11px] tracking-[0.28em] uppercase text-muted-foreground/80">
                <span>{ASSET_CLASS_LABELS[holding.assetClass as AssetClass] ?? holding.assetClass}</span>
                <span className="h-px w-8 bg-border" />
                <span className="text-[hsl(var(--accent))] font-medium">{holding.portfolioName}</span>
              </div>
              {allPhotos.length === 0 && (
                <AddPhotoButton
                  onUpload={(file) => uploadPhotoMutation.mutate(file)}
                  uploading={uploadPhotoMutation.isPending}
                />
              )}
            </div>

            {/* Purity badge + name */}
            <div className="mt-4 flex items-start gap-4 sm:gap-5">
              {purityTag && (
                <div className={`shrink-0 mt-2 h-14 w-14 rounded-full flex items-center justify-center text-[11px] font-bold tracking-wider ring-1 shadow-inner
                  ${accent === 'gold'
                    ? 'bg-gradient-to-br from-amber-100 to-amber-50 text-amber-800 ring-amber-300 dark:from-amber-900/40 dark:to-amber-950/30 dark:text-amber-200 dark:ring-amber-700/60'
                    : 'bg-gradient-to-br from-slate-100 to-slate-50 text-slate-700 ring-slate-300 dark:from-slate-800/60 dark:to-slate-900/40 dark:text-slate-200 dark:ring-slate-600'}
                `}>
                  {purityTag}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-start gap-2">
                  <h1 className="min-w-0 text-[1.8rem] sm:text-[2.4rem] sm:text-[3.2rem] font-bold leading-[1.05] tracking-tight break-words">
                    {displayName || assetName}
                  </h1>
                  <FeatureInfo id="detail.gold" className="mt-2 sm:mt-3" />
                </div>
                {holding.isin && (
                  <p className="mt-2 text-[11px] tracking-[0.22em] uppercase text-muted-foreground/70 font-mono flex items-center gap-1.5">
                    <Hash className="h-3 w-3" />{holding.isin}
                  </p>
                )}
              </div>
            </div>

            {/* Hairline */}
            <div className="my-7 flex items-center gap-3">
              <span className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
              <span className={`h-1.5 w-1.5 rounded-full ${accent === 'gold' ? 'bg-amber-400 dark:bg-amber-500' : 'bg-slate-400 dark:bg-slate-500'}`} />
              <span className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
            </div>

            {/* Valuation band — one horizontal row: price, per-unit rate, P&L */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <p className="text-[11px] tracking-[0.28em] uppercase text-muted-foreground/80 font-medium">Current Valuation</p>
                {(live?.GOLD || live?.SILVER) && (
                  <span className="flex items-center gap-1 text-[11px] tracking-widest uppercase text-emerald-600 dark:text-emerald-400 font-semibold">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
                    Live
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-stretch gap-x-6 gap-y-4">
                <p className={`font-display text-[2.2rem] sm:text-[3rem] sm:text-[3.6rem] font-semibold leading-none tabular-nums tracking-tight break-words ${
                  accent === 'gold' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200'
                }`}>
                  {currentVal ? formatINR(currentVal.toString()) : '—'}
                </p>

                {livePricePerUnit && (
                  <div className="flex flex-col justify-center gap-0.5 border-l border-border/70 pl-5">
                    <span className="text-[11px] tracking-[0.2em] uppercase text-muted-foreground/70 whitespace-nowrap">
                      Per {unitLabel}{purityTag ? ` · ${purityTag}` : ''}
                    </span>
                    <span className="text-base sm:text-lg font-semibold tabular-nums whitespace-nowrap">
                      {formatINR(livePricePerUnit.toString())}
                      {premiumPct != null && (
                        <span className={`ml-2 text-[11px] font-medium tabular-nums ${premiumPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {premiumPct >= 0 ? '+' : ''}{premiumPct.toFixed(2)}%
                        </span>
                      )}
                    </span>
                  </div>
                )}

                {pnl && (
                  <div className={`flex flex-col justify-center gap-0.5 border-l-2 pl-5 ${isGain ? 'border-emerald-500/60' : 'border-rose-500/60'}`}>
                    <span className="text-[11px] tracking-[0.2em] uppercase text-muted-foreground/70 whitespace-nowrap">Unrealised</span>
                    <span className={`text-base sm:text-lg font-semibold tabular-nums whitespace-nowrap ${isGain ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {isGain ? '+' : ''}{formatINR(pnl.toString())}
                      {pnlPct != null && (
                        <span className={`ml-2 text-[11px] font-medium tabular-nums ${isGain ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Cost vs Live bar */}
            {currentVal && (
              <div className="mt-8">
                <CostBar invested={invested} current={currentVal} sinceDate={firstTxnDate} />
              </div>
            )}
          </div>
        </div>

        {/* ────────────── LEDGER STRIP ────────────── */}
        <section className="rounded-2xl border bg-[hsl(var(--card))]/70 backdrop-blur-sm overflow-hidden mb-10">
          <header className="flex items-center justify-between px-6 py-3.5 border-b bg-gradient-to-r from-[hsl(var(--card))] to-transparent">
            <div className="flex items-center gap-2.5">
              <Coins className={`h-4 w-4 ${accent === 'gold' ? 'text-[hsl(var(--accent))]' : 'text-slate-500'}`} />
              <h3 className="text-[11px] tracking-[0.28em] uppercase font-semibold text-muted-foreground">The Ledger</h3>
            </div>
            <span className="text-[11px] tracking-[0.22em] uppercase text-muted-foreground/60">Live snapshot</span>
          </header>

          <div className="grid grid-cols-1 sm:grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-border/60">
            <Ledger
              label="Invested"
              value={formatINR(holding.totalCost)}
              hint={`across ${buyTxns.length} ${buyTxns.length === 1 ? 'lot' : 'lots'}`}
            />
            <Ledger
              label={isPhysical ? 'Weight' : 'Units'}
              value={`${new Decimal(holding.quantity).toFixed(isPhysical ? 3 : 2)}${isPhysical ? ' g' : ''}`}
              hint={isPhysical ? 'fine weight' : 'held quantity'}
            />
            <Ledger
              label="Avg Cost"
              value={formatINR(holding.avgCostPrice)}
              hint={`per ${unitLabel}`}
            />
            <Ledger
              label="Live Price"
              value={livePricePerUnit ? formatINR(livePricePerUnit.toString()) : '—'}
              hint={livePricePerUnit ? `per ${unitLabel}${purityTag ? ` · ${purityTag}` : ''}` : 'awaiting feed'}
              highlight={livePricePerUnit ? 'accent' : undefined}
            />
            <Ledger
              label="Held For"
              value={holdHuman ?? '—'}
              hint={firstTxnDate ? `since ${formatDateOnly(firstTxnDate)}` : undefined}
            />
            {holding.xirr != null ? (
              <Ledger
                label="XIRR"
                value={`${holding.xirr >= 0 ? '+' : ''}${(holding.xirr * 100).toFixed(2)}%`}
                hint="annualised"
                highlight={holding.xirr >= 0 ? 'positive' : 'negative'}
              />
            ) : (
              <Ledger
                label="Activity"
                value={`${buyTxns.length} / ${sellTxns.length}`}
                hint={`${buyTxns.length === 1 ? 'buy' : 'buys'} · ${sellTxns.length === 1 ? 'sale' : 'sales'}`}
              />
            )}
          </div>
        </section>

        {/* ────────────── PROVENANCE ────────────── */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8 sm:mb-12">
          <div className="rounded-xl border bg-[hsl(var(--card))]/60 p-5">
            <div className="flex items-center gap-2 text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80">
              <Calendar className="h-3 w-3" /> First Acquired
            </div>
            <p className="mt-2 text-lg sm:text-xl font-semibold tabular-nums">{firstTxnDate ?? '—'}</p>
          </div>
          <div className="rounded-xl border bg-[hsl(var(--card))]/60 p-5">
            <div className="flex items-center gap-2 text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80">
              <Activity className="h-3 w-3" /> Last Activity
            </div>
            <p className="mt-2 text-lg sm:text-xl font-semibold tabular-nums">{lastTxnDate ?? '—'}</p>
          </div>
          <div className="rounded-xl border bg-[hsl(var(--card))]/60 p-5">
            <div className="flex items-center gap-2 text-[11px] tracking-[0.22em] uppercase text-muted-foreground/80">
              <Scale className="h-3 w-3" /> Net Position
            </div>
            <p className="mt-2 text-lg sm:text-xl font-semibold tabular-nums break-words">
              {formatINR(totalBought.minus(totalSold).toString())}
            </p>
            <p className="text-[11px] text-muted-foreground/70 mt-0.5 tabular-nums">
              bought {formatINR(totalBought.toString())} · sold {formatINR(totalSold.toString())}
            </p>
          </div>
        </section>

        {/* ────────────── TRANSACTIONS ────────────── */}
        <section>
          <header className="flex items-baseline justify-between mb-5 flex-wrap gap-2">
            <div>
              <p className="text-[11px] tracking-[0.28em] uppercase text-muted-foreground/80 font-medium">Provenance Log</p>
              <h2 className="text-xl sm:text-2xl font-bold mt-1">Transactions</h2>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {transactions.length} {transactions.length === 1 ? 'entry' : 'entries'}
            </p>
          </header>

          {txnLoading ? (
            <div className="flex items-center gap-2 text-muted-foreground text-sm py-12 justify-center">
              Loading…
            </div>
          ) : transactions.length === 0 ? (
            <p className="text-sm text-muted-foreground py-12 text-center">No transactions found.</p>
          ) : (
            <ol className="relative">
              {/* timeline rail */}
              <span className="absolute left-[15px] sm:left-[19px] top-2 bottom-2 w-px bg-border/70" aria-hidden />
              {transactions.map((t) => {
                const amount = new Decimal(t.quantity).times(new Decimal(t.price));
                const isBuy = ['BUY', 'INTEREST_RECEIVED', 'MATURITY', 'OPENING_BALANCE'].includes(t.transactionType);
                const txnPhotos = (t.photos ?? []);
                return (
                  <li key={t.id} className="relative pl-10 sm:pl-12 py-3">
                    {/* timeline dot */}
                    <span className={`absolute left-2 sm:left-3 top-6 h-3 w-3 rounded-full ring-4 ring-background
                      ${isBuy ? 'bg-emerald-500' : 'bg-rose-500'}`} />

                    <div className="group rounded-xl border bg-[hsl(var(--card))]/60 hover:bg-[hsl(var(--card))] transition-colors px-4 sm:px-5 py-4 flex items-center gap-4">
                      {/* Thumb */}
                      {txnPhotos.length > 0 ? (
                        <TxnThumb txnId={t.id} photoId={txnPhotos[0]!.id} />
                      ) : (
                        <div className={`h-12 w-12 rounded-lg flex items-center justify-center shrink-0 text-xl
                          ${accent === 'gold'
                            ? 'bg-gradient-to-br from-amber-100 to-amber-50 dark:from-amber-900/40 dark:to-amber-950/30'
                            : 'bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-800/40 dark:to-slate-900/30'}`}>
                          <MetalIngot metal={accent === 'silver' ? 'SILVER' : 'GOLD'} />
                        </div>
                      )}

                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wider uppercase
                            ${isBuy
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'}`}>
                            {TXN_LABELS[t.transactionType] ?? t.transactionType}
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">{formatDateOnly(t.tradeDate)}</span>
                          {t.broker && (
                            <span className="text-[11px] tracking-wider uppercase text-muted-foreground/70 hidden sm:inline">
                              · {t.broker}
                            </span>
                          )}
                        </div>
                        <p className="text-sm mt-1 tabular-nums text-muted-foreground">
                          <span className="text-foreground font-medium">{new Decimal(t.quantity).toFixed(3)} {unitLabel}</span>
                          <span className="mx-1.5 opacity-50">@</span>
                          {formatINR(t.price)} / {unitLabel}
                        </p>
                        {t.narration && (
                          <p className="text-[11px] text-muted-foreground/70 truncate mt-0.5 italic">{t.narration}</p>
                        )}
                      </div>

                      {/* Amount + edit/delete */}
                      <div className="text-right shrink-0 flex items-center gap-2">
                        <div>
                          <p className="text-base sm:text-lg font-semibold tabular-nums leading-tight break-words">{formatINR(amount.toString())}</p>
                          {txnPhotos.length > 1 && (
                            <p className="text-[11px] tracking-wider uppercase text-muted-foreground/60 mt-0.5">{txnPhotos.length} photos</p>
                          )}
                        </div>
                        {confirmDeleteId === t.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              className="text-[11px] text-muted-foreground hover:text-foreground px-1"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                            <Button
                              variant="ghost" size="sm"
                              className="h-8 w-8 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                              disabled={deleteTxnMutation.isPending}
                              onClick={() => deleteTxnMutation.mutate(t.id)}
                              aria-label="Confirm delete transaction"
                            >
                              {deleteTxnMutation.isPending && deleteTxnMutation.variables === t.id
                                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                : <Trash2 className="h-3.5 w-3.5" />}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button
                              variant="ghost" size="sm"
                              className="h-8 w-8 p-0 text-muted-foreground"
                              onClick={() => { setEditTxn(t); setEditOpen(true); }}
                              aria-label="Edit transaction"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost" size="sm"
                              className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                              onClick={() => setConfirmDeleteId(t.id)}
                              aria-label="Delete transaction"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      <GoldFormDialog
        open={editOpen}
        onOpenChange={(o) => { setEditOpen(o); if (!o) setEditTxn(null); }}
        initial={editTxn}
      />
    </div>
  );
}

function TxnThumb({ txnId, photoId }: { txnId: string; photoId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    api.get(`/api/transactions/${txnId}/photos/${photoId}`, { responseType: 'blob' })
      .then(({ data }) => { url = URL.createObjectURL(data); setSrc(url); })
      .catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [txnId, photoId]);
  return (
    <div className="h-12 w-12 rounded-lg border overflow-hidden bg-muted/30 shrink-0 ring-1 ring-black/5 dark:ring-white/5">
      {src
        ? <img src={src} alt="" className="h-full w-full object-cover" />
        : <div className="h-full w-full flex items-center justify-center"><ImageIcon className="h-4 w-4 text-muted-foreground" /></div>
      }
    </div>
  );
}
