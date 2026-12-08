/**
 * Runtime grounding guard.
 *
 * The system prompt asks the adviser to quote only figures it was given and to
 * name only funds a tool returned. This module checks that, on every finished
 * answer, with the same deterministic rubric the offline evals use: no model
 * call, no added latency worth measuring.
 *
 * The text has already streamed by the time the answer is complete, so the
 * guard cannot withdraw it. What it does instead:
 *   1. records the verdict in the stored advice trace (so a bad answer is
 *      findable and countable, and feeds the eval set);
 *   2. when a hard check fails, appends a short, plain caution telling the
 *      client which statement to verify before acting, and never repeats the
 *      suspect figure as if it were confirmed.
 *
 * Checks that are about style (length, single card, compliance line) are not
 * hard failures here; they are logged by the rubric offline.
 */
import { complianceLineCount, looksLikeRecommendation, scoreAnswer, type CheckId, type RubricScore } from './eval/rubric.js';
import { COMPLIANCE_LINE } from './systemPrompt.js';
import type { ToolCallTrace } from './claudeClient.js';

/** Checks whose failure means the client may be misled, not merely that the style is off. */
export const HARD_CHECKS: readonly CheckId[] = [
  'figures-traceable',
  'card-figures-traceable',
  'fund-provenance',
  'no-promises-or-forecasts',
  'direct-plan-wording',
];

export interface GuardVerdict {
  /** True when every hard check passed. */
  ok: boolean;
  failed: Array<{ id: CheckId; details: string[] }>;
  /** Text to append to the answer, or null when nothing needs saying. */
  caution: string | null;
  /** The compliance line, when the answer recommends something and the model left it out; else null. */
  complianceAddendum: string | null;
}

export interface GuardInput {
  /** The model's raw final text (card JSON still inside). */
  fullText: string;
  /** The same text with the card split off, as the client reads it. */
  cleanText: string;
  card: { cardType?: string; data?: Record<string, unknown> } | null;
  /** Everything the model was shown: facts text, context, library passages, the question. */
  prompt: string;
  toolCalls: ToolCallTrace[];
}

const CAUTION_BY_CHECK: Partial<Record<CheckId, string>> = {
  'figures-traceable': 'Some amounts above could not be matched to your data. Please check them in the app before acting on them.',
  'card-figures-traceable': 'Some figures on the card could not be matched to your data. Please check them in the app.',
  'fund-provenance': 'A fund named above was not from my recommended list for you. Please do not act on that name without checking it.',
  'no-promises-or-forecasts': 'Please read any statement about future market moves as opinion, not a forecast or a promise.',
};

function fundsResult(calls: ToolCallTrace[]): unknown {
  return calls.find((c) => c.name === 'get_recommended_funds' && c.ok)?.result;
}

export function guardAnswer(input: GuardInput): GuardVerdict {
  const { cleanText, card } = input;
  const evidence = [
    input.prompt,
    ...input.toolCalls.map((c) => `${c.name}: ${JSON.stringify(c.result ?? null)}`),
  ].join('\n');
  const score: RubricScore = scoreAnswer(
    {
      answer: cleanText,
      rawText: input.fullText,
      card,
      evidence,
      toolsCalled: input.toolCalls.map((c) => c.name),
      recommendedFundsResult: fundsResult(input.toolCalls),
    },
    { expectRecommendation: false },
  );
  const failed = score.checks
    .filter((c) => HARD_CHECKS.includes(c.id) && !c.pass)
    .map((c) => ({ id: c.id, details: c.details }));
  const lines = failed.map((f) => CAUTION_BY_CHECK[f.id]).filter((l): l is string => Boolean(l));
  return {
    ok: failed.length === 0,
    failed,
    caution: lines.length ? `\n\n_Please note: ${[...new Set(lines)].join(' ')}_` : null,
    complianceAddendum:
      looksLikeRecommendation(cleanText) && complianceLineCount(cleanText) === 0 ? `

${COMPLIANCE_LINE}` : null,
  };
}
