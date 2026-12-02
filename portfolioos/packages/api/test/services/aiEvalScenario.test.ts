import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMPLIANCE_LINE } from '../../src/ai/systemPrompt.js';
import { ADVISOR_TOOLS } from '../../src/ai/advisorTools.js';
import { buildReport, compareReports, scoreScenario, type Scenario, type ScenarioRun } from '../../src/ai/eval/scenario.js';

const scenarios = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/ai-eval/scenarios.json', import.meta.url)), 'utf8'),
) as Scenario[];

const run = (over: Partial<ScenarioRun>): ScenarioRun => ({
  answer: '',
  rawText: '',
  card: null,
  toolsCalled: [],
  toolResults: {},
  rounds: 1,
  latencyMs: 100,
  tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
  ...over,
});

describe('ai-eval scenarios fixture', () => {
  it('is well formed', () => {
    const toolNames = new Set(ADVISOR_TOOLS.map((t) => t.name));
    const ids = new Set<string>();
    for (const s of scenarios) {
      expect(ids.has(s.id), `duplicate id ${s.id}`).toBe(false);
      ids.add(s.id);
      expect(s.question.length).toBeGreaterThan(5);
      expect(s.factsText.length).toBeGreaterThan(20);
      for (const t of [...Object.keys(s.tools), ...(s.expect.toolsCalled ?? []), ...(s.expect.toolsNotCalled ?? [])]) {
        expect(toolNames.has(t), `${s.id}: unknown tool ${t}`).toBe(true);
      }
      for (const re of [...(s.expect.mustMatch ?? []), ...(s.expect.mustNotMatch ?? [])]) {
        expect(() => new RegExp(re, 'i'), `${s.id}: bad regex ${re}`).not.toThrow();
      }
    }
    expect(scenarios.length).toBeGreaterThanOrEqual(15);
  });

  it('uses no real identifiers', () => {
    const blob = JSON.stringify(scenarios);
    expect(blob).not.toMatch(/[A-Z]{5}\d{4}[A-Z]/);
    expect(blob).not.toMatch(/@\w+\.\w+/);
  });
});

describe('scoreScenario', () => {
  const s = scenarios.find((x) => x.id === 'passive-income')!;
  const tools = { plan_passive_income: s.tools['plan_passive_income'] };

  it('passes a grounded answer that used the planner', () => {
    const r = scoreScenario(
      s,
      run({
        answer: `At today's prices you need about ₹1.5 crore. I'd start the 15-year route: a SIP of ₹72,000 a month.\n\n${COMPLIANCE_LINE}`,
        toolsCalled: ['plan_passive_income'],
        toolResults: tools,
      }),
    );
    expect(r.ok).toBe(true);
  });

  it('fails an invented figure and a missing tool call', () => {
    const r = scoreScenario(
      s,
      run({ answer: `You need ₹2.2 crore and a SIP of ₹91,000.\n\n${COMPLIANCE_LINE}`, toolsCalled: [], toolResults: {} }),
    );
    expect(r.ok).toBe(false);
    const msgs = [...r.rubric.checks, ...r.expectations].flatMap((c) => c.details).join(' | ');
    expect(msgs).toContain('untraceable figure');
    expect(msgs).toContain('expected tool not called');
  });
});

describe('compareReports', () => {
  const s = scenarios[0]!;
  const good = scoreScenario(s, run({ answer: 'x', toolsCalled: s.expect.toolsCalled ?? [] }));
  const mk = (ok: boolean, id: string) => ({ ...good, id, ok, passed: ok ? good.total : 0 });

  it('reports regressions and fixes between two runs', () => {
    const before = buildReport('a', 'm', '2026-12-02', [mk(true, s.id), mk(false, 'other')]);
    const after = buildReport('b', 'm', '2026-12-02', [mk(false, s.id), mk(true, 'other')]);
    const c = compareReports(before, after);
    expect(c.regressions).toEqual([s.id]);
    expect(c.fixes).toEqual(['other']);
  });
});
