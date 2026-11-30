/**
 * Annual Information Statement (AIS) text parser.
 *
 * VERIFICATION STATUS: written from the published layout of the AIS (Parts
 * B1 TDS/TCS, B2 SFT, B3 tax payments, B4 demand/refund) WITHOUT a real file
 * to test against — the income-tax portal gives the PDF only to the taxpayer.
 * So this parser is defensive by construction:
 *
 *  - it never invents a figure: a row is mapped to named amounts only when
 *    the number of amounts in the row equals the number of amount columns the
 *    section's header names; otherwise the row is kept, flagged `mapped:false`
 *    with its raw text, and counted in `unmappedRows`;
 *  - a section it cannot find is reported `NOT_FOUND`, never "empty";
 *  - SFT amounts (B2) are transaction signals, never taxable income, and are
 *    never reconciled as such;
 *  - the version is stamped on every import so a change in the portal's
 *    layout can be fixed and past imports re-read.
 *
 * Pure: text in, structure out. No PII is kept (profile section is skipped).
 */

import { Decimal } from '@everypaisa/shared';

export const AIS_PARSER_VERSION = 'ais.pdf.v1';

export type AisCategory = 'INTEREST' | 'DIVIDEND' | 'SALARY' | 'RENT' | 'PROFESSIONAL' | 'PROPERTY' | 'OTHER';

export interface AisTdsRow {
  code: string;
  category: AisCategory;
  /** Deductor name, as printed, when found. */
  source: string | null;
  tan: string | null;
  /** True when named amounts could be assigned with certainty. */
  mapped: boolean;
  amountPaid: string | null;
  taxDeducted: string | null;
  taxDeposited: string | null;
  inactive: boolean;
  /** The row's text as read, trimmed, for the CA to check against the PDF. */
  raw: string;
}

export interface AisSftRow {
  code: string;
  source: string | null;
  /** Amounts as printed, in order. Signals only. */
  amounts: string[];
  raw: string;
}

export type SectionStatus = 'PARSED' | 'EMPTY' | 'NOT_FOUND';

export interface AisParsed {
  parserVersion: string;
  financialYear: string | null;
  sections: Record<'B1' | 'B2' | 'B3' | 'B4', SectionStatus>;
  tds: AisTdsRow[];
  sft: AisSftRow[];
  /** Part B3 / B4 lines, uninterpreted. */
  taxPayments: string[];
  demandRefund: string[];
  unmappedRows: number;
  warnings: string[];
}

export class NotAisError extends Error {
  constructor() {
    super('This does not look like an Annual Information Statement (AIS) PDF from the income-tax portal.');
    this.name = 'NotAisError';
  }
}

// ── helpers ──────────────────────────────────────────────────────────

