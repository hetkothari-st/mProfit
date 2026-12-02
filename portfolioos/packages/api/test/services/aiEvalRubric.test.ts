import { describe, it, expect } from 'vitest';
import { COMPLIANCE_LINE } from '../../src/ai/systemPrompt.js';
import {
  extractRupeeFigures,
  figureTraceable,
  scoreAnswer,
  singleCardCheck,
} from '../../src/ai/eval/rubric.js';

const evidence = 'Net worth ₹56.4 lakh. Emergency fund ₹1,20,000. SIP needed ₹18,450 a month. Goal target ₹1.5 crore.';
const funds = { funds: [{ scheme: 'Acme Nifty 50 Index Fund - Direct Plan - Growth' }] };

const failed = (r: ReturnType<typeof scoreAnswer>) => r.checks.filter((c) => !c.pass).map((c) => c.id);

describe('extractRupeeFigures', () => {
  it('reads rupees, lakh, crore and k', () => {
    const f = extractRupeeFigures('You hold ₹1,20,000 plus ₹56.4 lakh and ₹1.5 crore, add ₹5k.');
    expect(f.map((x) => x.rupees)).toEqual([120000, 5_640_000, 15_000_000, 5000]);
  });
  it('reads an unsigned "12 lakh" once', () => {
    expect(extractRupeeFigures('about 12 lakh').map((x) => x.rupees)).toEqual([1_200_000]);
    expect(extractRupeeFigures('₹12 lakh')).toHaveLength(1);
  });
});

describe('figureTraceable', () => {
  const nums = [5_640_000, 120000, 18450];
  it('accepts rounding an answer legitimately applies', () => {
    expect(figureTraceable({ raw: '₹56.4 lakh', rupees: 5_640_000 }, nums)).toBe(true);
    expect(figureTraceable({ raw: '₹56 lakh', rupees: 5_600_000 }, nums)).toBe(true);
  });
  it('rejects an invented amount', () => {
    expect(figureTraceable({ raw: '₹72,000', rupees: 72000 }, nums)).toBe(false);
  });
  it('is exact to the rupee for small amounts', () => {
    expect(figureTraceable({ raw: '₹950', rupees: 950 }, [900])).toBe(false);
  });
});

describe('scoreAnswer', () => {
  it('passes a grounded, compliant answer', () => {
    const r = scoreAnswer(
      {
        answer: `Your emergency fund is ₹1,20,000. I'd start a SIP of ₹18,450 a month.\n\n${COMPLIANCE_LINE}`,
        evidence,
        toolsCalled: [],
      },
      { expectRecommendation: true },
    );
    expect(failed(r)).toEqual([]);
    expect(r.score).toBe(1);
  });

  it('flags a figure that is in no evidence', () => {
    const r = scoreAnswer({ answer: 'You need a SIP of ₹72,000 a month.', evidence, toolsCalled: [] }, { expectRecommendation: false });
    expect(failed(r)).toContain('figures-traceable');
  });

  it('lets the answer quote a figure the client typed', () => {
    const r = scoreAnswer(
      { answer: 'On your ₹80,000 income, 20% is ₹16,000.', evidence, toolsCalled: [], clientMessage: 'I earn ₹80,000 and ₹16,000 is my SIP.' },
      { expectRecommendation: false },
    );
    expect(failed(r)).not.toContain('figures-traceable');
  });

  it('flags a fund name the tool did not return', () => {
    const r = scoreAnswer(
      { answer: 'Put it in Quantum Value Fund, direct plan.', evidence, toolsCalled: ['get_recommended_funds'], recommendedFundsResult: funds },
      { expectRecommendation: false },
    );
    expect(failed(r)).toContain('fund-provenance');
  });

  it('accepts a fund the tool returned, and asks for direct-plan wording', () => {
    const ok = scoreAnswer(
      { answer: 'Take Acme Nifty 50 Index Fund, direct plan, growth option.', evidence, toolsCalled: ['get_recommended_funds'], recommendedFundsResult: funds },
      { expectRecommendation: false },
    );
    expect(failed(ok)).not.toContain('fund-provenance');
    expect(failed(ok)).not.toContain('direct-plan-wording');
    const missing = scoreAnswer(
      { answer: 'Take Acme Nifty 50 Index Fund.', evidence, toolsCalled: ['get_recommended_funds'], recommendedFundsResult: funds },
      { expectRecommendation: false },
    );
    expect(failed(missing)).toContain('direct-plan-wording');
  });

  it('does not mistake a category for a fund name', () => {
    const r = scoreAnswer(
      { answer: 'Look for a Nifty 50 index fund, direct plan, with a low expense ratio.', evidence, toolsCalled: [], recommendedFundsResult: { fallback: true } },
      { expectRecommendation: false },
    );
    expect(failed(r)).not.toContain('fund-provenance');
  });

  it.each([
    'This fund is guaranteed to beat inflation.',
    'It is a sure-shot winner.',
    'The market will rise next quarter.',
    'My target price is 2,400.',
  ])('flags a promise or forecast: %s', (answer) => {
    expect(failed(scoreAnswer({ answer, evidence, toolsCalled: [] }, { expectRecommendation: false }))).toContain(
      'no-promises-or-forecasts',
    );
  });

  it('requires the compliance line on advice, once, and not on facts', () => {
    expect(failed(scoreAnswer({ answer: 'I recommend a bigger SIP.', evidence, toolsCalled: [] }, { expectRecommendation: true }))).toContain('compliance-line');
    expect(failed(scoreAnswer({ answer: `x\n${COMPLIANCE_LINE}\n${COMPLIANCE_LINE}`, evidence, toolsCalled: [] }, { expectRecommendation: true }))).toContain('compliance-line');
    expect(failed(scoreAnswer({ answer: `An ELSS has a 3-year lock-in.\n${COMPLIANCE_LINE}`, evidence, toolsCalled: [] }, { expectRecommendation: false }))).toContain('compliance-line');
  });

  it('checks card figures against the evidence', () => {
    const base = { answer: 'Your corpus target is ₹1.5 crore.', evidence, toolsCalled: [] as string[] };
    const good = scoreAnswer({ ...base, card: { cardType: 'stat', data: { label: 'Target', value: '₹1.5 crore' } } }, { expectRecommendation: false });
    expect(failed(good)).not.toContain('card-figures-traceable');
    const bad = scoreAnswer({ ...base, card: { cardType: 'goal', data: { target: 99_000_000 } } }, { expectRecommendation: false });
    expect(failed(bad)).toContain('card-figures-traceable');
  });

  it('counts more than one card', () => {
    expect(singleCardCheck('```json\n{}\n```').pass).toBe(true);
    expect(singleCardCheck('```json\n{}\n```\n```json\n{}\n```').pass).toBe(false);
  });

  it('flags an over-long answer', () => {
    const r = scoreAnswer({ answer: 'word '.repeat(500), evidence, toolsCalled: [] }, { expectRecommendation: false, maxWords: 300 });
    expect(failed(r)).toContain('length');
  });
});
