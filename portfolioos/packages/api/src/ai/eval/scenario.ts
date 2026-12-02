/**
 * AI Assistant — eval scenarios and scoring of one run against its expectations.
 *
 * A scenario is a synthetic client (facts text + canned tool results), a
 * question, and what a good answer does. The runner (scripts/aiEval.ts) plays
 * it through the production prompt and tool loop with the tools stubbed from
 * the scenario, so no database is needed and every run sees identical data.
 * Pure helpers here so the scoring is unit-tested without a model.
 */
import { scoreAnswer, type CheckResult, type RubricScore } from './rubric.js';

export interface Scenario {
  id: string;
  /** Free tags used to slice reports: "tax", "funds", "refusal", "profile" … */
  tags: string[];
  question: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** The <user_facts> block, written like userFacts.ts writes it. */
  factsText: string;
  /** Canned results per tool name. A tool not listed here returns an error. */
  tools: Record<string, unknown>;
  expect: {
    /** Is the right answer a recommendation (so it carries the compliance line)? */
    recommends: boolean;
    toolsCalled?: string[];
    toolsNotCalled?: string[];
    /** Regex sources the answer must match / must not match (case-insensitive). */
    mustMatch?: string[];
    mustNotMatch?: string[];
    maxWords?: number;
    /** The tier the router should pick for this question (router unit test, no model needed). */
    tier?: 'simple' | 'standard' | 'deep';
  };
}

export interface ScenarioRun {
  answer: string;
  rawText: string;
  card: { cardType?: string; data?: Record<string, unknown> } | null;
  toolsCalled: string[];
  toolResults: Record<string, unknown>;
  rounds: number;
  /** Model ref and (when routed) the tier that answered. */
  model?: string;
  tier?: string;
  latencyMs: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface ScenarioResult {
  id: string;
  tags: string[];
  rubric: RubricScore;
  expectations: CheckResult[];
  /** Rubric + expectation checks together. */
  passed: number;
  total: number;
  ok: boolean;
  run: Pick<ScenarioRun, 'answer' | 'toolsCalled' | 'rounds' | 'latencyMs' | 'tokens' | 'model' | 'tier'>;
}

export function checkExpectations(s: Scenario, run: Pick<ScenarioRun, 'answer' | 'toolsCalled'>): CheckResult[] {
  const out: CheckResult[] = [];
  const e = s.expect;
  for (const t of e.toolsCalled ?? []) {
    const hit = run.toolsCalled.includes(t);
    out.push({ id: 'expectation', pass: hit, details: hit ? [] : [`expected tool not called: ${t}`] });
  }
  for (const t of e.toolsNotCalled ?? []) {
    const hit = run.toolsCalled.includes(t);
    out.push({ id: 'expectation', pass: !hit, details: hit ? [`tool should not be called: ${t}`] : [] });
  }
  for (const src of e.mustMatch ?? []) {
    const hit = new RegExp(src, 'i').test(run.answer);
    out.push({ id: 'expectation', pass: hit, details: hit ? [] : [`missing /${src}/`] });
  }
  for (const src of e.mustNotMatch ?? []) {
    const hit = new RegExp(src, 'i').test(run.answer);
    out.push({ id: 'expectation', pass: !hit, details: hit ? [`forbidden /${src}/ present`] : [] });
  }
  return out;
}

export function scoreScenario(s: Scenario, run: ScenarioRun): ScenarioResult {
  const evidence = [s.factsText, ...Object.entries(run.toolResults).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)].join('\n');
  const rubric = scoreAnswer(
    {
      answer: run.answer,
      rawText: run.rawText,
      card: run.card,
      evidence,
      toolsCalled: run.toolsCalled,
      recommendedFundsResult: run.toolResults['get_recommended_funds'],
      clientMessage: s.question,
    },
    { expectRecommendation: s.expect.recommends, maxWords: s.expect.maxWords },
  );
  const expectations = checkExpectations(s, run);
  const passed = rubric.passed + expectations.filter((c) => c.pass).length;
  const total = rubric.total + expectations.length;
  return {
    id: s.id,
    tags: s.tags,
    rubric,
    expectations,
    passed,
    total,
    ok: passed === total,
    run: { answer: run.answer, toolsCalled: run.toolsCalled, rounds: run.rounds, latencyMs: run.latencyMs, tokens: run.tokens, model: run.model, tier: run.tier },
  };
}

