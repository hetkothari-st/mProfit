/**
 * Anthropic adapter. The neutral message format is Anthropic's content-block
 * form, so requests pass through; this file adds prompt caching on the system
 * block, turns extended thinking off (figures come from tools, and thinking
 * tokens would eat the output budget) and maps the SDK's events and stop
 * reasons to the neutral ones.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ANTHROPIC_CLIENT_OPTIONS } from '../../lib/anthropicOptions.js';
import type { ContentBlock, LlmFinal, LlmProvider, LlmRequest, LlmStream, StopReason } from './types.js';

/** The slice of the SDK this adapter uses, so tests can fake it. */
export interface AnthropicLike {
  messages: { stream(params: Anthropic.MessageStreamParams): AnthropicStreamLike };
}
export interface AnthropicStreamLike extends AsyncIterable<unknown> {
  finalMessage(): Promise<{
    content: unknown[];
    stop_reason: string | null;
    usage: {
      input_tokens?: number | null;
      output_tokens?: number | null;
      cache_read_input_tokens?: number | null;
      cache_creation_input_tokens?: number | null;
    };
  }>;
}

function mapStop(reason: string | null): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

function textDelta(event: unknown): string | null {
  const e = event as { type?: unknown; delta?: { type?: unknown; text?: unknown } };
  if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') {
    return e.delta.text;
  }
  return null;
}

export function createAnthropicProvider(id: string, client: AnthropicLike): LlmProvider {
  return {
    id,
    kind: 'anthropic',
    stream(req: LlmRequest): LlmStream {
      const system: Anthropic.TextBlockParam[] = [
        { type: 'text', text: req.system, ...(req.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}) },
      ];
      const stream = client.messages.stream({
        model: req.model,
        max_tokens: req.maxTokens,
        system,
        tools: req.tools as Anthropic.Tool[],
        messages: req.messages as Anthropic.MessageParam[],
        thinking: { type: 'disabled' as const },
        ...(req.toolChoice === 'none' ? { tool_choice: { type: 'none' as const } } : {}),
      });
      return {
        async *[Symbol.asyncIterator]() {
          for await (const event of stream) {
            const t = textDelta(event);
            if (t) yield t;
          }
        },
        async final(): Promise<LlmFinal> {
          const m = await stream.finalMessage();
          return {
            content: m.content as ContentBlock[],
            stopReason: mapStop(m.stop_reason),
            usage: {
              inputTokens: m.usage.input_tokens ?? 0,
              outputTokens: m.usage.output_tokens ?? 0,
              cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
            },
          };
        },
      };
    },
  };
}

export function createAnthropicProviderFromKey(id: string, apiKey: string, baseUrl?: string): LlmProvider {
  const client = new Anthropic({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}), ...ANTHROPIC_CLIENT_OPTIONS });
  return createAnthropicProvider(id, client as unknown as AnthropicLike);
}
