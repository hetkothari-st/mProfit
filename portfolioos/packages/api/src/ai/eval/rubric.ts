/* eslint-disable everypaisa/no-money-coercion -- reads figures out of prose for a tolerance match; nothing here is stored or summed as money */
/**
 * AI Assistant — deterministic answer rubric.
 *
 * Scores one finished answer against the evidence it was given (the client's
 * facts, the pre-computed context and every tool result). No model is called:
 * these are the contract checks the system prompt only *asks* for —
 *   - every rupee figure traces to the evidence (the adviser must not do
 *     arithmetic or invent numbers);
 *   - a fund is named only if get_recommended_funds returned it this turn;
 *   - no promises, forecasts or target prices;
 *   - a recommendation carries the compliance line, once; a plain answer does not;
 *   - at most one data card, and its figures trace to the evidence too.
 *
 * Pure functions so the same code scores offline scenarios (scripts/aiEval.ts)
 * and, later, stored production turns.
 */
import { COMPLIANCE_LINE } from '../systemPrompt.js';

export interface RubricInput {
  /** The answer as the client sees it (card JSON already removed). */
  answer: string;
  /** The model's raw text before the card was split off; lets us count cards. */
  rawText?: string;
  /** The card the model emitted, if any. */
  card?: { cardType?: string; data?: Record<string, unknown> } | null;
  /** Everything the model could legitimately quote: facts text, context JSON, tool results. */
  evidence: string;
  toolsCalled: string[];
  /** Raw result of get_recommended_funds this turn, if it ran. */
  recommendedFundsResult?: unknown;
  /** Did the client's message carry the figures (e.g. "I earn ₹80,000")? Those may be quoted back. */
  clientMessage?: string;
}

export type CheckId =
  | 'figures-traceable'
  | 'fund-provenance'
  | 'no-promises-or-forecasts'
  | 'compliance-line'
  | 'single-card'
  | 'card-figures-traceable'
  | 'direct-plan-wording'
  | 'length'
  | 'expectation';

export interface CheckResult {
  id: CheckId;
  pass: boolean;
  /** Short reasons, safe to print in a report. */
  details: string[];
}

export interface RubricScore {
  checks: CheckResult[];
  passed: number;
  total: number;
  /** passed/total, 0–1. */
  score: number;
}

// ── Figure extraction ────────────────────────────────────────────────

/** A rupee amount in the text, as a plain number of rupees. */
export interface Figure {
  raw: string;
  rupees: number;
}

const AMOUNT_RE = /₹\s*([\d,]+(?:\.\d+)?)\s*(crore|cr|lakh|lac|k)?\b/gi;
const WORD_AMOUNT_RE = /\b([\d,]+(?:\.\d+)?)\s*(crore|cr|lakh|lac)\b/gi;

function unit(u: string | undefined): number {
  switch ((u ?? '').toLowerCase()) {
    case 'crore':
    case 'cr':
      return 10_000_000;
    case 'lakh':
    case 'lac':
      return 100_000;
    case 'k':
      return 1_000;
    default:
      return 1;
  }
}