const CODE = /\b(TDS|TCS|SFT)\s?-\s?\d{2,3}[A-Z]{0,3}(?:\s?\([^)\n]{1,12}\))*(?:\s?\[[^\]\n]{1,40}\])?/gi;
const TAN = /\b[A-Z]{4}\d{5}[A-Z]\b/;
// Dates are not amounts.
const DATE = /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b|\b\d{1,2}[- ](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[- ,]+\d{2,4}\b/gi;
// 1,23,456.78  |  123456.78  |  500
const AMOUNT = /(?<![\w.,])\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?(?![\w,])|(?<![\w.,])\d+(?:\.\d{1,2})?(?![\w,])/g;

/** Amounts in a snippet, as plain decimal strings. */
export function extractAmounts(snippet: string): string[] {
  const cleaned = snippet.replace(DATE, ' ').replace(CODE, ' ').replace(new RegExp(TAN.source, 'g'), ' ');
  return (cleaned.match(AMOUNT) ?? []).map((a) => new Decimal(a.replace(/,/g, '')).toFixed(2));
}

function squash(s: string): string {
  return s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
}

export function classify(code: string, text: string): AisCategory {
  const c = code.toUpperCase().replace(/\s/g, '');
  const t = text.toLowerCase();
  if (/\binterest\b/.test(t)) return 'INTEREST';
  if (/\bdividend/.test(t) || /-194$/.test(c)) return 'DIVIDEND';
  if (/\bsalary\b/.test(t) || /-192$/.test(c)) return 'SALARY';
  if (/immovable|sale of property/.test(t) || /-194IA$/.test(c)) return 'PROPERTY';
  if (/\brent\b/.test(t) || /-194I$/.test(c)) return 'RENT';
  if (/professional|technical|\bfees\b|commission|contract/.test(t) || /-194[JCHM]$/.test(c)) return 'PROFESSIONAL';
  return 'OTHER';
}

/** Which amount columns the section header names, in the order they appear. */
function columnsOf(section: string): Array<'paid' | 'deducted' | 'deposited'> {
  const found: Array<{ k: 'paid' | 'deducted' | 'deposited'; at: number }> = [];
  const probes: Array<[RegExp, 'paid' | 'deducted' | 'deposited']> = [
    [/amount\s+paid\s*\/?\s*credited|amount\s+credited|amount\s+paid/i, 'paid'],
    [/tax\s+deducted|tds\s+deducted|tax\s+collected/i, 'deducted'],
    [/tax\s+deposited|tds\s+deposited|tax\s+remitted/i, 'deposited'],
  ];
  for (const [re, k] of probes) {
    const m = re.exec(section);
    if (m) found.push({ k, at: m.index });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.k);
}

function splitParts(text: string): Record<'B1' | 'B2' | 'B3' | 'B4', string | null> {
  const marks: Array<{ part: 'B1' | 'B2' | 'B3' | 'B4'; at: number }> = [];
  for (const part of ['B1', 'B2', 'B3', 'B4'] as const) {
    // "Part B1", "PART-B1", "Part B1:". The last occurrence that is followed by
    // content wins over a table-of-contents mention.
    const re = new RegExp(`part\\s*-?\\s*${part}\\b`, 'gi');
    const hits = [...text.matchAll(re)].map((m) => m.index!);
    if (hits.length) marks.push({ part, at: hits[hits.length > 1 ? hits.length - 1 : 0]! });
  }
  marks.sort((a, b) => a.at - b.at);
  const out = { B1: null, B2: null, B3: null, B4: null } as Record<'B1' | 'B2' | 'B3' | 'B4', string | null>;
  marks.forEach((m, i) => {
    out[m.part] = text.slice(m.at, marks[i + 1]?.at ?? text.length);
  });
  return out;
}

/** Records are the stretches of text between info-code tokens. */
function records(section: string): Array<{ code: string; body: string }> {
  const hits = [...section.matchAll(CODE)];
  return hits.map((h, i) => ({
    code: h[0].replace(/\s+/g, '').toUpperCase(),
    body: section.slice(h.index! + h[0].length, hits[i + 1]?.index ?? section.length),
  }));
}

/**
 * The next row's serial number trails this row's text. Drop it only when it is
 * exactly the serial that row should carry (this row's position + 1) and the
 * count then fits; any other mismatch leaves the row unmapped, never guessed.
 */
function dropNextSerial(body: string, nums: string[], nextSerial: number | null): string[] {
  if (nextSerial === null) return nums;
  const tokens = body.replace(DATE, ' ').match(AMOUNT) ?? [];
  const last = tokens[tokens.length - 1];
  if (last !== undefined && last === String(nextSerial) && nums.length > 0) return nums.slice(0, -1);
  return nums;
}

// ── main ─────────────────────────────────────────────────────────────

export function parseAisText(raw: string): AisParsed {
  const text = raw.replace(/\r/g, '');
  if (!/annual\s+information\s+statement|\bAIS\b/i.test(text) || !/part\s*-?\s*B1/i.test(text)) throw new NotAisError();

  const warnings: string[] = [];
  const fyMatch = /financial\s+year\s*[:-]?\s*(\d{4})\s*-\s*(\d{2,4})/i.exec(text);
  let financialYear: string | null = null;
  if (fyMatch) {
    const y = Number.parseInt(fyMatch[1]!, 10);
    const end = fyMatch[2]!.length === 4 ? Number.parseInt(fyMatch[2]!, 10) : Number.parseInt(String(y).slice(0, 2) + fyMatch[2], 10);
    if (end === y + 1) financialYear = `${y}-${String(end).slice(2)}`;
  }
  if (!financialYear) warnings.push('Could not read the financial year from the statement; choose it yourself before reconciling.');

  const parts = splitParts(text);
  const sections = {} as AisParsed['sections'];
  let unmappedRows = 0;

  // B1 — TDS / TCS
  const tds: AisTdsRow[] = [];
  if (parts.B1 === null) sections.B1 = 'NOT_FOUND';
  else {
    const cols = columnsOf(parts.B1);
    const b1 = records(parts.B1).filter((r) => /^(TDS|TCS)/.test(r.code));
    for (const [i, r] of b1.entries()) {
      const body = squash(r.body);
      const tan = TAN.exec(r.body)?.[0] ?? null;
      const source = tan ? (/((?:[A-Z0-9&.,'-]+ ){0,6}[A-Z0-9&.,'-]+)\s*\(\s*[A-Z]{4}\d{5}[A-Z]\s*\)/.exec(body)?.[1]?.trim() ?? null) : null;
      let nums = extractAmounts(r.body);
      nums = dropNextSerial(r.body, nums, i < b1.length - 1 ? i + 2 : null);
      const mapped = cols.length > 0 && nums.length === cols.length;
      const row: AisTdsRow = {
        code: r.code,
        category: classify(r.code, body),
        source,
        tan,
        mapped,
        amountPaid: null,
        taxDeducted: null,
        taxDeposited: null,
        inactive: /\binactive\b/i.test(body),
        raw: body.slice(0, 400),
      };
      if (mapped) {
        cols.forEach((c, i) => {
          if (c === 'paid') row.amountPaid = nums[i]!;
          if (c === 'deducted') row.taxDeducted = nums[i]!;
          if (c === 'deposited') row.taxDeposited = nums[i]!;
        });
      } else unmappedRows += 1;
      tds.push(row);
    }
    sections.B1 = tds.length ? 'PARSED' : 'EMPTY';
    if (!tds.length) warnings.push('Part B1 was found but no TDS/TCS rows could be read from it.');
    if (tds.length && cols.length === 0) warnings.push('Part B1 amount columns could not be identified, so no amounts were assigned. Check the PDF.');
  }

  // B2 — SFT
  const sft: AisSftRow[] = [];
  if (parts.B2 === null) sections.B2 = 'NOT_FOUND';
  else {
    for (const r of records(parts.B2).filter((r) => r.code.startsWith('SFT'))) {
      const body = squash(r.body);
      sft.push({
        code: r.code,
        source: /((?:[A-Z0-9&.,'-]+ ){0,6}[A-Z0-9&.,'-]+)\s*\(\s*[A-Z0-9]{8,12}\s*\)/.exec(body)?.[1]?.trim() ?? null,
        amounts: extractAmounts(r.body),
        raw: body.slice(0, 400),
      });
    }
    sections.B2 = sft.length ? 'PARSED' : 'EMPTY';
  }

  const lines = (s: string | null): string[] =>
    (s ?? '')
      .split('\n')
      .map((l) => squash(l))
      .filter((l) => l.length > 3 && !/^part\s*-?\s*b\d/i.test(l))
      .slice(0, 200)
      .map((l) => l.slice(0, 300));

  const taxPayments = lines(parts.B3);
  const demandRefund = lines(parts.B4);
  sections.B3 = parts.B3 === null ? 'NOT_FOUND' : taxPayments.length > 1 ? 'PARSED' : 'EMPTY';
  sections.B4 = parts.B4 === null ? 'NOT_FOUND' : demandRefund.length > 1 ? 'PARSED' : 'EMPTY';

  if (unmappedRows > 0) warnings.push(`${unmappedRows} TDS/TCS row(s) could not be read with certainty and are left out of the totals. Check them against the PDF.`);

  return { parserVersion: AIS_PARSER_VERSION, financialYear, sections, tds, sft, taxPayments, demandRefund, unmappedRows, warnings };
}
