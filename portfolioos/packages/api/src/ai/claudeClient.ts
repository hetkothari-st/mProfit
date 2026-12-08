/**
 * AI Assistant — Anthropic client.
 *
 * One adviser turn: the client's facts, the library passages that fit the
 * question and the pre-computed PortfolioContext go into the user message;
 * the model streams its answer and may call read-only tools (advisorTools.ts)
 * for detail — at most `MAX_TOOL_ROUNDS` times, after which it must answer
 * with what it has.
 *
 * Cost is bounded on purpose: the static system prompt and tool list are
 * prompt-cached, the facts are cached per user (userFacts.ts), the tool
 * rounds are capped and `max_tokens` is modest. Spend is recorded in the
 * same LLM ledger the insights feature uses.
 */

import { guardAnswer, type GuardVerdict } from './guard.js';
import { Decimal } from 'decimal.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { recordSpend, warnIfZeroRetentionUnconfirmed } from '../ingestion/llm/client.js';
import { redactText } from '../ingestion/pii.js';
import { AI_ASSISTANT_SYSTEM_PROMPT } from './systemPrompt.js';
import { ADVISOR_TOOLS, runAdvisorTool, type ToolContext, type ToolOutcome } from './advisorTools.js';
import { knowledgeForPrompt, type KnowledgeHit } from './knowledge/search.js';
import type { AssistantContext } from './contextBuilder.js';
import type { AdvisorFacts } from '../services/advisor/types.js';
import { classifyQuery } from './queryClassifier.js';
import type { ContentBlock, LlmMessage, LlmProvider, ToolDef, LlmUsage } from './llm/types.js';
import { costUsd, loadRouterConfig, modelSpec, providerFor, type ModelSpec, type Tier } from './llm/registry.js';
import { routeTurn } from './llm/router.js';

const FX_USD_INR_DEFAULT = new Decimal('90');

const MAX_TOOL_ROUNDS = 3;
// A ceiling, not a spend: output is billed as used. Answers are kept short
// by the prompt; the headroom is so a tool round plus the answer never runs
// the budget dry and leaves the client with nothing.
const MAX_OUTPUT_TOKENS = 2048;

async function readFx(): Promise<Decimal> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'llm.usd_inr_fx' } });
  if (!row) return FX_USD_INR_DEFAULT;
  const v = row.value;
  if (typeof v === 'number' || typeof v === 'string') return new Decimal(v);
  return FX_USD_INR_DEFAULT;
}

export type TurnUsage = LlmUsage;

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * History the API will accept and the model can follow: empty turns dropped
 * (an earlier failed reply is saved empty), starting with the client, and
 * consecutive turns from the same side merged so roles alternate.
 */
export function sanitizeHistory(history: HistoryMessage[]): HistoryMessage[] {
  const out: HistoryMessage[] = [];
  for (const m of history) {
    const content = m.content.trim();
    if (!content) continue;
    if (out.length === 0 && m.role !== 'user') continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content = `${last.content}\n\n${content}`;
    else out.push({ role: m.role, content });
  }
  return out;
}

// ─── The tool loop ───────────────────────────────

export interface AdvisorTurnParams {
  provider: LlmProvider;
  model: string;
  system: string;
  tools: ToolDef[];
  messages: LlmMessage[];
  maxRounds: number;
  maxTokens?: number;
  execTool: (name: string, input: unknown) => Promise<ToolOutcome>;
}

/** One tool call within a turn, kept so a turn can be scored and replayed. */
export interface ToolCallTrace {
  name: string;
  input: unknown;
  ok: boolean;
  result: unknown;
}

export interface AdvisorTurnResult {
  fullText: string;
  toolsUsed: string[];
  /** Every call in order, with its result — the evidence the answer was built on. */
  toolCalls: ToolCallTrace[];
  /** Model calls made (tool rounds + the final answer). */
  rounds: number;
  usage: TurnUsage;
  /** Why the last call stopped — kept for the advice record and for logs. */
  stopReason: string | null;
}

/** What the client sees when a turn produced no text, instead of silence. */
function emptyTurnMessage(stopReason: string | null): string {
  if (stopReason === 'refusal') {
    return "I can't help with that one. Ask me about your plan, your goals or your portfolio instead.";
  }
  return "I couldn't finish that answer. Please ask again, or break it into a smaller question.";
}

