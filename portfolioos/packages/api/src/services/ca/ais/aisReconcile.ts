/**
 * AIS ↔ books reconciliation. Pure and Decimal-only.
 *
 * What it compares, and what it deliberately does not:
 *  - Interest and dividend credited per the AIS (Part B1 rows the parser could
 *    map with certainty, active ones) against the books' interest/dividend
 *    receipts for the same financial year.
 *  - TDS deducted vs deposited per B1 row, and rows marked Inactive.
 *  - SFT (B2) is listed by the caller as information only: those amounts are
 *    signals about transactions, not income, and gains are never inferred.
 *
 * The books cover only what is recorded in the portfolios in the CA's scope.
 * A "books lower" result may simply mean a bank account is not recorded here,
 * and the wording the UI shows says so.
 */

import { Decimal } from '@everypaisa/shared';
import type { AisParsed, AisTdsRow } from './aisParser.js';

export type ReconStatus = 'MATCH' | 'AIS_HIGHER' | 'BOOKS_HIGHER' | 'NOT_IN_BOOKS' | 'NOT_IN_AIS';

export interface ReconLine {
  head: 'INTEREST' | 'DIVIDEND';
  aisAmount: string;
  booksAmount: string;
  /** AIS − books. */
  difference: string;
  status: ReconStatus;
}

export interface TdsIssue {
  kind: 'DEPOSIT_SHORT' | 'INACTIVE';
  code: string;
  source: string | null;
  taxDeducted: string | null;
  taxDeposited: string | null;
}

export interface Reconciliation {
  lines: ReconLine[];
  tdsIssues: TdsIssue[];
  /** B1 rows left out of every total because they could not be read. */
  unmappedRows: number;
  totals: { taxDeducted: string; taxDeposited: string };
}

const TOLERANCE = new Decimal('1');

function sum(rows: AisTdsRow[], pick: (r: AisTdsRow) => string | null): Decimal {
  return rows.reduce((a, r) => {
    const v = pick(r);
    return v === null ? a : a.plus(new Decimal(v));
  }, new Decimal(0));
}

export function statusOf(ais: Decimal, books: Decimal): ReconStatus | null {
  if (ais.isZero() && books.isZero()) return null;
  if (books.isZero()) return 'NOT_IN_BOOKS';
  if (ais.isZero()) return 'NOT_IN_AIS';
  const d = ais.minus(books);
  if (d.abs().lessThanOrEqualTo(TOLERANCE)) return 'MATCH';
  return d.greaterThan(0) ? 'AIS_HIGHER' : 'BOOKS_HIGHER';
}

export function reconcile(parsed: AisParsed, books: { interest: string; dividend: string }): Reconciliation {
  const live = parsed.tds.filter((r) => r.mapped && !r.inactive);
  const lines: ReconLine[] = [];
  for (const [head, booksStr] of [
    ['INTEREST', books.interest],
    ['DIVIDEND', books.dividend],
  ] as const) {
    const ais = sum(live.filter((r) => r.category === head), (r) => r.amountPaid);
    const b = new Decimal(booksStr);
    const status = statusOf(ais, b);
    if (status === null) continue;
    lines.push({ head, aisAmount: ais.toFixed(2), booksAmount: b.toFixed(2), difference: ais.minus(b).toFixed(2), status });
  }

  const tdsIssues: TdsIssue[] = [];
  for (const r of parsed.tds) {
    if (r.inactive) {
      tdsIssues.push({ kind: 'INACTIVE', code: r.code, source: r.source, taxDeducted: r.taxDeducted, taxDeposited: r.taxDeposited });
    } else if (r.mapped && r.taxDeducted !== null && r.taxDeposited !== null && new Decimal(r.taxDeposited).lessThan(new Decimal(r.taxDeducted))) {
      tdsIssues.push({ kind: 'DEPOSIT_SHORT', code: r.code, source: r.source, taxDeducted: r.taxDeducted, taxDeposited: r.taxDeposited });
    }
  }

  return {
    lines,
    tdsIssues,
    unmappedRows: parsed.unmappedRows,
    totals: {
      taxDeducted: sum(live, (r) => r.taxDeducted).toFixed(2),
      taxDeposited: sum(live, (r) => r.taxDeposited).toFixed(2),
    },
  };
}
