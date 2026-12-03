import { describe, it, expect } from 'vitest';
import { classifyQuery, QueryIntent } from '../../src/ai/queryClassifier.js';
import { decideTier } from '../../src/ai/llm/router.js';

const intent = (q: string) => classifyQuery(q).intent;
const tier = (q: string, extra: { historyLength?: number; noRiskProfile?: boolean } = {}) =>
  decideTier({ query: classifyQuery(q), historyLength: extra.historyLength ?? 0, noRiskProfile: extra.noRiskProfile });

describe('Hinglish intent classification', () => {
  const cases: Array<[string, QueryIntent]> = [
    ['agar main SIP 5000 se 10000 kar dun to kya hoga', QueryIntent.WHAT_IF],
    ['mera kitna return aaya is saal', QueryIntent.XIRR_QUERY],
    ['is fund par kitna return mila', QueryIntent.XIRR_QUERY],
    ['mujhe kitna tax lagega agar main ye shares bechun', QueryIntent.TAX_DRAG],
    ['टैक्स कितना लगेगा इस पर', QueryIntent.TAX_DRAG],
    ['mera bima kab renew karna hai', QueryIntent.INSURANCE],
    ['मेरा बीमा प्रीमियम कब देना है', QueryIntent.INSURANCE],
    ['mere upar karz kitna hai', QueryIntent.DEBT_ANALYSIS],
    ['मेरा कर्ज कितना बचा है', QueryIntent.DEBT_ANALYSIS],
    ['retirement ke liye kitna chahiye', QueryIntent.GOAL_PROJECTION],
    ['bacchon ki padhai ke liye paisa kab tak jama hoga', QueryIntent.GOAL_PROJECTION],
    ['रिटायरमेंट के लिए कितना चाहिए', QueryIntent.GOAL_PROJECTION],
    ['meri net worth kitni hai', QueryIntent.NET_WORTH_COMPARE],
    ['mera portfolio kaisa chal raha hai', QueryIntent.PORTFOLIO_HEALTH],
    ['mere shares dikhao', QueryIntent.HOLDING_DETAIL],
  ];
  for (const [q, want] of cases) {
    it(`"${q}" → ${want}`, () => expect(intent(q)).toBe(want));
  }

  it('reads "50 hazaar" and "2 lakh" as amounts', () => {
    expect(classifyQuery('main 50 hazaar invest karna chahta hu').amount).toBe(50_000);
    expect(classifyQuery('2 lakh lagana hai').amount).toBe(200_000);
  });

  it('does not change how English questions classify', () => {
    expect(intent('what is my XIRR on the Parag Parikh fund')).toBe(QueryIntent.XIRR_QUERY);
    expect(intent('show me my holdings')).toBe(QueryIntent.HOLDING_DETAIL);
    expect(intent('hello there')).toBe(QueryIntent.GENERAL);
    expect(intent('how is my portfolio doing')).toBe(QueryIntent.PORTFOLIO_HEALTH);
  });
});

describe('Hinglish routing: the questions that matter are never "simple"', () => {
  const notSimple: string[] = [
    'kya mujhe SIP band kar dena chahiye',
    'kaunsa fund lena chahiye mujhe',
    'kya main apne shares bech dun',
    'market gir raha hai mujhe dar lag raha hai',
    'मार्केट गिर रहा है, डर लग रहा है',
    'mera paisa doob gaya kya karun',
    'kya market upar jayega agle mahine',
    'क्या मार्केट बढ़ेगा',
    'retirement ke liye kitna paisa chahiye hoga',
    'bacchon ki padhai ke liye plan banao',
    'long term capital gain par tax kitna lagega',
    'मुझे क्या करना चाहिए',
  ];
  for (const q of notSimple) {
    it(`"${q}" is not simple`, () => expect(tier(q).tier).not.toBe('simple'));
  }

  it('marks Hinglish advice and fear as advice-bearing, so only approved models answer', () => {
    expect(tier('kya mujhe SIP band kar dena chahiye').adviceLikely).toBe(true);
    expect(tier('market gir raha hai mujhe dar lag raha hai').adviceLikely).toBe(true);
    expect(tier('kya market upar jayega agle mahine').adviceLikely).toBe(true);
  });

  it('sends a Hinglish goal plus an amount to the deep tier', () => {
    expect(tier('retirement ke liye 50000 hazaar mahine mein kya karun').tier).toBe('deep');
  });

  it('lets a plain Hinglish definition question stay simple', () => {
    expect(tier('SIP kya hota hai').tier).toBe('simple');
    expect(tier('एसआईपी क्या होता है').tier).toBe('simple');
  });

  it('does not push ordinary English lookups out of simple', () => {
    expect(tier('what is my XIRR').tier).toBe('simple');
    expect(tier('what is a mutual fund').tier).toBe('simple');
  });
});
