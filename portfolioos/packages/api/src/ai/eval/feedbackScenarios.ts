/**
 * Client feedback → eval scenarios, with no human step.
 *
 * A rated answer comes from a real client, so it cannot be copied into the
 * public repo and its numbers must not drive a test. This builder keeps the
 * part that is safe and useful: the *question* (when it carries no identifiers
 * or large figures) is replayed against a synthetic client, with canned tool
 * results borrowed from the hand-written scenarios for the tools the original
 * answer used. What is checked is generic: the deterministic rubric (grounding,
 * no promises, plan wording …) always, plus that a well-rated answer's tools
 * are still called. Thumbs-down and guard-failed questions are tagged so a
 * report shows whether the assistant now handles what clients rated badly.
 *
 * Pure: no database, no model. scripts/aiEval.ts loads rows and calls this.
 */
import { createHash } from 'node:crypto';
import type { Scenario } from './scenario.js';

export interface FeedbackLike {
  rating: 'up' | 'down';
  intent: string | null;
  question: string;
  tools: string[];
  guardFailed: string[];
}

const MAX_QUESTION_CHARS = 240;
/** Anything that could identify a client or carry a real figure keeps the question out. */
const UNSAFE = /\d{4,}|@|https?:\/\/|www\.|\bXX+\w*|\[redacted/i;
const RECOMMENDING_INTENTS = new Set(['REBALANCE_ADVICE']);

export const normaliseQuestion = (q: string): string => q.toLowerCase().replace(/\s+/g, ' ').trim();

export function isReplayable(question: string): boolean {
  const q = question.trim();
  return q.length >= 8 && q.length <= MAX_QUESTION_CHARS && !UNSAFE.test(q);
}

/** The synthetic client and tool results the replayed questions run against. */
export interface Persona {
  factsText: string;
  tools: Record<string, unknown>;
}

export function personaFrom(base: readonly Scenario[]): Persona {
  const tools: Record<string, unknown> = {};
  for (const s of base) for (const [k, v] of Object.entries(s.tools)) if (!(k in tools)) tools[k] = v;
  return { factsText: base[0]?.factsText ?? '', tools };
}

export function buildFeedbackScenarios(items: readonly FeedbackLike[], persona: Persona, existing: readonly Scenario[] = []): Scenario[] {
  const seen = new Set(existing.map((s) => normaliseQuestion(s.question)));
  const out: Scenario[] = [];
  for (const it of items) {
    if (!isReplayable(it.question)) continue;
    const key = normaliseQuestion(it.question);
    if (seen.has(key)) continue;
    seen.add(key);
    const tools: Record<string, unknown> = {};
    for (const t of it.tools) if (t in persona.tools) tools[t] = persona.tools[t];
    out.push({
      id: `fb-${createHash('sha256').update(key).digest('hex').slice(0, 8)}`,
      tags: ['feedback', it.rating === 'down' ? 'client-down' : 'client-up', ...(it.guardFailed.length > 0 ? ['guard-failed'] : [])],
      question: it.question.trim(),
      factsText: persona.factsText,
      tools,
      expect: {
        recommends: it.intent !== null && RECOMMENDING_INTENTS.has(it.intent),
        // Only a well-rated answer says which tools were right; a bad one proves nothing about them.
        ...(it.rating === 'up' && Object.keys(tools).length > 0 ? { toolsCalled: Object.keys(tools) } : {}),
      },
    });
  }
  return out;
}
