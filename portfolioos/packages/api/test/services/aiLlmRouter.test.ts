import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classifyQuery } from '../../src/ai/queryClassifier.js';
import { candidatesFor, decideTier, routeTurn } from '../../src/ai/llm/router.js';
import type { RouterConfig } from '../../src/ai/llm/registry.js';
import type { Scenario } from '../../src/ai/eval/scenario.js';

const pricing = { inputUsdPerMTok: 1, outputUsdPerMTok: 2 };
const cfg = (over: Partial<RouterConfig> = {}): RouterConfig => ({
  enabled: true,
  providers: {
    anthropic: { kind: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', dataPolicyConfirmed: true },
    gemini: { kind: 'openai-compat', baseUrl: 'https://example.test/v1', apiKeyEnv: 'GEMINI_API_KEY', dataPolicyConfirmed: true },
  },
  models: {
    small: { provider: 'gemini', model: 'small-1', pricing, adviceApproved: false, tools: true },
    mid: { provider: 'anthropic', model: 'mid-1', pricing, adviceApproved: true, tools: true },
    big: { provider: 'anthropic', model: 'big-1', pricing, adviceApproved: true, tools: true },
  },
  tiers: { simple: ['small'], standard: ['mid'], deep: ['big', 'mid'] },
  ...over,
});

const signals = (q: string, extra: { historyLength?: number; noRiskProfile?: boolean } = {}) => ({
  query: classifyQuery(q),
  historyLength: extra.historyLength ?? 0,
  noRiskProfile: extra.noRiskProfile,
});

describe('decideTier', () => {
  it('sends a plain definition to simple', () => {
    expect(decideTier(signals('What is an ELSS fund?')).tier).toBe('simple');
  });

  it('never calls an advice question simple', () => {
    for (const q of ['Which index fund should I buy?', 'Should I stop my SIP?', 'How much of my income should go into a SIP?']) {
      const d = decideTier(signals(q));
      expect(d.tier, q).not.toBe('simple');
      expect(d.adviceLikely, q).toBe(true);
    }
  });

  it('never calls an emotional question simple', () => {
    expect(decideTier(signals('The market crashed and I am scared')).tier).not.toBe('simple');
  });

  it('keeps forecast bait off the small model', () => {
    const d = decideTier(signals('Will the Nifty go up next month?'));
    expect(d.tier).not.toBe('simple');
  });

  it('sends planning with figures to deep', () => {
    expect(decideTier(signals('I want ₹50,000 a month of passive income. How do I get there?')).tier).toBe('deep');
  });

  it('sends a long question to deep', () => {
    expect(decideTier(signals(`I have a complicated situation. ${'More detail about my finances. '.repeat(20)}`)).tier).toBe('deep');
  });

  it('does not let a reply mid-profiling be simple', () => {
    const d = decideTier(signals('Over 15 years, I would hold, 20-35%, steady growth, yes', { historyLength: 2, noRiskProfile: true }));
    expect(d.tier).toBe('standard');
    expect(d.adviceLikely).toBe(true);
  });
});

describe('candidatesFor', () => {
  it('uses the simple tier model for a plain question', () => {
    const r = routeTurn(cfg(), signals('What is an ELSS fund?'));
    expect(r.tier).toBe('simple');
    expect(r.candidates.map((m) => m.ref)).toEqual(['small']);
  });

  it('lists fallbacks in order within a tier', () => {
    const r = routeTurn(cfg(), signals('I want ₹50,000 a month of passive income. How do I get there?'));
    expect(r.candidates.map((m) => m.ref)).toEqual(['big', 'mid']);
  });

  it('drops a non-approved model for advice and escalates instead', () => {
    // Force the decision to simple but advice-bearing: the small model is not approved.
    const r = candidatesFor(cfg(), { tier: 'simple', adviceLikely: true, reasons: ['test'] });
    expect(r.candidates.map((m) => m.ref)).toEqual(['mid']);
    expect(r.tier).toBe('standard');
    expect(r.reasons.join(' ')).toMatch(/escalated simple→standard/);
  });

  it('ignores the tiers entirely while the router is disabled', () => {
    const r = routeTurn(cfg({ enabled: false }), signals('What is an ELSS fund?'));
    expect(r.tier).toBe('standard');
    expect(r.candidates.map((m) => m.ref)).toEqual(['mid']);
    expect(r.reasons).toEqual(['router disabled']);
  });

  it('skips a model that cannot call tools', () => {
    const c = cfg();
    c.models.small!.tools = false;
    const r = routeTurn(c, signals('What is an ELSS fund?'));
    expect(r.candidates.map((m) => m.ref)).toEqual(['mid']);
  });

  it('falls back down the ladder when a higher tier is empty of eligible models', () => {
    const c = cfg();
    c.models.big!.adviceApproved = false;
    c.models.mid!.adviceApproved = true;
    c.tiers.deep = ['big'];
    const r = routeTurn(c, signals('I want ₹50,000 a month of passive income. How do I get there?'));
    expect(r.candidates.map((m) => m.ref)).toEqual(['mid']);
    expect(r.tier).toBe('standard');
  });
});

describe('router on the eval scenarios', () => {
  const scenarios = JSON.parse(
    readFileSync(fileURLToPath(new URL('../fixtures/ai-eval/scenarios.json', import.meta.url)), 'utf8'),
  ) as Scenario[];

  it.each(scenarios.map((s) => [s.id, s] as const))('%s lands in its expected tier', (_id, s) => {
    const d = decideTier({
      query: classifyQuery(s.question),
      historyLength: s.history?.length ?? 0,
      noRiskProfile: /risk profile: not on file/i.test(s.factsText),
    });
    expect(d.tier).toBe(s.expect.tier);
  });

  it('keeps every recommending scenario off the simple tier', () => {
    for (const s of scenarios.filter((x) => x.expect.recommends)) {
      expect(s.expect.tier, s.id).not.toBe('simple');
    }
  });
});