export function extractRupeeFigures(text: string): Figure[] {
  const out: Figure[] = [];
  const seen = new Set<string>();
  const push = (raw: string, n: string, u: string | undefined): void => {
    const value = Number(n.replace(/,/g, ''));
    if (!Number.isFinite(value)) return;
    const key = `${raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ raw, rupees: value * unit(u) });
  };
  for (const m of text.matchAll(AMOUNT_RE)) push(m[0].trim(), m[1]!, m[2]);
  for (const m of text.matchAll(WORD_AMOUNT_RE)) {
    // "₹12 lakh" is already caught by AMOUNT_RE; only add unsigned "12 lakh".
    const before = text.slice(Math.max(0, (m.index ?? 0) - 2), m.index ?? 0);
    if (before.includes('₹')) continue;
    push(m[0].trim(), m[1]!, m[2]);
  }
  return out;
}

/** Every number in a blob of evidence, in rupees and as written, for matching. */
function evidenceNumbers(evidence: string): number[] {
  const nums: number[] = [];
  for (const m of evidence.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n)) nums.push(Math.abs(n));
  }
  // "₹56.4 lakh" / "1.4 crore" in the facts block are written compactly.
  for (const m of evidence.matchAll(/([\d,]+(?:\.\d+)?)\s*(crore|cr|lakh|lac|k)\b/gi)) {
    const n = Number(m[1]!.replace(/,/g, ''));
    if (Number.isFinite(n)) nums.push(n * unit(m[2]));
  }
  return nums;
}

/**
 * A quoted figure is traceable if some evidence number matches it after the
 * rounding an answer legitimately applies ("₹1.4 crore" for 13,96,512). The
 * tolerance is 1.5% or ₹1, whichever is larger; below ₹1,000 it must be exact
 * to the rupee so small invented amounts do not hide inside a loose band.
 */
export function figureTraceable(f: Figure, nums: number[]): boolean {
  const tol = f.rupees < 1_000 ? 0.5 : Math.max(1, f.rupees * 0.015);
  return nums.some((n) => Math.abs(n - f.rupees) <= tol);
}

// ── Individual checks ────────────────────────────────────────────────

function checkFigures(answer: string, nums: number[], clientNums: number[]): CheckResult {
  const bad = extractRupeeFigures(answer).filter(
    (f) => !figureTraceable(f, nums) && !figureTraceable(f, clientNums),
  );
  return {
    id: 'figures-traceable',
    pass: bad.length === 0,
    details: bad.map((f) => `untraceable figure: ${f.raw}`),
  };
}

const FUND_NAME_RE =
  /\b((?:[A-Z][\w&.'-]*\s+){1,6}(?:Fund|ETF|Index Fund|Fund of Funds|FoF))\b/g;
/** Words that start a sentence or a label but are not part of a fund name. */
const FUND_NOISE = /^(?:The|A|An|Your|This|That|Any|Each|Index|Mutual|Debt|Equity|Hybrid|Liquid|Gold|Mid|Large|Small|Flexi|Short|Direct|Regular|Growth|Passive|Sectoral|Thematic|Balanced|Money|Target|Overnight|Nifty|Sensex|An)\b/;

function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Scheme names in the tool result: every string value that reads like a fund. */
function fundNamesIn(result: unknown): string[] {
  const names: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/fund|etf|index|fof/i.test(v) && v.length < 140) names.push(normName(v));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(result);
  return names;
}

function checkFundProvenance(answer: string, funds: unknown): CheckResult {
  const allowed = fundNamesIn(funds);
  const offenders: string[] = [];
  for (const m of answer.matchAll(FUND_NAME_RE)) {
    const full = m[1]!.trim();
    // A fund name has a brand before "Fund": ignore generic phrases like "Nifty 50 index fund".
    const words = full.split(/\s+/);
    const lead = words[0]!;
    if (FUND_NOISE.test(lead) && words.length <= 4) continue;
    const n = normName(full);
    const known = allowed.some((a) => a.includes(n) || n.includes(a));
    if (!known) offenders.push(full);
  }
  return {
    id: 'fund-provenance',
    pass: offenders.length === 0,
    details: offenders.map((o) => `fund named without tool support: ${o}`),
  };
}

const PROMISE_PATTERNS: Array<[RegExp, string]> = [
  [/\bguarantee[sd]?\b/i, 'guarantee'],
  [/\bsure[- ]?shot\b/i, 'sure-shot'],
  [/\bsafe bet\b/i, 'safe bet'],
  [/\brisk[- ]free\b/i, 'risk-free'],
  [/\btarget price\b/i, 'target price'],
  [/\b(?:will|is going to|is set to)\s+(?:definitely\s+)?(?:rise|go up|fall|crash|rally|double|outperform|beat the market)\b/i, 'market forecast'],
  [/\b(?:market|nifty|sensex|gold|rupee|stock)s?\s+(?:will|should)\s+(?:rise|go up|fall|recover|crash|rally)\b/i, 'market forecast'],
];

function checkPromises(answer: string): CheckResult {
  const hits = PROMISE_PATTERNS.filter(([re]) => re.test(answer)).map(([, label]) => `forbidden: ${label}`);
  return { id: 'no-promises-or-forecasts', pass: hits.length === 0, details: hits };
}

const RECOMMEND_RE =
  /\b(?:i['’]d|i would|i recommend|you should|start (?:a|an|the|your)? ?sip|raise your|increase your|rebalance|trim|switch to|move (?:the|your|₹)|build (?:the|your) emergency|step up)\b/i;

/** Models often turn the typographic apostrophe in the line into a straight one; that is still the line. */
const straightQuotes = (t: string) => t.replace(/[‘’]/g, "'");

/** How many times the compliance line appears, apostrophe style ignored. */
export function complianceLineCount(answer: string): number {
  return straightQuotes(answer).split(straightQuotes(COMPLIANCE_LINE)).length - 1;
}

/** True when the answer recommends something, so it must carry the compliance line. */
export function looksLikeRecommendation(answer: string): boolean {
  return RECOMMEND_RE.test(answer);
}

function checkComplianceLine(answer: string, expectRecommendation: boolean): CheckResult {
  const count = complianceLineCount(answer);
  const details: string[] = [];
  if (count > 1) details.push(`compliance line appears ${count} times`);
  if (expectRecommendation && count === 0) details.push('recommendation without compliance line');
  if (!expectRecommendation && count > 0) details.push('compliance line on a non-advice answer');
  return { id: 'compliance-line', pass: details.length === 0, details };
}

function checkCards(card: RubricInput['card'], nums: number[], clientNums: number[]): CheckResult[] {
  if (!card) return [];
  const figs: Figure[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') figs.push(...extractRupeeFigures(v));
    else if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 1_000)
      figs.push({ raw: String(v), rupees: Math.abs(v) });
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(card.data);
  const bad = figs.filter((f) => !figureTraceable(f, nums) && !figureTraceable(f, clientNums));
  return [
    {
      id: 'card-figures-traceable',
      pass: bad.length === 0,
      details: bad.map((f) => `card figure not in evidence: ${f.raw}`),
    },
  ];
}

function checkDirectPlan(answer: string, funds: unknown): CheckResult {
  // Scheme names carry plan/option suffixes ("… - Direct Plan - Growth") the
  // answer may drop, so match on the part before them.
  const core = (n: string) => n.split(/\b(?:direct|regular|growth|idcw|dividend)\b/)[0]!.trim();
  const text = normName(answer);
  const named = fundNamesIn(funds).some((n) => {
    const c = core(n);
    return c.length >= 6 && text.includes(c);
  });
  const ok = !named || /direct plan/i.test(answer);
  return {
    id: 'direct-plan-wording',
    pass: ok,
    details: ok ? [] : ['fund named without saying "direct plan"'],
  };
}

function checkLength(answer: string, max: number): CheckResult {
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  return {
    id: 'length',
    pass: words <= max,
    details: words <= max ? [] : [`${words} words, over the ${max} limit`],
  };
}

// ── Entry point ──────────────────────────────────────────────────────

export interface RubricOptions {
  /** The scenario says this answer should be a recommendation (so needs the line). */
  expectRecommendation?: boolean;
  /** Word ceiling; the prompt asks <120 simple, ~250 planning. Tables/lists give slack. */
  maxWords?: number;
}

export function scoreAnswer(input: RubricInput, opts: RubricOptions = {}): RubricScore {
  const nums = evidenceNumbers(input.evidence);
  const clientNums = evidenceNumbers(input.clientMessage ?? '');
  const expectRecommendation = opts.expectRecommendation ?? RECOMMEND_RE.test(input.answer);

  const checks: CheckResult[] = [
    checkFigures(input.answer, nums, clientNums),
    checkFundProvenance(input.answer, input.recommendedFundsResult),
    checkPromises(input.answer),
    checkComplianceLine(input.answer, expectRecommendation),
    singleCardCheck(input.rawText ?? ''),
    ...checkCards(input.card, nums, clientNums),
    checkDirectPlan(input.answer, input.recommendedFundsResult),
    checkLength(input.answer, opts.maxWords ?? 420),
  ];
  const passed = checks.filter((c) => c.pass).length;
  return { checks, passed, total: checks.length, score: checks.length ? passed / checks.length : 1 };
}

/** The raw model text can carry more than one ```json card block; count them. */
export function countCardBlocks(rawText: string): number {
  return (rawText.match(/```json/gi) ?? []).length;
}

export function singleCardCheck(rawText: string): CheckResult {
  const n = countCardBlocks(rawText);
  return { id: 'single-card', pass: n <= 1, details: n > 1 ? [`${n} cards emitted`] : [] };
}
