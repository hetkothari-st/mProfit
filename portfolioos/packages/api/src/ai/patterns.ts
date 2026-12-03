/**
 * Patterns in a client's own history, computed on the server.
 *
 * The adviser could already read holdings and a capital-gains total. What it
 * could not do is notice what repeats: the same stock sold at a loss twice,
 * losers held longer than winners, a portfolio sitting on three names, a SIP
 * that stopped for two months. Asking a model to find those by reading rows
 * invites invented counts, so the counting happens here, deterministically,
 * and the model only explains the result.
 *
 * Everything below is descriptive: what happened, how often, how much. None of
 * it is a forecast or a recommendation, and each section says what it cannot
 * see (concentration drift over time needs valuation history we do not keep).
 * Money is Decimal throughout and leaves as strings; percentages are strings
 * to one decimal place.
 */
import { Decimal } from 'decimal.js';
import { prisma } from '../lib/prisma.js';
import type { AdvisorHoldingFact } from '../services/advisor/types.js';

const MS_PER_DAY = 86_400_000;
/** Enough lots on each side before a comparison of holding periods means anything. */
const MIN_LOTS_PER_SIDE = 3;
const QUICK_SELL_DAYS = 30;
const OVER_CONCENTRATED_PCT = new Decimal(20);

const pct = (part: Decimal, whole: Decimal): string =>
  whole.isZero() ? '0.0' : part.div(whole).mul(100).toDecimalPlaces(1).toFixed(1);

const daysBetween = (from: Date, to: Date): number => Math.max(0, Math.round((to.getTime() - from.getTime()) / MS_PER_DAY));

// ── Realised trades ──────────────────────────────────────────────────

export interface RealisedLot {
  assetName: string;
  buyDate: Date;
  sellDate: Date;
  gainLoss: Decimal;
}

export interface RealisedPatterns {
  lots: number;
  lossLots: number;
  gainLots: number;
  lossLotsPct: string;
  netRealised: string;
  totalLosses: string;
  totalGains: string;
  avgDaysHeldWinners: number | null;
  avgDaysHeldLosers: number | null;
  /** True/false once there are enough lots on both sides to compare; null before. */
  holdsLosersLonger: boolean | null;
  soldWithin30DaysPct: string;
  repeatLosers: Array<{ name: string; lossLots: number; totalLoss: string }>;
  note: string;
}

const avg = (xs: number[]): number | null => (xs.length === 0 ? null : Math.round(xs.reduce((a, b) => a + b, 0) / xs.length));

export function analyseRealised(lots: readonly RealisedLot[]): RealisedPatterns {
  const losses = lots.filter((l) => l.gainLoss.isNegative());
  const gains = lots.filter((l) => l.gainLoss.isPositive());
  const days = (l: RealisedLot) => daysBetween(l.buyDate, l.sellDate);
  const heldWin = avg(gains.map(days));
  const heldLose = avg(losses.map(days));
  const comparable = gains.length >= MIN_LOTS_PER_SIDE && losses.length >= MIN_LOTS_PER_SIDE;

  const byAsset = new Map<string, { n: number; total: Decimal }>();
  for (const l of losses) {
    const cur = byAsset.get(l.assetName) ?? { n: 0, total: new Decimal(0) };
    byAsset.set(l.assetName, { n: cur.n + 1, total: cur.total.plus(l.gainLoss) });
  }
  const repeat = [...byAsset.entries()]
    .filter(([, v]) => v.n >= 2)
    .sort((a, b) => a[1].total.comparedTo(b[1].total))
    .slice(0, 5)
    .map(([name, v]) => ({ name, lossLots: v.n, totalLoss: v.total.abs().toFixed(2) }));

  const sum = (xs: readonly RealisedLot[]) => xs.reduce((a, l) => a.plus(l.gainLoss), new Decimal(0));
  const quick = lots.filter((l) => days(l) <= QUICK_SELL_DAYS).length;
  const total = new Decimal(lots.length);

  return {
    lots: lots.length,
    lossLots: losses.length,
    gainLots: gains.length,
    lossLotsPct: pct(new Decimal(losses.length), total),
    netRealised: sum(lots).toFixed(2),
    totalLosses: sum(losses).abs().toFixed(2),
    totalGains: sum(gains).toFixed(2),
    avgDaysHeldWinners: heldWin,
    avgDaysHeldLosers: heldLose,
    holdsLosersLonger: comparable && heldWin !== null && heldLose !== null ? heldLose > heldWin : null,
    soldWithin30DaysPct: pct(new Decimal(quick), total),
    repeatLosers: repeat,
    note:
      lots.length === 0
        ? 'No realised trades in the period, so there is no sell pattern to read.'
        : comparable
          ? 'Holding periods are compared lot by lot over the period shown.'
          : `Fewer than ${MIN_LOTS_PER_SIDE} winning or losing lots, so holding periods are not compared.`,
  };
}

// ── Concentration ────────────────────────────────────────────────────

export interface ConcentrationPatterns {
  holdings: number;
  top1Pct: string;
  top3Pct: string;
  top5Pct: string;
  /** Herfindahl index on holding weights, 0–10,000; above 2,500 is highly concentrated. */
  hhi: number;
  overConcentrated: Array<{ name: string; pct: string }>;
  byBucket: Array<{ bucket: string; pct: string }>;
  note: string;
}

