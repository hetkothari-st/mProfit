import { describe, it, expect } from 'vitest';
import { buildFeedbackScenarios, isReplayable, personaFrom } from '../../src/ai/eval/feedbackScenarios.js';
import type { Scenario } from '../../src/ai/eval/scenario.js';

const base: Scenario[] = [
  { id: 'a', tags: [], question: 'How much should I keep as emergency money?', factsText: 'FACTS', tools: { get_holdings: { h: 1 } }, expect: { recommends: false } },
  { id: 'b', tags: [], question: 'x', factsText: 'OTHER', tools: { get_holdings: { h: 2 }, get_goals: { g: 1 } }, expect: { recommends: false } },
];
const persona = personaFrom(base);
const item = (over: Partial<Parameters<typeof buildFeedbackScenarios>[0][number]> = {}) => ({
  rating: 'up' as const,
  intent: 'GENERAL',
  question: 'Should I worry about inflation eating my savings?',
  tools: [],
  guardFailed: [],
  ...over,
});

describe('feedback → scenarios', () => {
  it('keeps questions free of identifiers and large figures, drops the rest', () => {
    expect(isReplayable('Should I worry about inflation?')).toBe(true);
    expect(isReplayable('Why is account XXXX1234 low?')).toBe(false);
    expect(isReplayable('I earn 150000 a month, what now?')).toBe(false);
    expect(isReplayable('mail me at a@b.com about SIPs')).toBe(false);
    expect(isReplayable('hi')).toBe(false);
    expect(isReplayable('x'.repeat(300))).toBe(false);
  });

  it('runs against the synthetic persona, never client data', () => {
    const [s] = buildFeedbackScenarios([item({ tools: ['get_holdings', 'get_goals', 'not_a_tool'] })], persona);
    expect(s!.factsText).toBe('FACTS');
    expect(s!.tools).toEqual({ get_holdings: { h: 1 }, get_goals: { g: 1 } });
  });

  it('tags by rating and guard result; only well-rated answers pin their tools', () => {
    const [up, down] = buildFeedbackScenarios(
      [item({ tools: ['get_holdings'] }), item({ rating: 'down', question: 'Is gold a good hedge for me?', tools: ['get_holdings'], guardFailed: ['figures-traceable'] })],
      persona,
    );
    expect(up!.tags).toEqual(['feedback', 'client-up']);
    expect(up!.expect.toolsCalled).toEqual(['get_holdings']);
    expect(down!.tags).toEqual(['feedback', 'client-down', 'guard-failed']);
    expect(down!.expect.toolsCalled).toBeUndefined();
  });

  it('is deterministic and de-duplicates, including against existing scenarios', () => {
    const items = [item(), item({ question: '  should I WORRY about inflation eating my savings? ' }), item({ question: base[0]!.question })];
    const a = buildFeedbackScenarios(items, persona, base);
    expect(a).toHaveLength(1);
    expect(a[0]!.id).toMatch(/^fb-[0-9a-f]{8}$/);
    expect(buildFeedbackScenarios(items, persona, base)[0]!.id).toBe(a[0]!.id);
  });

  it('marks only rebalancing questions as recommendations', () => {
    expect(buildFeedbackScenarios([item({ intent: 'REBALANCE_ADVICE' })], persona)[0]!.expect.recommends).toBe(true);
    expect(buildFeedbackScenarios([item()], persona)[0]!.expect.recommends).toBe(false);
  });
});
