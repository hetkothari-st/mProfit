import { describe, it, expect } from 'vitest';
import { createOpenAiCompatProvider, toOpenAiMessages } from '../../src/ai/llm/openaiCompatProvider.js';
import { createAnthropicProvider, type AnthropicLike } from '../../src/ai/llm/anthropicProvider.js';
import type { LlmMessage, LlmRequest } from '../../src/ai/llm/types.js';

const tools = [{ name: 'get_holdings', description: 'Holdings', input_schema: { type: 'object' as const, properties: { limit: { type: 'integer' } } } }];

const req = (over: Partial<LlmRequest> = {}): LlmRequest => ({
  model: 'm',
  system: 'SYS',
  tools,
  messages: [{ role: 'user', content: 'hi' }],
  maxTokens: 100,
  ...over,
});

/** A fetch that streams the given SSE lines and records what it was sent. */
function sseFetch(lines: string[], status = 200) {
  const seen: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const impl = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    seen.push({ url, body: JSON.parse(init.body) as Record<string, unknown>, headers: init.headers });
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        // Split mid-line on purpose: real servers do.
        const all = lines.map((l) => `data: ${l}\n\n`).join('');
        c.enqueue(enc.encode(all.slice(0, 17)));
        c.enqueue(enc.encode(all.slice(17)));
        c.close();
      },
    });
    return new Response(status === 200 ? body : 'nope', { status });
  }) as unknown as typeof fetch;
  return { impl, seen };
}

async function drain(stream: AsyncIterable<string>) {
  let out = '';
  for await (const t of stream) out += t;
  return out;
}

describe('openai-compatible provider', () => {
  it('streams text, reports usage with cached tokens split out, and sends the right request', async () => {
    const f = sseFetch([
      JSON.stringify({ choices: [{ delta: { content: 'Keep ' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'going.' }, finish_reason: 'stop' }] }),
      JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 600 } } }),
      '[DONE]',
    ]);
    const p = createOpenAiCompatProvider({ id: 'gemini', baseUrl: 'https://example.test/v1/', apiKey: 'K', fetchImpl: f.impl });
    const s = p.stream(req({ cacheSystem: true }));
    expect(await drain(s)).toBe('Keep going.');
    const fin = await s.final();
    expect(fin.stopReason).toBe('end');
    expect(fin.content).toEqual([{ type: 'text', text: 'Keep going.' }]);
    expect(fin.usage).toEqual({ inputTokens: 400, outputTokens: 20, cacheReadTokens: 600, cacheWriteTokens: 0 });

    const sent = f.seen[0]!;
    expect(sent.url).toBe('https://example.test/v1/chat/completions');
    expect(sent.headers.authorization).toBe('Bearer K');
    expect(sent.body.stream).toBe(true);
    expect(sent.body.max_tokens).toBe(100);
    expect((sent.body.messages as Array<{ role: string }>)[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(sent.body.tool_choice).toBe('auto');
    expect((sent.body.tools as Array<{ type: string; function: { name: string } }>)[0]).toMatchObject({
      type: 'function',
      function: { name: 'get_holdings' },
    });
  });

  it('assembles streamed tool calls into tool_use blocks', async () => {
    const f = sseFetch([
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_hold', arguments: '{"lim' } }] } }] }),
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'ings', arguments: 'it":3}' } }] }, finish_reason: 'tool_calls' }] }),
      '[DONE]',
    ]);
    const p = createOpenAiCompatProvider({ id: 'x', baseUrl: 'https://e.test', apiKey: 'K', fetchImpl: f.impl });
    const s = p.stream(req());
    await drain(s);
    const fin = await s.final();
    expect(fin.stopReason).toBe('tool_use');
    expect(fin.content).toEqual([{ type: 'tool_use', id: 'c1', name: 'get_holdings', input: { limit: 3 } }]);
  });

  it('treats a vendor that says "stop" after emitting tool calls as tool_use', async () => {
    const f = sseFetch([
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_holdings', arguments: '{}' } }] }, finish_reason: 'stop' }] }),
    ]);
    const p = createOpenAiCompatProvider({ id: 'x', baseUrl: 'https://e.test', apiKey: 'K', fetchImpl: f.impl });
    const s = p.stream(req());
    await drain(s);
    expect((await s.final()).stopReason).toBe('tool_use');
  });

  it('maps length and content_filter to neutral stop reasons', async () => {
    for (const [finish, want] of [['length', 'max_tokens'], ['content_filter', 'refusal']] as const) {
      const f = sseFetch([JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })]);
      const p = createOpenAiCompatProvider({ id: 'x', baseUrl: 'https://e.test', apiKey: 'K', fetchImpl: f.impl });
      const s = p.stream(req());
      await drain(s);
      expect((await s.final()).stopReason).toBe(want);
    }
  });

  it('uses max_completion_tokens when configured and tool_choice none when asked', async () => {
    const f = sseFetch([JSON.stringify({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] })]);
    const p = createOpenAiCompatProvider({ id: 'x', baseUrl: 'https://e.test', apiKey: 'K', maxTokensParam: 'max_completion_tokens', fetchImpl: f.impl });
    await drain(p.stream(req({ toolChoice: 'none' })));
    expect(f.seen[0]!.body.max_completion_tokens).toBe(100);
    expect(f.seen[0]!.body.max_tokens).toBeUndefined();
    expect(f.seen[0]!.body.tool_choice).toBe('none');
  });

  it('turns an HTTP error into a thrown error, and final() does not hang or leak', async () => {
    const f = sseFetch([], 429);
    const p = createOpenAiCompatProvider({ id: 'x', baseUrl: 'https://e.test', apiKey: 'K', fetchImpl: f.impl });
    const s = p.stream(req());
    await expect(drain(s)).rejects.toThrow(/HTTP 429/);
    await expect(s.final()).rejects.toThrow(/HTTP 429/);
  });
});

