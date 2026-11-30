/**
 * SYNTHETIC fixtures. There is no real AIS file in this repo: the portal gives
 * the PDF only to the taxpayer, and a real one is full of PII. These strings
 * imitate the published layout with made-up names, TANs and amounts. They
 * prove the parser's rules (never invent, flag what it cannot read, versioned);
 * they do NOT prove it reads the portal's real PDFs. The UI says so too.
 */
import { describe, it, expect } from 'vitest';
import { AIS_PARSER_VERSION, NotAisError, classify, extractAmounts, parseAisText } from '../../src/services/ca/ais/aisParser.js';

const GOOD = `
Annual Information Statement (AIS)
Financial Year 2025-26 (Assessment Year 2026-27)
Part A: General Information
PAN XXXXXXXXXX  Name TEST USER

Part B1: Information relating to TDS/TCS
Information Code Information Description Information Source Amount Paid/Credited Tax Deducted Tax Deposited
1 TDS-194A Interest other than interest on securities TESTBANK LIMITED (ABCD12345E) 1,23,456.00 12,345.00 12,345.00
2 TDS-194 Dividend TESTCO INDIA LTD (WXYZ98765K) 40,000.00 4,000.00 4,000.00
3 TDS-194A Interest other than interest on securities OTHERBANK LTD (PQRS11111A) 5,000.00 500.00 0.00 Inactive

Part B2: Information relating to Specified Financial Transactions (SFT)
1 SFT-016(SB) Interest from savings bank TESTBANK LIMITED (ABCD12345E) 9,999.00

Part B3: Information relating to Tax Payments
Major Head Minor Head BSR Code Date of deposit Challan Serial No Amount
Advance Tax 0510020 15-03-2026 00123 25,000.00

Part B4: Information relating to Demand and Refund
No information available
`;

describe('extractAmounts', () => {
  it('reads Indian grouping and ignores dates and codes', () => {
    expect(extractAmounts('TDS-194A on 15-03-2026 paid 1,23,456.00 and 500')).toEqual(['123456.00', '500.00']);
  });
  it('does not take a TAN for an amount', () => {
    expect(extractAmounts('TESTBANK (ABCD12345E) 10.50')).toEqual(['10.50']);
  });
});

describe('classify', () => {
  it('reads the description first, then the code', () => {
    expect(classify('TDS-194A', 'Interest other than on securities')).toBe('INTEREST');
    expect(classify('TDS-194', 'Dividend')).toBe('DIVIDEND');
    expect(classify('TDS-192', 'Salary')).toBe('SALARY');
    expect(classify('TDS-194IA', 'Transfer of immovable property')).toBe('PROPERTY');
    expect(classify('TDS-194Q', 'Purchase of goods')).toBe('OTHER');
    expect(classify('TDS-194J', 'x')).toBe('PROFESSIONAL');
  });
  it('does not mistake "current" or "parent" for rent', () => {
    expect(classify('TDS-X', 'current account parent')).toBe('OTHER');
  });
});

describe('parseAisText', () => {
  const p = parseAisText(GOOD);

  it('stamps the parser version and reads the financial year', () => {
    expect(p.parserVersion).toBe(AIS_PARSER_VERSION);
    expect(p.financialYear).toBe('2025-26');
  });

  it('reads every B1 row with named amounts when the columns line up', () => {
    expect(p.sections.B1).toBe('PARSED');
    expect(p.tds).toHaveLength(3);
    const [a, b, c] = p.tds;
    expect(a).toMatchObject({ code: 'TDS-194A', category: 'INTEREST', tan: 'ABCD12345E', mapped: true, amountPaid: '123456.00', taxDeducted: '12345.00', taxDeposited: '12345.00' });
    expect(a!.source).toBe('TESTBANK LIMITED');
    expect(b).toMatchObject({ category: 'DIVIDEND', amountPaid: '40000.00' });
    expect(c).toMatchObject({ inactive: true, taxDeducted: '500.00', taxDeposited: '0.00' });
    expect(p.unmappedRows).toBe(0);
  });

  it('keeps SFT amounts as signals and reads B3/B4', () => {
    expect(p.sections.B2).toBe('PARSED');
    expect(p.sft[0]).toMatchObject({ code: 'SFT-016(SB)', amounts: ['9999.00'] });
    expect(p.sections.B3).toBe('PARSED');
    expect(p.taxPayments.join(' ')).toContain('25,000.00');
    expect(p.sections.B4).toBe('EMPTY'); // one line: "No information available"
  });

  it('never invents amounts for a row whose numbers do not match the columns', () => {
    const bad = GOOD.replace('40,000.00 4,000.00 4,000.00', '40,000.00 4,000.00');
    const q = parseAisText(bad);
    const row = q.tds.find((r) => r.category === 'DIVIDEND')!;
    expect(row.mapped).toBe(false);
    expect(row.amountPaid).toBeNull();
    expect(row.taxDeducted).toBeNull();
    expect(q.unmappedRows).toBe(1);
    expect(q.warnings.join(' ')).toMatch(/could not be read with certainty/);
  });

  it('assigns no amounts at all when the header names no columns', () => {
    const q = parseAisText(GOOD.replace(/Amount Paid\/Credited Tax Deducted Tax Deposited/, 'Amount'));
    expect(q.tds.every((r) => !r.mapped && r.amountPaid === null)).toBe(true);
    expect(q.warnings.join(' ')).toMatch(/columns could not be identified/);
  });

  it('says NOT_FOUND for a missing section rather than empty', () => {
    const q = parseAisText(GOOD.slice(0, GOOD.indexOf('Part B3')));
    expect(q.sections.B3).toBe('NOT_FOUND');
    expect(q.sections.B4).toBe('NOT_FOUND');
  });

  it('drops a trailing next-row serial number instead of shifting amounts', () => {
    const q = parseAisText(GOOD.replace('4,000.00 4,000.00\n3 TDS', '4,000.00 4,000.00 3\nTDS'));
    const row = q.tds.find((r) => r.category === 'DIVIDEND')!;
    expect(row).toMatchObject({ mapped: true, amountPaid: '40000.00', taxDeposited: '4000.00' });
  });

  it('refuses text that is not an AIS', () => {
    expect(() => parseAisText('Form 16 Part B salary details')).toThrow(NotAisError);
    expect(() => parseAisText('')).toThrow(NotAisError);
  });

  it('warns when the financial year cannot be read', () => {
    const q = parseAisText(GOOD.replace('Financial Year 2025-26', 'Year'));
    expect(q.financialYear).toBeNull();
    expect(q.warnings.join(' ')).toMatch(/financial year/i);
  });

  it('keeps no profile details', () => {
    expect(JSON.stringify(p)).not.toContain('TEST USER');
  });
});