/**
 * Stream one adviser turn on any provider. Yields text as it arrives; when the
 * model asks for tools, runs them and continues. After `maxRounds` tool rounds
 * the next call forbids tools, so a turn always ends in an answer.
 */
export async function* runAdvisorTurn(p: AdvisorTurnParams): AsyncGenerator<string, AdvisorTurnResult> {
  const messages: LlmMessage[] = [...p.messages];
  const toolsUsed = new Set<string>();
  const toolCalls: ToolCallTrace[] = [];
  const usage: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let fullText = '';

  for (let round = 0; ; round++) {
    const capped = round >= p.maxRounds;
    const stream = p.provider.stream({
      model: p.model,
      maxTokens: p.maxTokens ?? MAX_OUTPUT_TOKENS,
      system: p.system,
      cacheSystem: true,
      tools: p.tools,
      messages,
      toolChoice: capped ? 'none' : 'auto',
    });

    // Text is held until the round ends. A round that ends in a tool call only
    // produced narration ("Let me check…") that the client must never see; a
    // round that ends in an answer is flushed whole. Rounds are separate
    // paragraphs, not one run-on line.
    let roundText = '';
    for await (const text of stream) {
      if (text) roundText += text;
    }

    const final = await stream.final();
    usage.inputTokens += final.usage.inputTokens;
    usage.outputTokens += final.usage.outputTokens;
    usage.cacheReadTokens += final.usage.cacheReadTokens;
    usage.cacheWriteTokens += final.usage.cacheWriteTokens;

    const calls = final.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
    if (capped || final.stopReason !== 'tool_use' || calls.length === 0) {
      if (roundText) {
        const chunk = fullText.length > 0 ? `

${roundText}` : roundText;
        fullText += chunk;
        yield chunk;
      }
      if (!fullText.trim()) {
        logger.warn({ stopReason: final.stopReason, round, usage }, '[ai.assistant] turn ended with no text');
        const fallback = emptyTurnMessage(final.stopReason);
        fullText = fallback;
        yield fallback;
      }
      return { fullText, toolsUsed: [...toolsUsed], toolCalls, rounds: round + 1, usage, stopReason: final.stopReason };
    }

    logger.debug({ round, tools: calls.map((c) => c.name), discardedChars: roundText.length }, '[ai.assistant] tool round');
    messages.push({ role: 'assistant', content: final.content });
    const results: ContentBlock[] = [];
    for (const call of calls) {
      toolsUsed.add(call.name);
      const out = await p.execTool(call.name, call.input);
      toolCalls.push({ name: call.name, input: call.input, ok: out.ok, result: out.result });
      results.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: JSON.stringify(out.result),
        ...(out.ok ? {} : { is_error: true }),
      });
    }
    messages.push({ role: 'user', content: results });
  }
}

// ─── The assistant's turn, end to end ────────────────────────────

export interface AdvisorInputs {
  /** The client's facts block (userFacts.ts). */
  factsText: string;
  /** The advisor engine's facts, for tools; null if they couldn't be built. */
  facts: AdvisorFacts | null;
  financialYear: string;
  /** Library passages that fit the question. */
  knowledge: KnowledgeHit[];
  /** What the client told the assistant in earlier chats (memory.ts), already formatted; empty if none. */
  memoryText?: string;
}

/** The user message: facts, reading, pre-computed data, then the question. */
/**
 * Identity fields the adviser never needs: it addresses the client by first
 * name and reasons over numbers. Dropped here as well as in contextBuilder so
 * a field added to the profile later cannot reach Anthropic by accident.
 */
const PROFILE_KEYS_NEVER_SENT = ['fullName', 'email', 'phone', 'pan', 'dob'] as const;

export function promptSafeContext(context: AssistantContext): AssistantContext {
  const profile = { ...context.userProfile };
  for (const key of PROFILE_KEYS_NEVER_SENT) delete profile[key];
  return { ...context, userProfile: profile };
}

/**
 * What the client typed can contain a PAN, account number or phone pasted
 * into the chat. Only their own words are redacted: the computed context is
 * numbers, and the phone/Aadhaar patterns would mangle a raw 10–12 digit
 * amount.
 */
export function redactClientText(text: string): string {
  return redactText(text);
}