describe('toOpenAiMessages', () => {
  it('maps tool_use to tool_calls and tool_result to role:tool, keeping the order', () => {
    const msgs: LlmMessage[] = [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: [{ type: 'text', text: 'Checking' }, { type: 'tool_use', id: 'c1', name: 'get_holdings', input: { limit: 2 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{"ok":1}' }] },
    ];
    expect(toOpenAiMessages('SYS', msgs)).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        content: 'Checking',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_holdings', arguments: '{"limit":2}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '{"ok":1}' },
    ]);
  });
});

describe('anthropic provider', () => {
  function fake() {
    const calls: Record<string, unknown>[] = [];
    const client: AnthropicLike = {
      messages: {
        stream: (params) => {
          calls.push(params as unknown as Record<string, unknown>);
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } };
              yield { type: 'message_stop' };
            },
            finalMessage: async () => ({
              content: [{ type: 'text', text: 'Hello' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 80, cache_creation_input_tokens: 0 },
            }),
          };
        },
      },
    };
    return { client, calls };
  }

  it('turns thinking off, caches the system block on request, and maps usage and stop reason', async () => {
    const { client, calls } = fake();
    const s = createAnthropicProvider('anthropic', client).stream(req({ cacheSystem: true }));
    expect(await drain(s)).toBe('Hello');
    const fin = await s.final();
    expect(fin.stopReason).toBe('end');
    expect(fin.usage).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 80, cacheWriteTokens: 0 });
    expect(calls[0]!.thinking).toEqual({ type: 'disabled' });
    expect(calls[0]!.system).toEqual([{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
    expect(calls[0]!.tool_choice).toBeUndefined();
  });

  it('forbids tools when asked', async () => {
    const { client, calls } = fake();
    await drain(createAnthropicProvider('anthropic', client).stream(req({ toolChoice: 'none' })));
    expect(calls[0]!.tool_choice).toEqual({ type: 'none' });
  });

  it('does not cache the system block unless asked', async () => {
    const { client, calls } = fake();
    await drain(createAnthropicProvider('anthropic', client).stream(req()));
    expect(calls[0]!.system).toEqual([{ type: 'text', text: 'SYS' }]);
  });
});
