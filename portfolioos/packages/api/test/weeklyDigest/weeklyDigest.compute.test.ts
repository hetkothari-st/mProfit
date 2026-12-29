import { describe, expect, it } from 'vitest';
import { parseBreakdown, summariseWeek } from '../../src/services/weeklyDigest/weeklyDigest.compute.js';
import { renderWeeklyWealthEmail } from '../../src/services/weeklyDigest/weeklyDigest.email.js';

const snap = (nw: string, b: Array<[string, number]>, q = 'OK') => ({
  netWorthAfterLiabilities: nw,
  breakdown: b.map(([key, numericValue]) => ({ key, label: key, numericValue })),
  dataQuality: q,
});

describe('summariseWeek', () => {
  it('computes change, pct and top movers', () => {
    const s = summariseWeek(snap('1100', [['EQ', 700], ['MF', 400]]), snap('1000', [['EQ', 600], ['MF', 400]]));
    expect(s.change.toString()).toBe('100');
    expect(s.changePct?.toString()).toBe('10');
    expect(s.movers).toEqual([{ label: 'EQ', change: s.movers[0]!.change }]);
    expect(s.movers[0]!.change.toString()).toBe('100');
    expect(s.estimated).toBe(false);
  });
  it('null pct on zero previous, flags estimated, handles new and removed classes', () => {
    const s = summariseWeek(snap('50', [['GOLD', 50]], 'ESTIMATED'), snap('0', [['FD', 10]]));
    expect(s.changePct).toBeNull();
    expect(s.estimated).toBe(true);
    expect(s.movers.map((m) => m.label).sort()).toEqual(['FD', 'GOLD']);
  });
  it('negative change reads as down', () => {
    const s = summariseWeek(snap('900', []), snap('1000', []));
    const m = renderWeeklyWealthEmail({ summary: s, upcomingAlerts: ['FD matures'], unreadAlerts: 2, url: 'https://x.test' });
    expect(m.text).toContain('down');
    expect(m.text).toContain('FD matures');
    expect(m.text).toContain('2 unread alerts');
  });
});

describe('parseBreakdown', () => {
  it('drops malformed rows', () => {
    expect(parseBreakdown([{ key: 'A', label: 'A', numericValue: 1 }, { key: 'B' }, null, 'x'])).toHaveLength(1);
    expect(parseBreakdown({})).toEqual([]);
  });
});
