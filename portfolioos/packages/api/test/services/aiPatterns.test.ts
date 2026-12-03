import { describe, it, expect, vi } from 'vitest';
import { Decimal } from 'decimal.js';

vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));

const { analyseRealised, analyseConcentration, analyseRhythm } = await import('../../src/ai/patterns.js');

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const lot = (assetName: string, buy: string, sell: string, gl: string) => ({
  assetName,
  buyDate: d(buy),
  sellDate: d(sell),
  gainLoss: new Decimal(gl),
});

describe('realised trade patterns', () => {
  const lots = [
    lot('Alpha Ltd', '2025-01-01', '2025-03-01', '-1000'),
    lot('Alpha Ltd', '2025-04-01', '2025-06-01', '-2500.50'),
    lot('Beta Ltd', '2024-01-01', '2024-01-15', '-400'),
    lot('Gamma Ltd', '2024-01-01', '2024-02-01', '3000'),
    lot('Delta Ltd', '2024-02-01', '2024-03-01', '1500'),
    lot('Eps Ltd', '2024-03-01', '2024-03-20', '800'),
  ];

  it('counts losses, totals them exactly and finds the repeat loser', () => {
    const r = analyseRealised(lots);
    expect(r).toMatchObject({ lots: 6, lossLots: 3, gainLots: 3, lossLotsPct: '50.0', totalLosses: '3900.50', totalGains: '5300.00', netRealised: '1399.50' });
    expect(r.repeatLosers).toEqual([{ name: 'Alpha Ltd', lossLots: 2, totalLoss: '3500.50' }]);
  });

  it('says whether losers are held longer than winners once there are enough lots', () => {
    const r = analyseRealised(lots);
    // winners held 31, 29, 19 days (avg 26); losers 59, 61, 14 days (avg 45)
    expect(r.avgDaysHeldWinners).toBe(26);
    expect(r.avgDaysHeldLosers).toBe(45);
    expect(r.holdsLosersLonger).toBe(true);
  });

  it('does not compare holding periods on thin data', () => {
    const r = analyseRealised(lots.slice(0, 4));
    expect(r.holdsLosersLonger).toBeNull();
    expect(r.note).toMatch(/not compared/);
  });

  it('measures quick sells', () => {
    expect(analyseRealised(lots).soldWithin30DaysPct).toBe('50.0'); // 14, 29 and 19 days of 6
  });

  it('handles no trades without dividing by zero', () => {
    const r = analyseRealised([]);
    expect(r).toMatchObject({ lots: 0, lossLotsPct: '0.0', netRealised: '0.00', repeatLosers: [] });
    expect(r.note).toMatch(/No realised trades/);
  });
});

describe('concentration', () => {
  const h = (assetName: string, v: string, bucket = 'EQUITY_DOMESTIC') => ({ assetName, bucket: bucket as never, currentValue: new Decimal(v) });

  it('measures top shares and flags a holding over 20%', () => {
    const c = analyseConcentration([h('A', '500000'), h('B', '300000'), h('C', '100000'), h('D', '50000'), h('E', '50000')]);
    expect(c).toMatchObject({ holdings: 5, top1Pct: '50.0', top3Pct: '90.0', top5Pct: '100.0' });
    expect(c.overConcentrated).toEqual([
      { name: 'A', pct: '50.0' },
      { name: 'B', pct: '30.0' },
    ]);
    expect(c.hhi).toBe(3550); // 50² + 30² + 10² + 5² + 5²
  });

  it('splits by bucket', () => {
    const c = analyseConcentration([h('A', '600'), h('B', '400', 'DEBT')]);
    expect(c.byBucket).toEqual([
      { bucket: 'EQUITY_DOMESTIC', pct: '60.0' },
      { bucket: 'DEBT', pct: '40.0' },
    ]);
  });

  it('copes with an empty portfolio', () => {
    expect(analyseConcentration([])).toMatchObject({ holdings: 0, top1Pct: '0.0', hhi: 0, overConcentrated: [] });
  });

  it('says what it cannot see', () => {
    expect(analyseConcentration([]).note).toMatch(/over time is not measured/);
  });
});

describe('investing rhythm', () => {
  it('finds months with no purchase and the longest gap', () => {
    const asOf = d('2026-12-15');
    const buys = ['2026-12-02', '2026-11-05', '2026-08-01', '2026-07-01', '2026-06-10', '2026-02-01'].map(d);
    const r = analyseRhythm(buys, asOf, 12);
    expect(r.monthsLooked).toBe(12);
    expect(r.monthsWithInvesting).toBe(6);
    expect(r.monthsWithoutInvesting).toEqual(['2026-01', '2026-03', '2026-04', '2026-05', '2026-09', '2026-10'].sort());
    expect(r.longestGapMonths).toBe(3); // Mar, Apr, May
  });

  it('reports a full year of gaps when nothing was bought', () => {
    const r = analyseRhythm([], d('2026-12-15'));
    expect(r.monthsWithInvesting).toBe(0);
    expect(r.longestGapMonths).toBe(12);
    expect(r.note).toMatch(/No purchases/);
  });

  it('counts the current month', () => {
    expect(analyseRhythm([d('2026-12-01')], d('2026-12-20'), 3).monthsWithoutInvesting).toEqual(['2026-10', '2026-11']);
  });
});
