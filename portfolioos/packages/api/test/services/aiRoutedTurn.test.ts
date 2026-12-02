import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LlmProvider, LlmStream } from '../../src/ai/llm/types.js';
import type { RouterConfig } from '../../src/ai/llm/registry.js';

// streamAssistantResponse end to end with fake providers: which model the
// router picks, how a failing model falls back, and what gets recorded.

const recordSpend = vi.fn().mockResolvedValue(undefined);
vi.mock('../../src/lib/prisma.js', () => ({ prisma: { appSetting: { findUnique: vi.fn().mockResolvedValue(null) } } }));
vi.mock('../../src/ingestion/llm/client.js', () => ({ recordSpend, warnIfZeroRetentionUnconfirmed: vi.fn() }));
vi.mock('../../src/ai/advisorTools.js', () => ({ ADVISOR_TOOLS: [], runAdvisorTool: vi.fn() }));

const pricing = { inputUsdPerMTok: 1, outputUsdPerMTok: 2 };
let cfg: RouterConfig;
const providers = new Map<string, LlmProvider>();

vi.mock('../../src/ai/llm/registry.js', async () => {
  const actual = await vi.importActual<typeof import('../../src/ai/llm/registry.js')>('../../src/ai/llm/registry.js');
  return {
    ...actual,
    loadRouterConfig: async () => cfg,
    providerFor: (_c: RouterConfig, spec: { ref: string }) => {
      const p = providers.get(spec.ref);
      return p ? { ok: true, provider: p } : { ok: false, reason: `no key for ${spec.ref}` };
    },
  };
});

const { streamAssistantResponse } = await import('../../src/ai/claudeClient.js');

function answering(text: string): LlmProvider {
  return {
    id: 'ok',
    kind: 'fake',
    stream: (): LlmStream => ({
      async *[Symbol.asyncIterator]() {
        yield text;
      },
      final: async () => ({
        content: [{ type: 'text', text }],
        stopReason: 'end',
        usage: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
    }),
  };
}

function failing(message: string, afterText?: string): LlmProvider {
  return {
    id: 'bad',
    kind: 'fake',
    stream: (): LlmStream => ({
      async *[Symbol.asyncIterator]() {
        if (afterText) yield afterText;
        throw new Error(message);
      },
      final: async () => {
        throw new Error(message);
      },
    }),
  };
}

const context = {
  queryIntent: 'general',
  userQuery: 'q',
  userProfile: {},
  relevantData: {},
  scope: { kind: 'personal', familyId: null, role: null, readableUserIds: [] },
  formattingHints: { currency: 'INR', numberFormat: 'indian', responseLength: 'short' },
} as never;
const advisor = { factsText: 'Client: Asha', facts: null, financialYear: '2026-27', knowledge: [] } as never;

async function run(question: string) {
  let done: Parameters<NonNullable<Parameters<typeof streamAssistantResponse>[5]>>[0] | null = null;
  let text = '';
  for await (const chunk of streamAssistantResponse('u1', question, context, [], advisor, (r) => {
    done = r;
  })) {
    text += chunk;
  }
  return { text, done: done as typeof done };
}

beforeEach(() => {
  recordSpend.mockClear();
  providers.clear();
  cfg = {
    enabled: true,
    providers: {},
    models: {
      small: { provider: 'p', model: 'small-1', pricing, adviceApproved: false, tools: true },
      mid: { provider: 'p', model: 'mid-1', pricing, adviceApproved: true, tools: true },
      mid2: { provider: 'p', model: 'mid-2', pricing, adviceApproved: true, tools: true },
    },
    tiers: { simple: ['small'], standard: ['mid', 'mid2'], deep: ['mid'] },
  };
});

describe('routed turn', () => {
  it('answers a plain question on the simple-tier model and records that model and tier', async () => {
    providers.set('small', answering('An ELSS has a 3-year lock-in.'));
    providers.set('mid', answering('WRONG'));
    const { text, done } = await run('What is an ELSS fund?');
    expect(text).toBe('An ELSS has a 3-year lock-in.');
    expect(done!.route).toMatchObject({ tier: 'simple', modelRef: 'small', fellBack: [] });
    expect(done!.model).toBe('small-1');
    expect(recordSpend).toHaveBeenCalledWith(expect.objectContaining({ model: 'small-1', success: true }));
  });

  it('prices the turn from the model that answered', async () => {
    providers.set('mid', answering('ok'));
    const { done } = await run('Should I stop my SIP?');
    // 1M uncached input tokens at $1/MTok × FX 90 = ₹90
    expect(done!.costInr).toBe('90.0000');
  });

  it('keeps advice off a model that is not approved for it', async () => {
    providers.set('small', answering('WRONG'));
    providers.set('mid', answering('Keep your SIP running.'));
    const { text, done } = await run('Should I stop my SIP?');
    expect(text).toBe('Keep your SIP running.');
    expect(done!.route.modelRef).toBe('mid');
  });

  it('falls back to the next model when the first fails before answering', async () => {
    providers.set('mid', failing('429 rate limited'));
    providers.set('mid2', answering('Here you go.'));
    const { text, done } = await run('Should I stop my SIP?');
    expect(text).toBe('Here you go.');
    expect(done!.route.modelRef).toBe('mid2');
    expect(done!.route.fellBack.join(' ')).toMatch(/mid: 429 rate limited/);
  });

  it('skips a model with no usable provider and says why', async () => {
    providers.set('mid2', answering('From the second.'));
    const { done } = await run('Should I stop my SIP?');
    expect(done!.route.modelRef).toBe('mid2');
    expect(done!.route.fellBack.join(' ')).toMatch(/no key for mid/);
  });

  it('does not switch model once text has reached the client', async () => {
    providers.set('mid', failing('connection reset', 'Partial answer '));
    providers.set('mid2', answering('SHOULD NOT APPEAR'));
    const { text, done } = await run('Should I stop my SIP?');
    expect(text).toContain('Partial answer');
    expect(text).toContain('connection reset');
    expect(text).not.toContain('SHOULD NOT APPEAR');
    expect(done).toBeNull();
    expect(recordSpend).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
  });

  it('reports an error, not silence, when no model can be used', async () => {
    const { text, done } = await run('Should I stop my SIP?');
    expect(text).toMatch(/hit an error/);
    expect(done).toBeNull();
  });

  it('ignores the tiers when routing is disabled', async () => {
    cfg.enabled = false;
    providers.set('mid', answering('Standard model.'));
    providers.set('small', answering('WRONG'));
    const { done } = await run('What is an ELSS fund?');
    expect(done!.route).toMatchObject({ tier: 'standard', modelRef: 'mid' });
  });
});
