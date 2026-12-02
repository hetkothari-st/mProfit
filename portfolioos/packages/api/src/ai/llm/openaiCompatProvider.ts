/**
 * OpenAI-compatible adapter (Chat Completions + streaming + function calling).
 *
 * One adapter, many vendors: OpenAI (GPT), Google Gemini's OpenAI-compatible
 * endpoint, DeepSeek, Qwen (DashScope), Moonshot/Kimi, Zhipu GLM, Groq,
 * Together, Mistral, OpenRouter, and local servers (Ollama, vLLM) all accept
 * this format. Pointing at one is a `baseUrl` + key in the provider config.
 * No SDK dependency: plain fetch, injectable for tests.
 *
 * Mapping: system prompt → `system` message; tool_use blocks → `tool_calls`;
 * tool_result blocks → `role: "tool"` messages; `finish_reason` → neutral stop
 * reason; cached prompt tokens are split out of `prompt_tokens` so `inputTokens`
 * means "uncached input" on every vendor.
 */
import type { ContentBlock, LlmFinal, LlmMessage, LlmProvider, LlmRequest, LlmStream, LlmUsage, StopReason } from './types.js';

export interface OpenAiCompatOptions {
  id: string;
  /** e.g. https://api.openai.com/v1 — no trailing slash needed. */
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  /** Newer OpenAI models want max_completion_tokens; most others take max_tokens. */
  maxTokensParam?: 'max_tokens' | 'max_completion_tokens';
  /** Whole-request ceiling. Answers are short (≤2048 tokens), so this is generous. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type OaMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> }
  | { role: 'tool'; tool_call_id: string; content: string };

export function toOpenAiMessages(system: string, messages: LlmMessage[]): OaMessage[] {
  const out: OaMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push(m.role === 'user' ? { role: 'user', content: m.content } : { role: 'assistant', content: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      const text = m.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
      const calls = m.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
      out.push({
        role: 'assistant',
        content: text || null,
        ...(calls.length
          ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) }
          : {}),
      });
      continue;
    }
    // user turn: tool results become tool messages, any text stays a user message
    const text = m.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
    for (const b of m.content) {
      if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content });
    }
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
}

function mapFinish(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'stop':
      return 'end';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

interface OaChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
}

/** Parse `data: {...}` server-sent lines out of a byte stream. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  const rest = buf.trim();
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}

export function createOpenAiCompatProvider(opts: OpenAiCompatOptions): LlmProvider {
  const doFetch = opts.fetchImpl ?? fetch;
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return {
    id: opts.id,
    kind: 'openai-compat',
    stream(req: LlmRequest): LlmStream {
      let finalResolve!: (f: LlmFinal) => void;
      let finalReject!: (e: unknown) => void;
      const finalPromise = new Promise<LlmFinal>((res, rej) => {
        finalResolve = res;
        finalReject = rej;
      });
      // A consumer that only awaits final() after the iterator threw must not leave this unhandled.
      finalPromise.catch(() => undefined);

      const body = {
        model: req.model,
        messages: toOpenAiMessages(req.system, req.messages),
        [opts.maxTokensParam ?? 'max_tokens']: req.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
        ...(req.tools.length
          ? {
              tools: req.tools.map((t) => ({
                type: 'function',
                function: { name: t.name, description: t.description ?? '', parameters: t.input_schema },
              })),
              tool_choice: req.toolChoice === 'none' ? 'none' : 'auto',
            }
          : {}),
      };

      return {
        async *[Symbol.asyncIterator]() {
          try {
            const res = await doFetch(url, {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}`, ...opts.headers },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
            });
            if (!res.ok || !res.body) {
              const detail = await res.text().catch(() => '');
              throw new Error(`${opts.id}: HTTP ${res.status} ${detail.slice(0, 200)}`);
            }
            let text = '';
            let finish: string | null = null;
            const calls = new Map<number, { id: string; name: string; args: string }>();
            let usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

            for await (const data of sseData(res.body)) {
              if (data === '[DONE]') break;
              let chunk: OaChunk;
              try {
                chunk = JSON.parse(data) as OaChunk;
              } catch {
                continue; // keep-alive or a vendor comment line
              }
              if (chunk.usage) {
                const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
                usage = {
                  inputTokens: Math.max(0, (chunk.usage.prompt_tokens ?? 0) - cached),
                  outputTokens: chunk.usage.completion_tokens ?? 0,
                  cacheReadTokens: cached,
                  cacheWriteTokens: 0,
                };
              }
              const choice = chunk.choices?.[0];
              if (!choice) continue;
              if (choice.delta?.content) {
                text += choice.delta.content;
                yield choice.delta.content;
              }
              for (const tc of choice.delta?.tool_calls ?? []) {
                const idx = tc.index ?? 0;
                const cur = calls.get(idx) ?? { id: '', name: '', args: '' };
                if (tc.id) cur.id = tc.id;
                if (tc.function?.name) cur.name += tc.function.name;
                if (tc.function?.arguments) cur.args += tc.function.arguments;
                calls.set(idx, cur);
              }
              if (choice.finish_reason) finish = choice.finish_reason;
            }

            const content: ContentBlock[] = [];
            if (text) content.push({ type: 'text', text });
            for (const [idx, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
              let input: unknown = {};
              try {
                input = c.args ? JSON.parse(c.args) : {};
              } catch {
                input = {};
              }
              content.push({ type: 'tool_use', id: c.id || `call_${idx}`, name: c.name, input });
            }
            // Some vendors report "stop" even when they emitted tool calls.
            const stop = calls.size > 0 ? 'tool_use' : mapFinish(finish);
            finalResolve({ content, stopReason: stop, usage });
          } catch (err) {
            finalReject(err);
            throw err;
          }
        },
        final: () => finalPromise,
      };
    },
  };
}
