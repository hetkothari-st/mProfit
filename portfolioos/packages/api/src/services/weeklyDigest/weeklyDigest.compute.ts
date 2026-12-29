/**
 * Pure maths for the weekly "Week in Wealth" summary. No I/O so it is unit-testable.
 * Inputs are two NetWorthSnapshot rows (now and about a week ago).
 */
import { Decimal } from 'decimal.js';

export interface BreakdownSlice { key: string; label: string; numericValue: number }
export interface SnapshotInput { netWorthAfterLiabilities: Decimal.Value; breakdown: BreakdownSlice[]; dataQuality: string }

export interface WeekSummary {
  current: Decimal;
  previous: Decimal;
  change: Decimal;
  /** null when the previous total is zero (no meaningful %). */
  changePct: Decimal | null;
  /** Up to 3 asset classes that moved most, by absolute change. Zero moves are dropped. */
  movers: Array<{ label: string; change: Decimal }>;
  /** True when either snapshot was priced from stale data (dataQuality != OK). */
  estimated: boolean;
}

export function parseBreakdown(json: unknown): BreakdownSlice[] {
  if (!Array.isArray(json)) return [];
  const out: BreakdownSlice[] = [];
  for (const r of json) {
    if (!r || typeof r !== 'object') continue;
    const { key, label, numericValue } = r as Record<string, unknown>;
    if (typeof key === 'string' && typeof label === 'string' && typeof numericValue === 'number' && Number.isFinite(numericValue)) {
      out.push({ key, label, numericValue });
    }
  }
  return out;
}

export function summariseWeek(now: SnapshotInput, prev: SnapshotInput): WeekSummary {
  const current = new Decimal(now.netWorthAfterLiabilities);
  const previous = new Decimal(prev.netWorthAfterLiabilities);
  const change = current.minus(previous);
  const byKey = new Map<string, { label: string; prev: Decimal; cur: Decimal }>();
  for (const s of prev.breakdown) byKey.set(s.key, { label: s.label, prev: new Decimal(s.numericValue), cur: new Decimal(0) });
  for (const s of now.breakdown) {
    const e = byKey.get(s.key);
    if (e) e.cur = e.cur.plus(s.numericValue);
    else byKey.set(s.key, { label: s.label, prev: new Decimal(0), cur: new Decimal(s.numericValue) });
  }
  const movers = [...byKey.values()]
    .map((e) => ({ label: e.label, change: e.cur.minus(e.prev) }))
    .filter((m) => !m.change.isZero())
    .sort((a, b) => b.change.abs().comparedTo(a.change.abs()))
    .slice(0, 3);
  return {
    current,
    previous,
    change,
    changePct: previous.isZero() ? null : change.dividedBy(previous.abs()).times(100),
    movers,
    estimated: now.dataQuality !== 'OK' || prev.dataQuality !== 'OK',
  };
}
