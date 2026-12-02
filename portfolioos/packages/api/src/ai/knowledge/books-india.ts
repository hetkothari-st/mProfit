/**
 * Indian investor books, as short own-words summaries of each author's
 * well-known themes. These are not quotations and not a reproduction of any
 * chapter; no licence to the books is assumed. Every entry names its book
 * and author so the adviser can credit them, and none states a rate, limit
 * or rule (current rules live in the law library).
 */
import type { KnowledgeEntry, KnowledgeSource } from './library.js';

const VALUE_BF: KnowledgeSource = { kind: 'BOOK', book: 'Value Investing and Behavioral Finance', author: 'Parag Parikh' };
const STOCKS_TO_RICHES: KnowledgeSource = { kind: 'BOOK', book: 'Stocks to Riches', author: 'Parag Parikh' };
const MF_HANDBOOK: KnowledgeSource = { kind: 'BOOK', book: 'The Indian Mutual Funds Handbook', author: 'Sundar Sankaran' };

export const BOOKS_INDIA: KnowledgeEntry[] = [
  // ── Parag Parikh, Value Investing and Behavioral Finance ───────────
  {
    id: 'parikh-mind-is-the-risk',
    title: 'The investor’s own mind is the biggest risk',
    principle:
      'Parikh argues that Indian investors lose more to their own reactions than to the market: fear in a fall, excitement in a rally, and the urge to follow the crowd. Naming these habits — overconfidence, herding, loss aversion, anchoring on the price paid — is the first step to not acting on them.',
    inPractice:
      'When a client wants to act on a headline, ask what has changed about the goal or the holding itself, not about the market’s mood.',
    source: VALUE_BF,
    topics: ['behaviour', 'risk'],
    keywords: ['behavioural finance', 'herding', 'overconfidence', 'loss aversion', 'anchoring', 'fear', 'greed', 'crowd', 'panic', 'fomo', 'parag parikh'],
  },
  {
    id: 'parikh-value-and-margin-of-safety',
    title: 'Pay less than the business is worth',
    principle:
      'Parikh follows the value-investing tradition: estimate what a business is worth from what it earns and owns, buy only when the price leaves a comfortable gap below that, and let the gap protect against errors. A falling price is a chance to look again, not by itself a reason to sell or to buy.',
    source: VALUE_BF,
    topics: ['valuation', 'behaviour'],
    keywords: ['value investing', 'margin of safety', 'intrinsic value', 'cheap stock', 'overvalued', 'valuation', 'price versus value'],
  },
  // ── Parag Parikh, Stocks to Riches ─────────────────────────────────
  {
    id: 'parikh-patience-and-process',
    title: 'Wealth builds slowly, through a repeatable process',
    principle:
      'In Stocks to Riches Parikh draws on decades on Dalal Street to say that lasting results come from a simple, repeatable process — good businesses, sensible price, long holding, small number of decisions — and from the temperament to stay with it through boom and bust, not from forecasts or fast trades.',
    inPractice:
      'Judge an investor by the process they follow and their patience over a full market cycle, not by the last year’s result.',
    source: STOCKS_TO_RICHES,
    topics: ['behaviour', 'compounding', 'market-timing'],
    keywords: ['patience', 'long term', 'process', 'dalal street', 'compounding', 'temperament', 'stock tips', 'get rich', 'timing the market', 'parag parikh'],
  },
  // ── Sundar Sankaran, The Indian Mutual Funds Handbook ──────────────
  {
    id: 'sankaran-know-what-you-own',
    title: 'Know what kind of scheme you are buying',
    principle:
      'Sankaran’s handbook treats choosing a scheme as three steps: understand how it is built and run (unit value, the manager’s mandate, the costs), understand its category and what that category can and cannot do, and only then compare like with like. The label does not tell an investor how risky a scheme is; what it contains does.',
    inPractice:
      'Before comparing two schemes, check they share a category and mandate; otherwise the comparison misleads.',
    source: MF_HANDBOOK,
    topics: ['mutual-funds', 'products'],
    keywords: ['fund mandate', 'mutual fund handbook', 'sundar sankaran'],
  },
  {
    id: 'sankaran-judge-funds-over-time',
    title: 'Judge a fund over several years against a fair yardstick',
    principle:
      'The handbook’s approach to fund evaluation is to look at returns over long periods and across market phases, against the fund’s own benchmark and peers, and to weigh them with costs and risk taken, rather than rank on one good year. A fund that tops the table in a rally may be the one that falls most in the next fall.',
    inPractice:
      'Look at rolling multi-year returns and the worst fall, not just the latest one-year figure.',
    source: MF_HANDBOOK,
    topics: ['mutual-funds', 'performance', 'risk'],
    keywords: ['fund performance', 'past returns', 'benchmark', 'peer comparison', 'rolling returns', 'top performing fund', 'best fund', 'one year return'],
  },
];
