import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));

const { toItem } = await import('../../scripts/aiFeedbackExport.js');

const row = (over: Record<string, unknown> = {}) => ({
  feedbackRating: -1,
  feedbackNote: 'wrong, my PAN ABCDE1234F was shown',
  feedbackAt: new Date('2026-12-03T05:00:00Z'),
  queryIntent: 'tax_drag',
  content: 'Your tax is about ₹12,000.',
  contextSnapshot: {
    advisor: {
      model: 'm1',
      toolsUsed: ['get_tax_estimate'],
      trace: { route: { tier: 'standard' }, guard: { failed: [{ id: 'figures-traceable' }] } },
    },
  },
  ...over,
});

describe('feedback export', () => {
  it('redacts identifiers in the question, answer and note', () => {
    const item = toItem(row(), 'my PAN is ABCDE1234F, how much tax');
    expect(item.question).not.toContain('ABCDE1234F');
    expect(item.note).not.toContain('ABCDE1234F');
  });

  it('carries the route, tools and failed grounding checks for the reviewer', () => {
    const item = toItem(row(), 'q');
    expect(item).toMatchObject({ rating: 'down', tier: 'standard', model: 'm1', tools: ['get_tax_estimate'], guardFailed: ['figures-traceable'] });
  });

  it('maps a helpful rating and tolerates a missing trace', () => {
    const item = toItem(row({ feedbackRating: 1, feedbackNote: null, contextSnapshot: null }), 'q');
    expect(item.rating).toBe('up');
    expect(item.note).toBeNull();
    expect(item.guardFailed).toEqual([]);
  });
});