export function buildUserTurn(userMessage: string, context: AssistantContext, advisor: AdvisorInputs): string {
  const parts = [`<user_facts>\n${advisor.factsText}\n</user_facts>`];
  if (advisor.memoryText) parts.push(`<client_memory>\n${advisor.memoryText}\n</client_memory>`);
  const reading = knowledgeForPrompt(advisor.knowledge);
  if (reading) parts.push(`<library>\n${reading}\n</library>`);
  parts.push(
    `<portfolio_context>\n${JSON.stringify(promptSafeContext(context))}\n</portfolio_context>`,
    `<question>\n${redactClientText(userMessage.trim())}\n</question>`,
  );
  return parts.join('\n\n');
}

export interface StreamResult {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costInr: string;
  model: string;
  /** How the turn was routed: tier chosen, model used, why, and any candidates skipped or failed. */
  route: { tier: Tier; decidedTier: Tier; modelRef: string; reasons: string[]; fellBack: string[] };
  toolsUsed: string[];
  /** Tool calls with inputs and results, size-capped — see capTrace. */
  toolCalls: ToolCallTrace[];
  rounds: number;
  /** Wall-clock for the whole turn, tool time included. */
  latencyMs: number;
  stopReason: string | null;
  knowledgeIds: string[];
  /** Grounding-guard verdict for this answer (see guard.ts). */
  guard: { ok: boolean; failed: GuardVerdict['failed'] };
}

const TRACE_RESULT_CHARS = 6000;

/** Keeps a stored trace bounded: an oversized tool result is cut, not dropped, and says so. */
export function capTrace(calls: ToolCallTrace[]): ToolCallTrace[] {
  return calls.map((c) => {
    const json = JSON.stringify(c.result ?? null);
    return json.length <= TRACE_RESULT_CHARS
      ? c
      : { ...c, result: { truncated: true, preview: json.slice(0, TRACE_RESULT_CHARS) } };
  });
}

/**
 * Async generator that yields text chunks as the adviser streams them. The
 * `onDone` callback receives the finished text, usage, cost, the route taken
 * and what the adviser relied on (tools, library passages), so the caller can
 * persist the advice record.
 *
 * The model is chosen per turn by the router (llm/router.ts) from the config
 * in llm/registry.ts. If the chosen model errors before any text has reached
 * the client, the next candidate for the tier is tried; once text has been
 * streamed, a failure is reported rather than silently switching models
 * mid-answer.
 */
