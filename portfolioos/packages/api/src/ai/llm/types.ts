/**
 * Provider-neutral LLM types for the assistant.
 *
 * The tool loop (claudeClient.ts), the router and the eval runner speak only
 * these types. A provider adapter (anthropicProvider.ts, openaiCompatProvider.ts)
 * is the only code that knows a vendor's wire format, so adding Gemini, GPT, a
 * Chinese model or a local one is configuration plus, at most, one small adapter
 * — never a change to the loop, the prompt or the tools.
 *
 * The message shape is the content-block form (text / tool_use / tool_result):
 * it carries tool calls without loss, and the OpenAI-style adapter maps it to
 * and from `tool_calls` / `role: "tool"`.
 */

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}

/** JSON-schema tool definition. Same field names as Anthropic's, which OpenAI-style adapters map to `parameters`. */
export interface ToolDef {
  name: string;
  description?: string;
  input_schema: { type: 'object'; properties?: unknown; required?: string[] | null } & Record<string, unknown>;
}

export interface LlmRequest {
  model: string;
  system: string;
  /** Ask the provider to cache the (static) system prompt + tools where it supports that. Others ignore it. */
  cacheSystem?: boolean;
  tools: ToolDef[];
  messages: LlmMessage[];
  maxTokens: number;
  /** 'none' forces a plain answer (used after the last tool round). */
  toolChoice?: 'auto' | 'none';
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

/** `inputTokens` is the UNCACHED input; cached reads/writes are separate so cost is exact on any vendor. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmFinal {
  content: ContentBlock[];
  stopReason: StopReason;
  usage: LlmUsage;
}

/** Yields text deltas as they arrive; `final()` resolves once the response is complete. */
export interface LlmStream extends AsyncIterable<string> {
  final(): Promise<LlmFinal>;
}

export interface LlmProvider {
  /** Registry id, e.g. "anthropic", "gemini". */
  id: string;
  /** Wire format family: "anthropic" | "openai-compat". */
  kind: string;
  stream(req: LlmRequest): LlmStream;
}

export const ZERO_USAGE: LlmUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export const TIERS = ['simple', 'standard', 'deep'] as const;
export type Tier = (typeof TIERS)[number];
