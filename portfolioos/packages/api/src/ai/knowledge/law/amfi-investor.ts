/**
 * Mutual fund investor mechanics from AMFI and SEBI investor material, in our
 * own words: riskometer, direct vs regular plans, SIP/STP/SWP, KYC and
 * nomination. Product-rule detail (expense caps, exit load, categories) lives
 * in sebi-mf.ts.
 */
import type { KnowledgeEntry } from '../library.js';

const sebi = (ref: string, date: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'AMFI and SEBI investor education material on mutual funds',
  ref,
  date,
});

export const AMFI_INVESTOR: KnowledgeEntry[] = [
  {
    id: 'amfi-riskometer',
    title: 'The riskometer has six levels and is updated',
    principle:
      'Every mutual fund scheme shows a riskometer with six levels — low, low to moderate, moderate, moderately high, high and very high — worked out from the risk of the securities it holds. Fund houses re-assess it each month and publish changes, and the benchmark has its own riskometer for comparison. Debt schemes also carry a potential-risk-class grid that pairs credit risk with interest-rate risk. The label describes how the fund’s securities behave, not how it will perform.',
    inPractice:
      'Check the riskometer against the client’s own risk profile before suggesting a scheme; a very high label suits only a long horizon and a stomach for large falls.',
    source: sebi('Riskometer', '2023-01-01'),
    asOf: '2026-07',
    topics: ['mutual-funds', 'risk', 'regulation'],
    keywords: ['riskometer', 'risk label', 'very high risk', 'potential risk class', 'credit risk', 'scheme risk', 'risk level of fund'],
  },
  {
    id: 'amfi-direct-vs-regular',
    title: 'Direct and regular plans hold the same portfolio',
    principle:
      'A scheme’s direct plan and regular plan own the identical portfolio under one manager; the regular plan’s expense ratio is higher because it includes a commission paid to the distributor. The difference compounds, so over many years the direct plan ends with a visibly larger corpus on the same return before costs. Switching from regular to direct counts as a redemption and a fresh purchase, so it can trigger capital gains tax and exit load.',
    inPractice:
      'Compare the two plans’ expense ratios on the fund house page and count the switch’s tax before moving; a registered adviser charging a separate fee is a different arrangement from commission inside a regular plan.',
    source: sebi('Direct and regular plans', '2013-01-01'),
    asOf: '2026-07',
    topics: ['mutual-funds', 'costs', 'index-funds'],
    keywords: ['direct plan', 'regular plan', 'commission', 'distributor', 'switch to direct', 'expense ratio difference', 'trail commission'],
  },
  {
    id: 'amfi-sip-stp-swp',
    title: 'SIP, STP and SWP in plain terms',
    principle:
      'A SIP invests a fixed amount at a set interval, buying more units when the price is low and fewer when high, which removes the need to time entry. An STP moves a fixed amount at intervals from one scheme of the same fund house to another, commonly from a liquid or debt scheme into equity. An SWP pays out a fixed sum at intervals by redeeming units, and each payout is taxed as a redemption on its gain portion. A SIP can usually be paused or stopped with a request before the next debit date, and a missed debit from lack of balance may cause the fund house to cancel after repeated failures.',
    inPractice:
      'Match the tool to the goal: SIP to build, STP to enter a lump sum gradually, SWP to draw an income; plan the SWP rate against the corpus rather than the recent return.',
    source: sebi('SIP, STP, SWP', '2020-01-01'),
    asOf: '2026-07',
    topics: ['mutual-funds', 'sip', 'retirement'],
    keywords: ['sip', 'stp', 'swp', 'systematic', 'rupee cost averaging', 'monthly investment', 'withdrawal plan', 'transfer plan', 'pause sip', 'stop sip'],
  },
  {
    id: 'amfi-kyc-nomination',
    title: 'KYC once, and name a nominee',
    principle:
      'A mutual fund investor completes KYC once through a SEBI-registered KYC registration agency and can then invest across fund houses with it; a mismatch of name, address or PAN with the Aadhaar and PAN records is the usual cause of a rejected application. Investors are expected to add a nominee, or sign a declaration opting out, for each folio so the units pass smoothly to the family if the holder dies; joint folios have the surviving holder first. Folios without a valid KYC or nomination can face restrictions on later transactions.',
    inPractice:
      'Check each folio shows KYC verified and a nominee; add one for any folio that lacks it.',
    source: sebi('KYC and nomination', '2024-01-01'),
    asOf: '2026-07',
    topics: ['mutual-funds', 'operations', 'estate'],
    keywords: ['kyc', 'nominee', 'nomination', 'folio', 'pan aadhaar', 'kra', 'unclaimed', 'death of investor', 'joint holder'],
  },
];
