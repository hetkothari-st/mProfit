/**
 * Single source of truth for tier ordering + feature gates. Both the
 * backend (`requireFeature` middleware) and the frontend (`useEntitlement`,
 * `<LockedFeature>`) import from this file — never duplicate a
 * feature-to-tier mapping anywhere else.
 *
 * Strict linear ladder: each tier includes everything in every tier below
 * it (FAMILY gets PLUS features too; PRO_ADVISOR gets FAMILY + PLUS too, in
 * addition to the accounting module).
 */
export const PLAN_TIER_ORDER = ['FREE', 'PLUS', 'FAMILY', 'PRO_ADVISOR'] as const;

export type PlanTierValue = (typeof PLAN_TIER_ORDER)[number];

export function planRank(tier: PlanTierValue): number {
  return PLAN_TIER_ORDER.indexOf(tier);
}

export function meetsMinTier(userTier: PlanTierValue, minTier: PlanTierValue): boolean {
  return planRank(userTier) >= planRank(minTier);
}

// Feature flags → minimum tier required. Extend this list as new gated
// features are added — this is the ONE place tier requirements live.
export const FEATURE_MIN_TIER = {
  MULTIPLE_PORTFOLIOS: 'PLUS',
  TAX_REPORT_CATALOG: 'PLUS', // the 30+ report download catalog beyond the Free basics
  AA_FINVU_AUTOIMPORT: 'PLUS',
  AI_INSIGHTS: 'PLUS',
  GOAL_PROJECTIONS: 'PLUS',
  // Bring-your-own ChatGPT/Claude over MCP (AI Connector). Read-only; the
  // user's own AI subscription pays for the chat.
  AI_CONNECTOR: 'PLUS',
  FAMILY_SHARING: 'FAMILY',
  // Per-item family privacy ("Only me" on one policy/loan/account). Top tier by decision D6;
  // gated on the creator's plan for a family (requireFamilyFeature-style), and only creating a
  // restriction is gated: existing ones are always enforced, even after a downgrade.
  FAMILY_ITEM_PRIVACY: 'PRO_ADVISOR',
  // The /advisor engine: deterministic, prescriptive recommendations against a
  // risk-profiled target allocation. Sits with AI_INSIGHTS and GOAL_PROJECTIONS
  // because it consumes both and would be incoherent without them.
  ADVICE_ENGINE: 'PLUS',
  // The mutual fund analytics layer: scheme scores and ratings, category peer
  // ranks, rolling/risk metrics, overlap, look-through, weighted cost, tax
  // lots. All of that is *research and information*, not advice, which is why
  // it sits at PLUS beside the other analytical features rather than behind an
  // advisor-only tier.
  //
  // The verdict layer on top of it (SWITCH_CANDIDATE naming a replacement
  // scheme) IS advice under the SEBI Investment Adviser Regulations, and it
  // does not ride on this flag: it requires ADVICE_ENGINE *and* the
  // deployment-level RIA_VERDICTS_ENABLED env gate. So granting MF_ANALYTICS
  // alone can never expose advice — that separation is the whole point of
  // having two gates.
  MF_ANALYTICS: 'PLUS',
  // Will Maker: a fixed-template will under Indian law from the user's own
  // data (docs/superpowers/specs/2026-10-12-will-maker-design.md).
  WILL_MAKER: 'PLUS',
  // Documents sorter: drop files, they are read locally (OCR + optional redacted
  // LLM fallback), filed per person and type, and renamed. PLUS because OCR and
  // the LLM fallback cost real compute (docs/superpowers/specs/2026-10-14-document-sorter-design.md).
  DOCUMENT_SORTER: 'PLUS',
  // Legacy Transfer (docs/legacy-transfer): nominees get read-only access on
  // inactivity or a scheduled date. An armed plan keeps running after a lapse
  // (see plan.service) — only *configuring* it needs this flag.
  LEGACY_TRANSFER: 'PLUS',
  // Insurance policy health check: upload, extraction, rule engine, score, simulator, insurer data.
  INSURANCE_HEALTH_CHECK: 'PLUS',
  ACCOUNTING_MODULE: 'PRO_ADVISOR', // Trial Balance, P&L, Balance Sheet, Chart of Accounts, Tally export
  // The CA workspace: hold client records, keep their books, run their
  // reports. Sits at PRO_ADVISOR beside ACCOUNTING_MODULE because a CA
  // maintaining a client's ledger needs both, and neither is coherent alone.
  CA_WORKSPACE: 'PRO_ADVISOR',
  UNLIMITED_CLIENTS: 'PRO_ADVISOR',
  FNO_SCHEDULE_43: 'PRO_ADVISOR',
} as const satisfies Record<string, PlanTierValue>;

export type FeatureFlag = keyof typeof FEATURE_MIN_TIER;

export function hasFeature(userTier: PlanTierValue, feature: FeatureFlag): boolean {
  return meetsMinTier(userTier, FEATURE_MIN_TIER[feature]);
}

// Numeric caps that aren't simple on/off flags. Placeholder values — flag
// clearly as defaults pending real business-side confirmation, and keep
// them in exactly this one object so they're trivial to tune later.
export const PLAN_LIMITS: Record<PlanTierValue, { maxPortfolios: number | null }> = {
  FREE: { maxPortfolios: 1 },
  PLUS: { maxPortfolios: 5 }, // placeholder — "multiple", exact number not specified upstream
  FAMILY: { maxPortfolios: 5 }, // placeholder
  PRO_ADVISOR: { maxPortfolios: null }, // null = unlimited
};
