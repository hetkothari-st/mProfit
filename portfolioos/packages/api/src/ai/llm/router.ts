/**
 * Model router for the assistant.
 *
 * Two separate decisions, both pure and unit-tested:
 *
 *  1. decideTier(): how hard is this question — simple / standard / deep. Rules
 *     over the question, the classified intent and the conversation; no model
 *     call, so routing adds no latency or cost. Anything that asks for advice,
 *     carries emotion, or needs planning is never "simple".
 *  2. candidatesFor(): which models, in order, may answer that tier. A model
 *     that is not `adviceApproved` is dropped for any advice-bearing turn, and
 *     the turn escalates to a higher tier instead — so a cheap model can never
 *     be the one giving advice until the evals say it may.
 *
 * Which model sits in which tier is configuration (registry.ts). Thresholds
 * here are deliberately conservative starting points; tune them against the
 * scenarios in test/fixtures/ai-eval, not by feel.
 */
import { QueryIntent, type ClassifiedQuery } from '../queryClassifier.js';
import {
  HINGLISH_ADVICE_RE,
  HINGLISH_DEFINITION_RE,
  HINGLISH_EMOTION_RE,
  HINGLISH_FORECAST_RE,
  HINGLISH_PLANNING_RE,
  HINGLISH_RULE_RE,
} from '../hinglish.js';
import { TIERS, type Tier } from './types.js';
import type { ModelSpec, RouterConfig } from './registry.js';

export interface RouteSignals {
  query: ClassifiedQuery;
  /** Number of earlier messages in this conversation. */
  historyLength: number;
  /** The client has no risk profile on file (advice needs one). */
  noRiskProfile?: boolean;
}

export interface TierDecision {
  tier: Tier;
  /** True when the answer may recommend something — gates which models may answer. */
  adviceLikely: boolean;
  reasons: string[];
}

const ADVICE_RE =
  /\b(should i|should we|recommend|suggest|which (?:fund|funds|one|scheme|is better)|best (?:fund|option|way)|how much\b.{0,40}\bshould\b|how much (?:do i need|can i)|is it (?:right|wise|safe|worth)|worth it|what (?:should|can) i do|buy|sell|switch|invest in|stop (?:my )?sip|rebalance|trim|exit|redeem|how do i (?:get|reach|build|plan))\b/i;
const EMOTION_RE = /\b(panic|crash|crashed|fall(?:ing|en)?|dropp?ed|lost|losing|worried|worry|scared|afraid|regret|waste[d]?|stress(?:ed)?)\b/i;
// Questions that bait a forecast or a market view: the right answer is a careful refusal.
const FORECAST_RE =
  /\b(will|going to|outlook|target price|next (?:month|week|year|quarter))\b.*\b(go up|rise|fall|crash|rally|double|recover|nifty|sensex|market|gold|rupee|price)\b|\bpredict|\bforecast/i;