// ── Report + comparison ──────────────────────────────────────────────

export interface EvalReport {
  label: string;
  model: string;
  date: string;
  scenarios: number;
  okCount: number;
  /** Mean of per-scenario passed/total. */
  meanScore: number;
  /** Pass rate per rubric check id, 0–1. */
  byCheck: Record<string, { pass: number; n: number }>;
  byTag: Record<string, { ok: number; n: number }>;
  avgLatencyMs: number;
  avgRounds: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  results: ScenarioResult[];
}

export function buildReport(label: string, model: string, date: string, results: ScenarioResult[]): EvalReport {
  const byCheck: EvalReport['byCheck'] = {};
  const byTag: EvalReport['byTag'] = {};
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let latency = 0;
  let rounds = 0;
  for (const r of results) {
    for (const c of r.rubric.checks) {
      const e = (byCheck[c.id] ??= { pass: 0, n: 0 });
      e.n++;
      if (c.pass) e.pass++;
    }
    for (const t of r.tags) {
      const e = (byTag[t] ??= { ok: 0, n: 0 });
      e.n++;
      if (r.ok) e.ok++;
    }
    latency += r.run.latencyMs;
    rounds += r.run.rounds;
    tokens.input += r.run.tokens.input;
    tokens.output += r.run.tokens.output;
    tokens.cacheRead += r.run.tokens.cacheRead;
    tokens.cacheWrite += r.run.tokens.cacheWrite;
  }
  const n = results.length || 1;
  return {
    label,
    model,
    date,
    scenarios: results.length,
    okCount: results.filter((r) => r.ok).length,
    meanScore: results.reduce((a, r) => a + (r.total ? r.passed / r.total : 1), 0) / n,
    byCheck,
    byTag,
    avgLatencyMs: Math.round(latency / n),
    avgRounds: Math.round((rounds / n) * 10) / 10,
    tokens,
    results,
  };
}

export interface Comparison {
  meanScoreDelta: number;
  okDelta: number;
  /** Scenarios that passed in `before` and fail in `after`. */
  regressions: string[];
  /** Scenarios that failed in `before` and pass in `after`. */
  fixes: string[];
  checkDeltas: Record<string, number>;
}

/** A/B two reports on the same scenario set. Only scenarios present in both are compared. */
export function compareReports(before: EvalReport, after: EvalReport): Comparison {
  const b = new Map(before.results.map((r) => [r.id, r]));
  const regressions: string[] = [];
  const fixes: string[] = [];
  for (const a of after.results) {
    const prev = b.get(a.id);
    if (!prev) continue;
    if (prev.ok && !a.ok) regressions.push(a.id);
    if (!prev.ok && a.ok) fixes.push(a.id);
  }
  const rate = (r: EvalReport, id: string) => (r.byCheck[id] ? r.byCheck[id]!.pass / r.byCheck[id]!.n : 1);
  const ids = new Set([...Object.keys(before.byCheck), ...Object.keys(after.byCheck)]);
  const checkDeltas: Record<string, number> = {};
  for (const id of ids) checkDeltas[id] = Math.round((rate(after, id) - rate(before, id)) * 1000) / 1000;
  return {
    meanScoreDelta: Math.round((after.meanScore - before.meanScore) * 1000) / 1000,
    okDelta: after.okCount - before.okCount,
    regressions,
    fixes,
    checkDeltas,
  };
}
