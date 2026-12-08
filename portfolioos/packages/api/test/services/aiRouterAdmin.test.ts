import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('../../src/lib/prisma.js', () => ({
  prisma: {
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (store.has(where.key) ? { value: store.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => {
        store.set(where.key, create.value);
      }),
    },
  },
}));

const { tieredConfig, setRouter, getRouterState } = await import('../../src/ai/llm/routerAdmin.js');
const { validateRouterConfig, loadRouterConfig } = await import('../../src/ai/llm/registry.js');
const { routeTurn } = await import('../../src/ai/llm/router.js');
const { classifyQuery } = await import('../../src/ai/queryClassifier.js');

beforeEach(() => store.clear());

describe('router admin', () => {
  it('the tiered preset is a valid config with a cheap, advice-barred simple model', () => {
    const cfg = tieredConfig('claude-sonnet-5');
    expect(validateRouterConfig(cfg)).toEqual([]);
    expect(cfg.enabled).toBe(true);
    expect(cfg.models['anthropic:claude-haiku-4-5']!.adviceApproved).toBe(false);
    expect(cfg.tiers.standard).toEqual(['anthropic:claude-sonnet-5']);
  });

  it('tiered uses the stored assistant model, not a hard-coded one', async () => {
    store.set('llm.assistant_model', 'claude-sonnet-4-6');
    const cfg = await setRouter({ preset: 'tiered' });
    expect(cfg.tiers.deep).toEqual(['anthropic:claude-sonnet-4-6']);
    expect(store.get('llm.assistant_router')).toMatchObject({ enabled: true });
  });

  it('off keeps the models and tiers and only flips enabled', async () => {
    await setRouter({ preset: 'tiered' });
    const off = await setRouter({ preset: 'off' });
    expect(off.enabled).toBe(false);
    expect(Object.keys(off.models)).toHaveLength(2);
    expect((await loadRouterConfig(Date.now() + 1e9)).enabled).toBe(false);
  });

  it('refuses a custom config that fails the schema or the consistency checks', async () => {
    await expect(setRouter({ config: { enabled: true } })).rejects.toThrow(/Invalid router config/);
    const bad = tieredConfig('claude-sonnet-5');
    bad.tiers.simple = ['nope'];
    await expect(setRouter({ config: bad })).rejects.toThrow(/Inconsistent router config/);
    expect(store.has('llm.assistant_router')).toBe(false);
  });

  it('reports stored and effective config', async () => {
    const before = await getRouterState();
    expect(before.stored).toBeNull();
    expect(before.effective.enabled).toBe(false);
    await setRouter({ preset: 'tiered' });
    const after = await getRouterState();
    expect(after.stored).toMatchObject({ enabled: true });
    expect(after.effective.enabled).toBe(true);
  });

  it('with the preset on, a plain lookup goes to the cheap model and advice never does', async () => {
    const cfg = tieredConfig('claude-sonnet-5');
    const route = (q: string) => routeTurn(cfg, { query: classifyQuery(q), historyLength: 0 });
    expect(route('What is an ELSS fund?').candidates[0]!.ref).toBe('anthropic:claude-haiku-4-5');
    expect(route('Should I stop my SIP?').candidates.map((m) => m.ref)).not.toContain('anthropic:claude-haiku-4-5');
  });
});