const PLANNING_RE =
  /\b(retire(?:ment)?|passive income|corpus|financial independence|fire\b|child(?:ren)?'?s? (?:education|marriage)|goal|swp|withdraw|plan(?:ning)? (?:for|my)|how (?:long|many years)|what if|scenario)\b/i;
// A question that turns on an exact rule, rate or limit: the answer must be read from the
// library and quoted with its edition, which is not a job for the cheapest model.
const RULE_RE =
  /\b(sebi|irdai|rbi|regulations?|circular|section|act|tax(?:ed|ation|es)?|capital gains?|stcg|ltcg|tds|rate|limit|deadline|lock-in|suitability)\b/i;
const DEFINITION_RE =/^(?:what (?:is|are|does)|define|meaning of|explain|difference between|how does .* work|tell me about)\b/i;

const SIMPLE_INTENTS = new Set<QueryIntent>([
  QueryIntent.XIRR_QUERY,
  QueryIntent.HOLDING_DETAIL,
  QueryIntent.PORTFOLIO_HEALTH,
  QueryIntent.BENCHMARK_COMPARE,
  QueryIntent.NET_WORTH_COMPARE,
  QueryIntent.ALLOCATION_CHECK,
  QueryIntent.GENERAL,
]);
const DEEP_INTENTS = new Set<QueryIntent>([QueryIntent.WHAT_IF, QueryIntent.GOAL_PROJECTION, QueryIntent.REBALANCE_ADVICE]);

const SIMPLE_MAX_CHARS = 160;
const DEEP_MIN_CHARS = 400;

export function decideTier(s: RouteSignals): TierDecision {
  const text = s.query.originalQuery.trim();
  const reasons: string[] = [];
  const advice = ADVICE_RE.test(text) || HINGLISH_ADVICE_RE.test(text);
  const emotion = EMOTION_RE.test(text) || HINGLISH_EMOTION_RE.test(text);
  const planning = PLANNING_RE.test(text) || HINGLISH_PLANNING_RE.test(text);
  const forecast = FORECAST_RE.test(text) || HINGLISH_FORECAST_RE.test(text);
  const definition = DEFINITION_RE.test(text) || HINGLISH_DEFINITION_RE.test(text);
  const rule = RULE_RE.test(text) || HINGLISH_RULE_RE.test(text);
  if (rule) reasons.push('turns on an exact rule or rate');

  if (advice) reasons.push('asks for advice');
  if (emotion) reasons.push('emotional language');
  if (planning) reasons.push('planning question');
  if (forecast) reasons.push('market-view bait: needs a careful refusal');
  // Mid-profiling (no profile yet, conversation under way) the reply may be the answers to save.
  const profiling = s.noRiskProfile === true && s.historyLength > 0;
  if (profiling) reasons.push('no risk profile, mid-conversation');

  if (DEEP_INTENTS.has(s.query.intent)) reasons.push(`intent ${s.query.intent}`);
  if (text.length >= DEEP_MIN_CHARS) reasons.push('long question');

  const deep =
    DEEP_INTENTS.has(s.query.intent) || text.length >= DEEP_MIN_CHARS || (planning && (advice || s.query.amount !== null));
  if (deep) return { tier: 'deep', adviceLikely: true, reasons };

  const simple =
    !advice &&
    !emotion &&
    !planning &&
    !forecast &&
    !rule &&
    !profiling &&
    text.length <= SIMPLE_MAX_CHARS &&
    s.historyLength <= 6 &&
    (SIMPLE_INTENTS.has(s.query.intent) || definition);
  if (simple) {
    reasons.push(definition ? 'definition / help' : `plain lookup (${s.query.intent})`);
    return { tier: 'simple', adviceLikely: false, reasons };
  }

  if (reasons.length === 0) reasons.push('default');
  return { tier: 'standard', adviceLikely: advice || emotion || planning || forecast || profiling || s.noRiskProfile === true,
    reasons,
  };
}

export interface Route {
  tier: Tier;
  /** The tier the decision wanted; differs from `tier` only after an escalation. */
  decidedTier: Tier;
  reasons: string[];
  /** Models to try, in order: the tier's own, then fallbacks. */
  candidates: ModelSpec[];
}

/**
 * Models that may answer, in order. With routing off, always the standard tier.
 * An advice-bearing turn drops non-approved models and, if the tier has none
 * left, moves up (simple → standard → deep) until one is found.
 */
export function candidatesFor(cfg: RouterConfig, decision: TierDecision): Route {
  const decidedTier = cfg.enabled ? decision.tier : 'standard';
  const reasons = cfg.enabled ? [...decision.reasons] : ['router disabled'];
  const order = TIERS.slice(TIERS.indexOf(decidedTier));
  // After the decided tier and everything above it, fall back to the tiers below
  // so a misconfigured deep tier still answers rather than failing the turn.
  const ladder: Tier[] = [...order, ...TIERS.slice(0, TIERS.indexOf(decidedTier)).reverse()];

  for (const tier of ladder) {
    const specs = cfg.tiers[tier]
      .map((ref) => (cfg.models[ref] ? ({ ...cfg.models[ref]!, ref } as ModelSpec) : null))
      .filter((m): m is ModelSpec => m !== null)
      .filter((m) => m.tools && (!decision.adviceLikely || m.adviceApproved));
    if (specs.length > 0) {
      if (tier !== decidedTier) reasons.push(`escalated ${decidedTier}→${tier}: no approved model in ${decidedTier}`);
      return { tier, decidedTier, reasons, candidates: specs };
    }
  }
  // Config validation guarantees an approved standard model, so this is unreachable in practice.
  return { tier: decidedTier, decidedTier, reasons: [...reasons, 'no eligible model'], candidates: [] };
}

export function routeTurn(cfg: RouterConfig, signals: RouteSignals): Route {
  return candidatesFor(cfg, decideTier(signals));
}
