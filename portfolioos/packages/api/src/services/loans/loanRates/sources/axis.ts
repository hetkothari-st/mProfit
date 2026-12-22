import type { PageReader, RateReading } from '../types.js';
import { loadPage, mclrReadings, minMax, pageTables, percents } from './parseUtil.js';

/**
 * Home-loan table, `Effective Rate of Interest` column; the range is the lowest..highest percent in it.
 * Two layouts have been live: `Cibil Score | REPO + Spread | Effective Rate of Interest` (one row per CIBIL
 * band), and since Dec 2026 `REPO + Spread | Effective Rate of Interest` with a single row ("8.40% to 9.80%
 * p.a."). The page also has an "ASHA Home Loans" table (`Programs | REPO + Spread | Effective Rate of
 * Interest`, 12.00-14.25 %) for a different product, so the header must START with the Cibil score or the
 * REPO spread (never `Programs`) and no row above it may name ASHA.
 */
export const axisHomeReader: PageReader = {
  id: 'axis.home',
  version: '2',
  url: 'https://www.axis.bank.in/loans/home-loan/interest-rates-charges',
  read(html: string): RateReading[] {
    for (const table of pageTables(loadPage(html))) {
      const headAt = table.rows.findIndex((r) => r.some((c) => /^effective rate of interest$/i.test(c)));
      if (headAt < 0 || !/^(?:cibil score|repo \+ spread)$/i.test(table.rows[headAt]![0] ?? '')) continue;
      if (table.rows.slice(0, headAt).some((r) => r.some((c) => /asha/i.test(c)))) continue;
      const col = table.rows[headAt]!.findIndex((c) => /^effective rate of interest$/i.test(c));
      const rates = table.rows.slice(headAt + 1).flatMap((r) => percents(r[col] ?? ''));
      const range = minMax(rates);
      if (range) {
        return [{ sourceId: 'axis.home', basis: 'REPO_LINKED', tenor: null, minRatePct: range.min, maxRatePct: range.max, effectiveDate: null }];
      }
    }
    return [];
  },
};

/** axis.bank.in/mclr-rates: "(MCLR) w.e.f 18th Sept 2026 | Tenor | MCLR %". */
export const axisMclrReader: PageReader = {
  id: 'axis.mclr',
  version: '1',
  url: 'https://www.axis.bank.in/mclr-rates',
  read(html: string): RateReading[] {
    return mclrReadings('axis.mclr', pageTables(loadPage(html)));
  },
};
