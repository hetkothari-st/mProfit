/**
 * Insurance and banking rules an Indian household meets, in our own words:
 * IRDAI's Master Circular on Health Insurance Business (29 May 2024) and its
 * Master Circular on Protection of Policyholders' Interests (5 Sep 2024), and
 * RBI / DICGC rules on deposits, loans and government securities.
 * Checked against press coverage of the circulars and RBI's own notification
 * titles on 2026-12-02; read the circular before relying on an exact clause.
 */
import type { KnowledgeEntry } from '../library.js';

const health = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'IRDAI Master Circular on Health Insurance Business',
  ref,
  date: '2024-05-29',
});
const ppi = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'IRDAI Master Circular on Protection of Policyholders’ Interests',
  ref,
  date: '2024-09-05',
});
const rbiPrepay = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'RBI (Pre-payment Charges on Loans) Directions 2025',
  ref,
  date: '2026-01-01',
});
const dicgc = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'Deposit Insurance and Credit Guarantee Corporation Act and RBI notices',
  ref,
  date: '2021-08-01',
});
const rbiInv = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'RBI notices on retail government securities',
  ref,
  date: '2021-11-12',
});

export const IRDAI_RBI: KnowledgeEntry[] = [
  {
    id: 'irdai-health-cashless-timelines',
    title: 'Cashless health claims have time limits',
    principle:
      'IRDAI’s health insurance master circular of 29 May 2024 tells insurers to decide on a hospital’s request for cashless authorisation within one hour, and to give the final authorisation when the patient is ready for discharge within three hours of the hospital’s request. If the patient dies during treatment the insurer must release the body’s claim without holding it up. The circular replaced a stack of older circulars (55, by press count) with one document. Press reports differ on exactly when the one-hour clock starts, so the circular’s own wording governs.',
    inPractice:
      'If a hospital says the insurer is still "processing" long after these limits, the customer can escalate to the insurer’s grievance cell and then the Bima Bharosa portal or the Insurance Ombudsman.',
    source: health('Cashless claims'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation', 'grievance'],
    keywords: ['cashless', 'cashless claim', 'discharge', 'one hour', 'three hours', 'hospital', 'tpa', 'health insurance claim', 'irdai circular', 'delay'],
  },
  {
    id: 'irdai-health-moratorium',
    title: 'The five-year moratorium on health policies',
    principle:
      'Under the 2024 master circular, once a health policy has run for five continuous years (60 months), the insurer can no longer contest a claim on grounds of non-disclosure or misstatement at the time of buying, except for proven fraud. Pre-existing diseases can have a waiting period of at most three years, and the policy must say clearly which conditions it treats as pre-existing. Waiting periods and the moratorium restart on any increase in sum insured, for the added portion only.',
    inPractice:
      'Disclose every illness honestly at the proposal stage; after five unbroken years the policy is much harder to challenge, which is a reason to keep it continuous and to port rather than lapse.',
    source: health('Moratorium, waiting periods'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation'],
    keywords: ['moratorium', 'pre-existing disease', 'waiting period', 'ped', 'non-disclosure', 'five years', '60 months', 'claim rejected', 'health policy'],
  },
  {
    id: 'irdai-health-portability',
    title: 'Porting a health policy keeps your accrued benefits',
    principle:
      'A policyholder can move a health policy to another insurer at renewal without losing credit for the waiting periods and the moratorium already served, up to the sum insured of the old policy. The new insurer decides on the application afresh and must respond within a set time of the request; any extra cover above the old sum insured serves its own waiting period. The request should be made well before the renewal date, as the old policy must not lapse in the gap.',
    inPractice:
      'Port when the current insurer’s premium or service is poor and the health has not changed much; do it 30–60 days before renewal so the credit carries over.',
    source: health('Portability'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation'],
    keywords: ['portability', 'port health policy', 'switch insurer', 'waiting period credit', 'renewal', 'change insurer'],
  },
  {
    id: 'irdai-free-look-claims',
    title: 'Free look and claim timelines for policyholders',
    principle:
      'IRDAI’s Master Circular on Protection of Policyholders’ Interests (5 Sep 2024) gives a 30-day free-look period on life and health policies bought for a year or more: the buyer may cancel and get the premium back less limited deductions such as medical-test cost and proportionate risk cover. Insurers must also settle or reject claims within fixed times after receiving the last needed document, and pay interest at a stated margin over the bank rate for delay. Policy documents have to be sent in a form the customer can read, with the key terms summarised.',
    inPractice:
      'Read the policy within the free-look window; if the cover differs from what was sold, cancel in writing and keep the dispatch proof.',
    source: ppi('Free look, claims'),
    asOf: '2024-09',
    topics: ['insurance', 'regulation', 'grievance'],
    keywords: ['free look', 'cancel policy', 'refund', 'claim settlement time', 'interest on delay', 'policy document', 'mis-selling', 'life insurance'],
  },
  {
    id: 'irdai-grievance',
    title: 'Where an insurance complaint goes',
    principle:
      'Escalation runs in steps: first the insurer’s grievance officer, then IRDAI’s Bima Bharosa complaint system if there is no resolution within the stated time, then the Insurance Ombudsman, whose award is free to the customer and binding on the insurer if accepted. The Ombudsman handles disputes up to a set claim value and generally expects the complaint to have gone to the insurer first.',
    source: ppi('Grievance redressal'),
    asOf: '2024-09',
    topics: ['insurance', 'grievance', 'regulation'],
    keywords: ['complaint', 'ombudsman', 'bima bharosa', 'grievance', 'insurer not paying', 'escalate', 'insurance dispute'],
  },
  {
    id: 'rbi-prepayment-charges',
    title: 'No prepayment penalty on floating-rate loans to individuals',
    principle:
      'RBI’s Pre-payment Charges on Loans Directions 2025 bar banks and NBFCs from charging a prepayment or foreclosure penalty on floating-rate loans to individuals for non-business purposes, covering part or full prepayment and with no minimum lock-in. They apply to loans sanctioned or renewed on or after 1 January 2026, and cover commercial banks (not payments banks), cooperative banks and NBFCs. Loans that switch between fixed and floating are judged by whether they are floating when prepaid. Business loans to micro and small enterprises are covered with their own conditions; check the Directions for those. Fixed-rate loans can still carry a stated charge.',
    inPractice:
      'For a floating-rate home loan taken or renewed from 1 January 2026, extra payments to cut principal cost nothing in penalty; check the sanction letter for older loans.',
    source: rbiPrepay('Prepayment of floating-rate loans'),
    asOf: '2026-01',
    topics: ['debt', 'regulation', 'costs'],
    keywords: ['prepayment', 'foreclosure', 'prepay loan', 'home loan', 'floating rate', 'penalty', 'pre-closure', 'balance transfer', 'rbi directions'],
  },
  {
    id: 'rbi-dicgc-cover',
    title: 'Bank deposit insurance: 5 lakh per depositor per bank',
    principle:
      'DICGC insures deposits up to 5 lakh rupees per depositor per bank, principal and interest together, across all accounts in the same capacity at that bank (savings, current, fixed, recurring). Deposits in the same name at different banks are insured separately, and different capacities (single, joint, as a trustee) are counted separately. Since the 2021 amendment, depositors of a bank under restrictions get insured amounts within 90 days. Cover is automatic and the bank pays the premium; it applies to commercial banks, small finance banks, regional rural banks and co-operative banks, but not to money in mutual funds, bonds or NBFC deposits.',
    inPractice:
      'Keep each bank’s total, including accrued interest, within 5 lakh unless the extra is held in another bank or another capacity such as a joint account.',
    source: dicgc('Insured limit'),
    asOf: '2021-08',
    topics: ['savings', 'risk', 'regulation'],
    keywords: ['dicgc', 'deposit insurance', 'bank failure', '5 lakh', 'fd safe', 'bank deposit', 'cooperative bank', 'is my fd safe', 'insured amount'],
  },
  {
    id: 'rbi-retail-direct',
    title: 'RBI Retail Direct: government securities for small investors',
    principle:
      'RBI Retail Direct, launched in November 2021, lets an individual open a free gilt account online and buy central government securities, treasury bills, state development loans and sovereign gold bonds in the primary market, and trade them in the secondary market, without a broker and without account fees. Bids can be non-competitive, so a small investor gets the cut-off yield. Government securities carry no credit risk but their prices move with interest rates, so selling early can give a gain or loss; interest is taxed at the investor’s slab rate.',
    inPractice:
      'Useful for a retiree or conservative saver wanting long-dated sovereign yield; hold to maturity if the cash need is known.',
    source: rbiInv('Retail Direct'),
    asOf: '2021-11',
    topics: ['bonds', 'savings', 'products'],
    keywords: ['retail direct', 'g-sec', 'government securities', 'gilt', 'treasury bill', 'sdl', 'sovereign gold bond', 'gilt account', 'rbi bonds'],
  },
];