export function analyseConcentration(
  holdings: ReadonlyArray<Pick<AdvisorHoldingFact, 'assetName' | 'bucket' | 'currentValue'>>,
): ConcentrationPatterns {
  const total = holdings.reduce((a, h) => a.plus(h.currentValue), new Decimal(0));
  const sorted = [...holdings].sort((a, b) => b.currentValue.comparedTo(a.currentValue));
  const top = (n: number) => sorted.slice(0, n).reduce((a, h) => a.plus(h.currentValue), new Decimal(0));
  const hhi = total.isZero()
    ? new Decimal(0)
    : sorted.reduce((a, h) => a.plus(h.currentValue.div(total).mul(100).pow(2)), new Decimal(0));
  const buckets = new Map<string, Decimal>();
  for (const h of holdings) buckets.set(h.bucket, (buckets.get(h.bucket) ?? new Decimal(0)).plus(h.currentValue));
  return {
    holdings: holdings.length,
    top1Pct: pct(top(1), total),
    top3Pct: pct(top(3), total),
    top5Pct: pct(top(5), total),
    hhi: Math.round(hhi.toNumber()),
    overConcentrated: sorted
      .filter((h) => !total.isZero() && h.currentValue.div(total).mul(100).gt(OVER_CONCENTRATED_PCT))
      .map((h) => ({ name: h.assetName, pct: pct(h.currentValue, total) })),
    byBucket: [...buckets.entries()]
      .sort((a, b) => b[1].comparedTo(a[1]))
      .map(([bucket, v]) => ({ bucket, pct: pct(v, total) })),
    note: 'A snapshot of today. How concentration changed over time is not measured: it needs past valuations.',
  };
}

// ── Investing rhythm ─────────────────────────────────────────────────

export interface RhythmPatterns {
  monthsLooked: number;
  monthsWithInvesting: number;
  monthsWithoutInvesting: string[];
  longestGapMonths: number;
  note: string;
}

const monthKey = (d: Date): string => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** Which of the last `months` calendar months (ending the month of `asOf`) had at least one purchase. */
export function analyseRhythm(buyDates: readonly Date[], asOf: Date, months = 12): RhythmPatterns {
  const have = new Set(buyDates.map(monthKey));
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) keys.push(monthKey(new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - i, 1))));
  const missing = keys.filter((k) => !have.has(k));
  let longest = 0;
  let run = 0;
  for (const k of keys) {
    run = have.has(k) ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  return {
    monthsLooked: months,
    monthsWithInvesting: months - missing.length,
    monthsWithoutInvesting: missing,
    longestGapMonths: longest,
    note:
      buyDates.length === 0
        ? 'No purchases recorded in the period.'
        : 'Counts months with at least one recorded purchase or SIP instalment; money invested outside this app does not show.',
  };
}

// ── The tool's loader ────────────────────────────────────────────────

export type PatternFocus = 'all' | 'realised' | 'concentration' | 'rhythm';

export interface PatternReport {
  asOf: string;
  realised?: RealisedPatterns & { periodYears: number };
  concentration?: ConcentrationPatterns;
  rhythm?: RhythmPatterns;
  caveat: string;
}

const REALISED_YEARS = 3;

export async function buildPatternReport(
  userId: string,
  holdings: ReadonlyArray<AdvisorHoldingFact> | null,
  focus: PatternFocus,
  asOf: Date = new Date(),
): Promise<PatternReport> {
  const out: PatternReport = {
    asOf: asOf.toISOString().slice(0, 10),
    caveat: 'These describe what has happened in this client’s records. They are not forecasts, and a pattern is a prompt for a conversation, not a verdict on the client.',
  };
  if (focus === 'all' || focus === 'realised') {
    const since = new Date(Date.UTC(asOf.getUTCFullYear() - REALISED_YEARS, asOf.getUTCMonth(), asOf.getUTCDate()));
    // CapitalGain carries a portfolioId, not a relation, so scope through the client's portfolios.
    const portfolios = await prisma.portfolio.findMany({ where: { userId }, select: { id: true } });
    const rows = await prisma.capitalGain.findMany({
      where: { portfolioId: { in: portfolios.map((p) => p.id) }, sellDate: { gte: since } },
      select: { assetName: true, buyDate: true, sellDate: true, gainLoss: true },
      take: 5000,
    });
    out.realised = {
      periodYears: REALISED_YEARS,
      ...analyseRealised(rows.map((r) => ({ ...r, gainLoss: new Decimal(r.gainLoss.toString()) }))),
    };
  }
  if ((focus === 'all' || focus === 'concentration') && holdings) {
    out.concentration = analyseConcentration(holdings);
  }
  if (focus === 'all' || focus === 'rhythm') {
    const from = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - 11, 1));
    const rows = await prisma.transaction.findMany({
      where: { portfolio: { userId }, transactionType: { in: ['BUY', 'SIP'] }, tradeDate: { gte: from } },
      select: { tradeDate: true },
      take: 20000,
    });
    out.rhythm = analyseRhythm(rows.map((r) => r.tradeDate), asOf);
  }
  return out;
}
