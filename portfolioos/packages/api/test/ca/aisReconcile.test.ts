// Synthetic rows only (see aisParser.test.ts).
import { describe, it, expect } from 'vitest';
import { reconcile, statusOf } from '../../src/services/ca/ais/aisReconcile.js';
import type { AisParsed, AisTdsRow } from '../../src/services/ca/ais/aisParser.js';
import { Decimal } from '@everypaisa/shared';

const row = (o: Partial<AisTdsRow>): AisTdsRow => ({
  code: 'TDS-194A', category: 'INTEREST', source: 'TESTBANK', tan: null, mapped: true,
  amountPaid: '1000.00', taxDeducted: '100.00', taxDeposited: '100.00', inactive: false, raw: '', ...o,
});
const parsed = (tds: AisTdsRow[], unmapped = 0): AisParsed => ({
  parserVersion: 'x', financialYear: '2025-26', sections: { B1: 'PARSED', B2: 'EMPTY', B3: 'EMPTY', B4: 'EMPTY' },
  tds, sft: [], taxPayments: [], demandRefund: [], unmappedRows: unmapped, warnings: [],
});

describe('statusOf', () => {
  it('matches within one rupee, flags the direction otherwise', () => {
    expect(statusOf(new Decimal('1000.50'), new Decimal('1000'))).toBe('MATCH');
    expect(statusOf(new Decimal('1500'), new Decimal('1000'))).toBe('AIS_HIGHER');
    expect(statusOf(new Decimal('900'), new Decimal('1000'))).toBe('BOOKS_HIGHER');
    expect(statusOf(new Decimal('900'), new Decimal('0'))).toBe('NOT_IN_BOOKS');
    expect(statusOf(new Decimal('0'), new Decimal('900'))).toBe('NOT_IN_AIS');
    expect(statusOf(new Decimal('0'), new Decimal('0'))).toBeNull();
  });
});

describe('reconcile', () => {
  it('sums mapped interest and dividend rows exactly, with no float drift', () => {
    const r = reconcile(
      parsed([
        row({ amountPaid: '0.10' }), row({ amountPaid: '0.20' }),
        row({ category: 'DIVIDEND', code: 'TDS-194', amountPaid: '500.00' }),
      ]),
      { interest: '0.30', dividend: '300.00' },
    );
    expect(r.lines).toEqual([
      { head: 'INTEREST', aisAmount: '0.30', booksAmount: '0.30', difference: '0.00', status: 'MATCH' },
      { head: 'DIVIDEND', aisAmount: '500.00', booksAmount: '300.00', difference: '200.00', status: 'AIS_HIGHER' },
    ]);
  });

  it('leaves unmapped and inactive rows out of the totals and says how many', () => {
    const r = reconcile(
      parsed([row({}), row({ mapped: false, amountPaid: null, taxDeducted: null, taxDeposited: null }), row({ inactive: true, amountPaid: '9999.00' })], 1),
      { interest: '1000.00', dividend: '0' },
    );
    expect(r.lines[0]).toMatchObject({ aisAmount: '1000.00', status: 'MATCH' });
    expect(r.unmappedRows).toBe(1);
    expect(r.tdsIssues.map((i) => i.kind)).toEqual(['INACTIVE']);
  });

  it('flags tax deducted but not deposited', () => {
    const r = reconcile(parsed([row({ taxDeducted: '500.00', taxDeposited: '0.00' })]), { interest: '0', dividend: '0' });
    expect(r.tdsIssues).toEqual([{ kind: 'DEPOSIT_SHORT', code: 'TDS-194A', source: 'TESTBANK', taxDeducted: '500.00', taxDeposited: '0.00' }]);
  });

  it('omits a head with nothing on either side', () => {
    expect(reconcile(parsed([]), { interest: '0', dividend: '0' }).lines).toEqual([]);
  });
});