export async function* streamAssistantResponse(
  userId: string,
  userMessage: string,
  context: AssistantContext,
  history: HistoryMessage[],
  advisor: AdvisorInputs,
  onDone?: (result: StreamResult) => Promise<void> | void,
): AsyncGenerator<string> {
  const fx = await readFx();
  const cfg = await loadRouterConfig();
  const route = routeTurn(cfg, {
    query: classifyQuery(userMessage),
    historyLength: history.length,
    noRiskProfile: advisor.facts?.riskProfile?.category == null,
  });

  const messages: LlmMessage[] = sanitizeHistory([
    ...history
      .slice(-10)
      .map((m) => (m.role === 'user' ? { ...m, content: redactClientText(m.content) } : m)),
    { role: 'user', content: buildUserTurn(userMessage, context, advisor) },
  ]);

  const knowledgeIds = advisor.knowledge.map((h) => h.entry.id);
  const toolCtx: ToolContext = {
    userId,
    facts: advisor.facts,
    financialYear: advisor.financialYear,
    // A profile already on file is not re-taken mid-chat: the record is
    // append-only and redoing it belongs on the Advisor page, deliberately.
    riskProfileSavedThisConversation: advisor.facts?.riskProfile?.category != null,
  };
  let usage: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const startedAt = Date.now();
  let used: ModelSpec | null = route.candidates[0] ?? null;
  const skipped: string[] = [];

  try {
    let result: AdvisorTurnResult | null = null;
    let streamed = false;
    let lastError: unknown = null;

    for (const spec of route.candidates) {
      const resolved = providerFor(cfg, spec);
      if (!resolved.ok) {
        skipped.push(`${spec.ref}: ${resolved.reason}`);
        logger.warn({ model: spec.ref, reason: resolved.reason }, '[ai.router] model skipped');
        continue;
      }
      used = spec;
      if (resolved.provider.kind === 'anthropic') warnIfZeroRetentionUnconfirmed('assistant');
      try {
        const turn = runAdvisorTurn({
          provider: resolved.provider,
          model: spec.model,
          system: AI_ASSISTANT_SYSTEM_PROMPT,
          tools: ADVISOR_TOOLS as ToolDef[],
          messages,
          maxRounds: MAX_TOOL_ROUNDS,
          execTool: (name, input) => runAdvisorTool(name, input, toolCtx),
        });
        let step = await turn.next();
        while (!step.done) {
          streamed = true;
          yield step.value;
          step = await turn.next();
        }
        result = step.value;
        break;
      } catch (err) {
        lastError = err;
        // Text already reached the client: switching model now would splice two answers.
        if (streamed) throw err;
        skipped.push(`${spec.ref}: ${err instanceof Error ? err.message : String(err)}`);
        logger.warn({ err, model: spec.ref }, '[ai.router] model failed before answering; trying the next');
      }
    }
    if (!result || !used) {
      throw lastError ?? new Error(`No model available for this turn (${skipped.join('; ') || 'none configured'}).`);
    }

    const { fullText, toolsUsed, toolCalls, rounds, stopReason } = result;
    usage = result.usage;

    // Everything the model was shown, earlier turns included, so a follow-up may repeat a figure it gave before.
    const shown = messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join(' ');
    const parsed = parseResponseForCard(fullText);
    const verdict = guardAnswer({
      fullText,
      cleanText: parsed.cleanText,
      card: parsed.card,
      prompt: shown,
      toolCalls,
    });
    let answerText = fullText;
    // The model sometimes drops the line on a recommendation; it is a compliance
    // requirement, so it is added here rather than left to the prompt alone.
    if (verdict.complianceAddendum) {
      yield verdict.complianceAddendum;
      answerText += verdict.complianceAddendum;
    }
    if (!verdict.ok) {
      logger.warn({ userId, failed: verdict.failed.map((f) => f.id) }, '[ai.guard] answer failed grounding checks');
      if (verdict.caution) {
        // Appended after the answer so the client sees it and the stored message matches.
        yield verdict.caution;
        answerText = `${answerText}${verdict.caution}`;
      }
    }

    const costInr = costUsd(used, usage).mul(fx);
    await recordSpend({
      userId,
      model: used.model,
      inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      costInr,
      purpose: 'ai_assistant',
      sourceRef: `assistant:${context.queryIntent}`,
      success: true,
    });
    if (onDone) {
      await onDone({
        fullText: answerText,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        costInr: costInr.toFixed(4),
        model: used.model,
        route: {
          tier: route.tier,
          decidedTier: route.decidedTier,
          modelRef: used.ref,
          reasons: route.reasons,
          fellBack: skipped,
        },
        toolsUsed,
        toolCalls: capTrace(toolCalls),
        rounds,
        latencyMs: Date.now() - startedAt,
        stopReason,
        knowledgeIds,
        guard: { ok: verdict.ok, failed: verdict.failed },
      });
    }
  } catch (err) {
    logger.error({ err, userId }, '[ai.assistant] stream failed');
    const message = err instanceof Error ? err.message : 'The AI assistant is temporarily unavailable.';
    // Emit a short fallback so the client still gets something readable.
    yield `\n\n_(The AI assistant hit an error: ${message})_`;
    await recordSpend({
      userId,
      model: used?.model ?? 'unrouted',
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costInr: new Decimal(0),
      purpose: 'ai_assistant',
      sourceRef: `assistant:${context.queryIntent}`,
      success: false,
      errorMessage: message,
    }).catch((spendErr: unknown) => {
      logger.warn({ err: spendErr }, '[ai.assistant] could not record failed spend');
    });
  }
}

export interface ParsedCard {
  cardType: 'holding' | 'goal' | 'stat' | 'action';
  data: Record<string, unknown>;
}

/**
 * Extract the trailing \`\`\`json { ... } \`\`\` block emitted by the
 * assistant. Strips the block from the visible text and returns the
 * parsed card. If no block or parse fails, returns { cleanText, card: null }.
 */
export function parseResponseForCard(response: string): {
  cleanText: string;
  card: ParsedCard | null;
} {
  const match = response.match(/```json\s*([\s\S]+?)\s*```\s*$/);
  if (!match) return { cleanText: response.trim(), card: null };
  try {
    const parsed = JSON.parse(match[1]!) as ParsedCard;
    if (
      parsed &&
      typeof parsed === 'object' &&
      ['holding', 'goal', 'stat', 'action'].includes(String(parsed.cardType))
    ) {
      const cleanText = response.slice(0, match.index).trim();
      return { cleanText, card: parsed };
    }
  } catch (err) {
    logger.warn({ err }, '[ai.assistant] card parse failed');
  }
  return { cleanText: response.trim(), card: null };
}
