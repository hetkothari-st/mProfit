import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));

const { guardAnswer } = await import('../../src/ai/guard.js');
const { parseResponseForCard } = await import('../../src/ai/claudeClient.js');
const { COMPLIANCE_LINE } = await import('../../src/ai/systemPrompt.js');

const run = (fullText: string, prompt: string, toolCalls: Array<{ name: string; input: unknown; ok: boolean; result: unknown }> = []) => {
  const { cleanText, card } = parseResponseForCard(fullText);
  return guardAnswer({ fullText, cleanText, card, prompt, toolCalls });
};

describe('runtime grounding guard', () => {
  it('passes an answer whose figures are all in what the model was shown', () => {
    const v = run('Your emergency fund is ₹2,40,000, about 6 months.', '<user_facts>Emergency fund: 2,40,000</user_facts>');
    expect(v.ok).toBe(true);
    expect(v.caution).toBeNull();
  });

  it('flags an invented figure and appends a caution', () => {
    const v = run('You will have ₹1.8 crore by 2040.', '<user_facts>Savings 5,00,000</user_facts>');
    expect(v.ok).toBe(false);
    expect(v.failed.map((f) => f.id)).toContain('figures-traceable');
    expect(v.caution).toMatch(/could not be matched/);
  });

  it('lets the client’s own figure be quoted back', () => {
    const v = run('On ₹80,000 a month, that is fine.', '<question>I earn ₹80,000 a month</question>');
    expect(v.ok).toBe(true);
  });

  it('accepts a figure that came from a tool result', () => {
    const v = run('The SIP needed is ₹12,500 a month.', '<question>sip?</question>', [
      { name: 'project_goal', input: {}, ok: true, result: { monthlySip: 12500 } },
    ]);
    expect(v.ok).toBe(true);
  });

  it('flags a fund the recommendation tool did not return', () => {
    const v = run('Consider Acme Flexi Cap Fund for this.', '<question>which fund</question>', [
      { name: 'get_recommended_funds', input: {}, ok: true, result: { funds: [{ name: 'Zeta Nifty 50 Index Fund' }] } },
    ]);
    expect(v.failed.map((f) => f.id)).toContain('fund-provenance');
  });

  it('flags a promise or forecast', () => {
    const v = run('This is a guaranteed winner and the market will rise.', '<question>q</question>');
    expect(v.ok).toBe(false);
    expect(v.caution).toMatch(/opinion, not a forecast/);
  });

  it('flags an invented figure on a card', () => {
    const text = 'Here is your goal.\n```json\n{"cardType":"goal","data":{"target":"₹9,99,99,999"}}\n```';
    const v = run(text, '<user_facts>Goal target 50,00,000</user_facts>');
    expect(v.failed.map((f) => f.id)).toContain('card-figures-traceable');
  });

  it('does not treat style problems as grounding failures', () => {
    const long = Array.from({ length: 600 }, () => 'word').join(' ');
    expect(run(long, '<question>q</question>').ok).toBe(true);
  });

  it('adds each caution once', () => {
    const v = run('₹7,77,777 and ₹8,88,888 are what you will have.', '<question>q</question>');
    expect((v.caution!.match(/could not be matched/g) ?? []).length).toBe(1);
  });

  describe('compliance line', () => {
    it('adds the line to a recommendation that lacks it', () => {
      const v = run('I would keep the SIP running and raise it by 10%.', '');
      expect(v.complianceAddendum).toContain(COMPLIANCE_LINE);
    });

    it('does not add it to a plain factual answer', () => {
      expect(run('Your emergency fund is 3 months of expenses.', '').complianceAddendum).toBeNull();
    });

    it('does not add it twice when the model wrote it', () => {
      expect(run(`I would keep the SIP running.

${COMPLIANCE_LINE}`, '').complianceAddendum).toBeNull();
    });

    it('counts the line when the model used a straight apostrophe', () => {
      const straight = COMPLIANCE_LINE.replace(/’/g, "'");
      expect(run(`I would keep the SIP running.

${straight}`, '').complianceAddendum).toBeNull();
    });
  });
});
