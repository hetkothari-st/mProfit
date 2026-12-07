import { describe, it, expect, vi } from 'vitest';
import { runAdvisorTurn, sanitizeHistory } from '../../src/ai/claudeClient.js';
import type { ContentBlock, LlmFinal, LlmProvider, LlmRequest, StopReason } from '../../src/ai/llm/types.js';

// The adviser's turn: stream text as it comes; when the model asks for tools,
// run them and continue — at most `maxRounds` times, then answer without tools.
// Runs against a fake provider, so the loop is proven independent of any vendor.

type Turn = { blocks: ContentBlock[]; stop: StopReason };

const text = (t: string, stop: StopReason = 'end'): Turn => ({ blocks: [{ type: 'text', text: t }], stop });
const toolTurn = (name = 'get_holdings', input: unknown = {}, id = 't'): Turn => ({
  blocks: [{ type: 'tool_use', id, name, input }],
  stop: 'tool_use',
});
const empty = (stop: StopReason): Turn => ({ blocks: [], stop });

function client(turns: Turn[]): { provider: LlmProvider; calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  const provider: LlmProvider = {
    id: 'fake',
    kind: 'fake',
    stream(req) {
      calls.push(JSON.parse(JSON.stringify(req)) as LlmRequest);
      const next = turns.shift();
      if (!next) throw new Error('no more turns');
      const final: LlmFinal = {
        content: next.blocks,
        stopReason: next.stop,
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 80, cacheWriteTokens: 0 },
      };
      return {
        async *[Symbol.asyncIterator]() {
          for (const b of next.blocks) if (b.type === 'text') yield b.text;
        },
        final: async () => final,
      };
    },
  };
  return { provider, calls };
}

const base = {
  model: 'any-model',
  system: 'sys',
  tools: [{ name: 'get_holdings', description: 'x', input_schema: { type: 'object' as const, properties: {} } }],
};

async function collect(gen: AsyncGenerator<string, unknown>) {
  const chunks: string[] = [];
  let r = await gen.next();
  while (!r.done) {
    chunks.push(r.value);
    r = await gen.next();
  }
  return { chunks, result: r.value as Awaited<ReturnType<typeof runAdvisorTurn>> extends AsyncGenerator<string, infer R> ? R : never };
}

describe('runAdvisorTurn', () => {
  it('streams a plain answer', async () => {
    const c = client([text('Keep your SIPs running.')]);
    const exec = vi.fn();
    const { chunks, result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'hi' }], maxRounds: 3, execTool: exec }),
    );
    expect(chunks.join('')).toBe('Keep your SIPs running.');
    expect(exec).not.toHaveBeenCalled();
    expect(result).toMatchObject({ fullText: 'Keep your SIPs running.', toolsUsed: [] });
  });

  it('drops narration written before a tool call', async () => {
    const narrated: Turn = {
      blocks: [{ type: 'text', text: 'Let me check your holdings.' }, { type: 'tool_use', id: 't1', name: 'get_holdings', input: {} }],
      stop: 'tool_use',
    };
    const c = client([narrated, text('Your largest holding is 60%.')]);
    const exec = vi.fn().mockResolvedValue({ ok: true, result: {} });
    const { chunks, result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'top?' }], maxRounds: 3, execTool: exec }),
    );
    expect(chunks.join('')).toBe('Your largest holding is 60%.');
    expect(result.fullText).toBe('Your largest holding is 60%.');
  });

  it('runs a requested tool and continues with its result', async () => {
    const c = client([toolTurn('get_holdings', { limit: 3 }, 't1'), text('Your largest holding is 60%.')]);
    const exec = vi.fn().mockResolvedValue({ ok: true, result: { holdings: [] } });
    const { result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'top holdings?' }], maxRounds: 3, execTool: exec }),
    );
    expect(exec).toHaveBeenCalledWith('get_holdings', { limit: 3 });
    const second = c.calls[1]!;
    const last = second.messages[second.messages.length - 1]!;
    expect(last.role).toBe('user');
    expect(JSON.stringify(last.content)).toContain('tool_result');
    expect(result).toMatchObject({ fullText: 'Your largest holding is 60%.', toolsUsed: ['get_holdings'] });
    // Usage adds up across both calls, cache reads included.
    expect(result.usage).toMatchObject({ inputTokens: 200, outputTokens: 40, cacheReadTokens: 160 });
  });

  it('stops calling tools after the cap and answers with what it has', async () => {
    const c = client([toolTurn(), toolTurn(), text('Here is what I can say.')]);
    const exec = vi.fn().mockResolvedValue({ ok: true, result: {} });
    const { result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'q' }], maxRounds: 2, execTool: exec }),
    );
    expect(exec).toHaveBeenCalledTimes(2);
    expect(c.calls[2]!.toolChoice).toBe('none');
    expect(c.calls[0]!.toolChoice).toBe('auto');
    expect(result.fullText).toBe('Here is what I can say.');
  });
});

// A turn that produced no visible text used to reach the client as a silent
// "done" — shown as "(no response)" — and was saved as an empty row that then
// sat in the history of every later turn.
describe('runAdvisorTurn — never a silent answer', () => {
  it('says it could not finish, instead of going silent, when the budget runs out', async () => {
    const c = client([empty('max_tokens')]);
    const { chunks, result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'q' }], maxRounds: 3, execTool: vi.fn() }),
    );
    expect(chunks.join('')).toMatch(/couldn.t finish/i);
    expect(result.fullText).toMatch(/couldn.t finish/i);
    expect(result.stopReason).toBe('max_tokens');
  });

  it('declines plainly when the model refuses', async () => {
    const c = client([empty('refusal')]);
    const { result } = await collect(
      runAdvisorTurn({ ...base, provider: c.provider, messages: [{ role: 'user', content: 'q' }], maxRounds: 3, execTool: vi.fn() }),
    );
    expect(result.fullText).toMatch(/can.t help with that/i);
    expect(result.stopReason).toBe('refusal');
  });
});

describe('sanitizeHistory', () => {
  it('drops empty turns and merges what is left so roles alternate', () => {
    expect(
      sanitizeHistory([
        { role: 'user', content: 'a' },
        { role: 'assistant', content: '' },
        { role: 'user', content: 'b' },
        { role: 'assistant', content: '   ' },
        { role: 'user', content: 'c' },
        { role: 'assistant', content: 'd' },
      ]),
    ).toEqual([
      { role: 'user', content: 'a\n\nb\n\nc' },
      { role: 'assistant', content: 'd' },
    ]);
  });

  it('starts with a user turn', () => {
    expect(
      sanitizeHistory([
        { role: 'assistant', content: 'x' },
        { role: 'user', content: 'y' },
      ]),
    ).toEqual([{ role: 'user', content: 'y' }]);
  });
});
