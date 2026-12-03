/**
 * Insurance and banking rules an Indian household meets, in our own words:
 * IRDAI's Master Circular on Health Insurance Business (29 May 2024), and
 * RBI / DICGC rules on deposits, loans and government securities.
 * The health-circular entries were checked clause by clause against the circular's
 * own text on 2026-12-03; the prepayment entry against the RBI Directions of 2 July 2025; the
 * deposit-insurance entry against RBI's DICGC FAQ (the 90-day payout point comes
 * from the 2021 amendment and has not been checked against its text).
 */
import type { KnowledgeEntry } from '../library.js';

const health = (ref: string): KnowledgeEntry['source'] => ({
  kind: 'LAW',
  instrument: 'IRDAI Master Circular on Health Insurance Business',
  ref,
  date: '2024-05-29',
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
      'IRDAI’s health insurance master circular of 29 May 2024 (paras 15–16) tells insurers to decide on a request for cashless authorisation immediately and in any case within one hour of receiving the request, and to give final authorisation within three hours of receiving the hospital’s discharge-authorisation request, so the policyholder is never made to wait to be discharged. If the insurer is later than three hours, any extra amount the hospital charges for the delay is borne by the insurer from shareholders’ funds. If the policyholder dies during treatment, the insurer must process the claim immediately and get the body released from the hospital at once. Insurers are to aim for fully cashless settlement, with reimbursement as the exception, and to accept pre-authorisation digitally.',
    inPractice:
      'If a hospital says the insurer is still processing after these limits, escalate to the insurer’s grievance cell, then the Insurance Ombudsman.',
    source: health('Cashless claims'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation', 'grievance'],
    keywords: ['cashless', 'cashless claim', 'discharge', 'one hour', 'three hours', 'hospital', 'tpa', 'health insurance claim', 'irdai circular', 'delay'],
  },
  {
    id: 'irdai-health-moratorium',
    title: 'The five-year moratorium on health policies',
    principle:
      'Under para 13 of the 2024 master circular, no health policy or claim can be contested on grounds of non-disclosure or misrepresentation once the policy has completed a moratorium of 60 months of continuous coverage, except for established fraud; credits accrued through porting or migration count towards the 60 months. Before that, an insurer may still examine disclosure. Waiting periods for specified and pre-existing diseases are set in each policy and in IRDAI’s product rules, not in this circular, so read the policy wording for them. A policy must be renewable unless the product is withdrawn or there is established fraud, renewal cannot be refused because of earlier claims, and fresh underwriting is allowed only on any increase in sum insured and only for the increased portion.',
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
      'Para 12 of the 2024 master circular lets a policyholder port an indemnity health policy to another insurer. The existing insurer must pass the underwriting and claim history through the Insurance Information Bureau within 72 hours of the request, and the acquiring insurer must decide within 5 days of receiving it. The policyholder keeps credit, up to the old sum insured, for waiting periods, pre-existing-disease waiting periods, no-claim bonus and the moratorium already served. A policy renewed within its grace period (15 days for monthly premium, 30 days otherwise) also keeps all these credits, so the old policy must not be allowed to lapse in the gap.',
    inPractice:
      'Port when the current insurer’s premium or service is poor and the health has not changed much; start 30–60 days before renewal so the credits carry over.',
    source: health('Portability'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation'],
    keywords: ['portability', 'port health policy', 'switch insurer', 'waiting period credit', 'renewal', 'change insurer'],
  },
  {
    id: 'irdai-free-look-claims',
    title: 'Free look and cancelling a health policy',
    principle:
      'For a health policy with a term of a year or more, the buyer has a 30-day free-look period from receiving the policy document to review the terms and cancel if unhappy (para 5 of the 2024 health master circular). Outside the free-look window an indemnity policy can still be cancelled at any time on 7 days’ written notice: for a term up to one year with no claim made the insurer refunds the premium for the unexpired period in proportion, and for a multi-year term it refunds premium for years whose cover has not started. The insurer must give a customer information sheet at sale, in the local language on request, and collect the buyer’s acknowledgement.',
    inPractice:
      'Read the policy within the free-look window; if the cover differs from what was sold, cancel in writing and keep the dispatch proof.',
    source: health('Paras 4–6'),
    asOf: '2024-05',
    topics: ['insurance', 'regulation', 'grievance'],
    keywords: ['free look', 'cancel policy', 'refund', 'policy document', 'mis-selling', 'customer information sheet', 'cancel health insurance'],
  },
  {
    id: 'irdai-grievance',
    title: 'Where an insurance complaint goes',
    principle:
      'Escalation runs in steps: first the insurer’s grievance officer, whose reply must give the contact details of the Insurance Ombudsman, then IRDAI’s Bima Bharosa complaint system, then the Insurance Ombudsman. An insurer must comply with an Ombudsman award within 30 days of receiving it, and if it does not, it owes the complainant a penalty of 5,000 rupees a day in addition to the penal interest under the Insurance Ombudsman Rules 2017 (para 20 of the health master circular). No claim may be repudiated without approval of the insurer’s claims committee, and a partial or full rejection must cite the specific policy terms relied on.',
    source: health('Paras 17, 19, 20'),
    asOf: '2024-05',
    topics: ['insurance', 'grievance', 'regulation'],
    keywords: ['complaint', 'ombudsman', 'bima bharosa', 'grievance', 'insurer not paying', 'escalate', 'insurance dispute'],
  },
  {
    id: 'rbi-prepayment-charges',
    title: 'No prepayment penalty on floating-rate loans to individuals',
    principle:
      'RBI’s Pre-payment Charges on Loans Directions 2025 (issued 2 July 2025) apply to loans sanctioned or renewed on or after 1 January 2026 by commercial banks (not payments banks), co-operative banks, NBFCs and All India Financial Institutions. On a floating-rate loan to an individual for a purpose other than business, no prepayment charge may be levied, for part or full prepayment, whatever the source of funds, and with no minimum lock-in. A loan mixing fixed and floating rates is judged by whether it is floating when prepaid. Any charge that does apply must be disclosed in the sanction letter, loan agreement and Key Facts Statement, and none can be charged if undisclosed, if the lender itself triggers the prepayment, or if a fee waived earlier is revived at prepayment time.',
    inPractice:
      'For a floating-rate home loan taken or renewed from 1 January 2026, extra payments to cut principal cost nothing in penalty; check the sanction letter for older loans.',
    source: rbiPrepay('Prepayment of floating-rate loans'),
    asOf: '2026-01',
    topics: ['debt', 'regulation', 'costs'],
    keywords: ['prepayment', 'foreclosure', 'prepay loan', 'home loan', 'floating rate', 'penalty', 'pre-closure', 'balance transfer', 'rbi directions'],
  },
  {
    id: 'rbi-prepayment-business-loans',
    title: 'Prepayment charges on business loans to individuals and small firms',
    principle:
      'For floating-rate business loans to individuals and micro and small enterprises sanctioned or renewed from 1 January 2026, RBI’s 2025 Directions allow no prepayment charge at commercial banks (other than small finance, regional rural and local area banks), Tier 4 urban co-operative banks, upper-layer NBFCs and All India Financial Institutions. Small finance banks, regional rural banks, Tier 3 urban co-operative banks, state and central co-operative banks and middle-layer NBFCs may charge nothing only on loans of up to 50 lakh; above that, charges follow the lender’s approved policy and must be levied on the amount prepaid.',
    inPractice:
      'Check which kind of lender made the business loan and the sanctioned amount before assuming a charge is barred.',
    source: rbiPrepay('Para 5(ii), para 6'),
    asOf: '2026-01',
    topics: ['debt', 'regulation', 'costs'],
    keywords: ['business loan prepayment', 'msme loan', 'small finance bank', 'nbfc prepayment', '50 lakh', 'foreclosure charges business', 'working capital loan'],
  },
  {
    id: 'rbi-dicgc-cover',
    title: 'Bank deposit insurance: 5 lakh per depositor per bank',
    principle:
      'DICGC insures deposits up to 5 lakh rupees per depositor per bank, principal and interest together, across all accounts in the same capacity at that bank (savings, current, fixed, recurring). Deposits in the same name at different banks are insured separately, and different capacities (single, joint, as a trustee) are counted separately. Since the 2021 amendment, depositors of a bank under restrictions get insured amounts within 90 days. Cover is automatic and the bank pays the premium; it applies to insured commercial banks (including regional rural and local area banks) and co-operative banks, not to primary co-operative societies, and not to money in mutual funds, bonds or NBFC deposits. Deposits in different branches of one bank are added together for the limit.',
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
