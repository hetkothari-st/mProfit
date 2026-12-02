import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
vi.mock('../../src/lib/prisma.js', () => ({ prisma: { appSetting: { findUnique } } }));

const {
  clearRouterConfigCache,
  costUsd,
  defaultRouterConfig,
  loadRouterConfig,
  modelSpec,
  providerFor,
  routerConfigSchema,
  validateRouterConfig,
} = await import('../../src/ai/llm/registry.js');

const pricing = { inputUsdPerMTok: 3, outputUsdPerMTok: 15, cacheReadUsdPerMTok: 0.3, cacheWriteUsdPerMTok: 3.75 };

const raw = () => ({
  enabled: true,
  providers: {
    anthropic: { kind: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', dataPolicyConfirmed: true },
    deepseek: { kind: 'openai-compat', baseUrl: 'https://api.deepseek.test/v1', apiKeyEnv: 'DEEPSEEK_TEST_KEY' },
  },
  models: {
    'anthropic:sonnet': { provider: 'anthropic', model: 'sonnet', pricing, adviceApproved: true },
    'deepseek:chat': { provider: 'deepseek', model: 'chat', pricing: { inputUsdPerMTok: 0.3, outputUsdPerMTok: 1 } },
  },
  tiers: { simple: ['deepseek:chat'], standard: ['anthropic:sonnet'], deep: ['anthropic:sonnet'] },
});

beforeEach(() => {
  findUnique.mockReset();
  clearRouterConfigCache();
  delete process.env.DEEPSEEK_TEST_KEY;
});

describe('router config', () => {
  it('parses a valid config, defaulting the safe way (not advice-approved, router flag as given)', () => {
    const cfg = routerConfigSchema.parse(raw());
    expect(cfg.models['deepseek:chat']!.adviceApproved).toBe(false);
    expect(cfg.providers.deepseek!.dataPolicyConfirmed).toBe(false);
    expect(validateRouterConfig(cfg)).toEqual([]);
  });

  it('reports unknown references and a standard tier with no advice-approved model', () => {
    const bad = raw();
    bad.tiers.simple = ['ghost'];
    bad.models['anthropic:sonnet']!.adviceApproved = false;
    const problems = validateRouterConfig(routerConfigSchema.parse(bad));
    expect(problems.join(' ')).toMatch(/unknown model "ghost"/);
    expect(problems.join(' ')).toMatch(/adviceApproved/);
  });
});

describe('loadRouterConfig', () => {
  it('is the single-model default, router off, when nothing is set', async () => {
    findUnique.mockResolvedValue(null);
    const cfg = await loadRouterConfig();
    expect(cfg.enabled).toBe(false);
    expect(Object.keys(cfg.models)).toHaveLength(1);
    expect(cfg.tiers.simple).toEqual(cfg.tiers.deep);
  });

  it('honours the legacy llm.assistant_model setting', async () => {
    findUnique.mockImplementation(async ({ where }: { where: { key: string } }) =>
      where.key === 'llm.assistant_model' ? { value: 'claude-legacy-1' } : null,
    );
    const cfg = await loadRouterConfig();
    expect(Object.values(cfg.models)[0]!.model).toBe('claude-legacy-1');
  });

  it('uses a valid stored config', async () => {
    findUnique.mockImplementation(async ({ where }: { where: { key: string } }) =>
      where.key === 'llm.assistant_router' ? { value: raw() } : null,
    );
    const cfg = await loadRouterConfig();
    expect(cfg.enabled).toBe(true);
    expect(Object.keys(cfg.models)).toContain('deepseek:chat');
  });

  it('falls back to the default, rather than breaking chat, when the stored config is invalid', async () => {
    findUnique.mockImplementation(async ({ where }: { where: { key: string } }) =>
      where.key === 'llm.assistant_router' ? { value: { enabled: true, models: 'nonsense' } } : null,
    );
    const cfg = await loadRouterConfig();
    expect(cfg.enabled).toBe(false);
  });

  it('falls back when the stored config is inconsistent', async () => {
    const bad = raw();
    bad.tiers.deep = ['ghost'];
    findUnique.mockImplementation(async ({ where }: { where: { key: string } }) =>
      where.key === 'llm.assistant_router' ? { value: bad } : null,
    );
    expect((await loadRouterConfig()).enabled).toBe(false);
  });

  it('caches briefly so a chat does not hit the database every turn', async () => {
    findUnique.mockResolvedValue(null);
    await loadRouterConfig(1_000);
    await loadRouterConfig(2_000);
    expect(findUnique).toHaveBeenCalledTimes(2); // router row + legacy model row, once
    await loadRouterConfig(1_000 + 61_000);
    expect(findUnique.mock.calls.length).toBeGreaterThan(2);
  });
});

describe('providerFor', () => {
  const cfg = () => routerConfigSchema.parse(raw());

  it('refuses a non-Anthropic provider until its data policy is confirmed', () => {
    process.env.DEEPSEEK_TEST_KEY = 'k';
    const c = cfg();
    const res = providerFor(c, modelSpec(c, 'deepseek:chat')!);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.reason).toMatch(/dataPolicyConfirmed/);
  });

  it('builds the provider once confirmed and the key is present, and reuses it', () => {
    process.env.DEEPSEEK_TEST_KEY = 'k';
    const c = cfg();
    c.providers.deepseek!.dataPolicyConfirmed = true;
    const a = providerFor(c, modelSpec(c, 'deepseek:chat')!);
    const b = providerFor(c, modelSpec(c, 'deepseek:chat')!);
    expect(a.ok && a.provider.kind).toBe('openai-compat');
    expect(a.ok && b.ok && a.provider === b.provider).toBe(true);
  });

  it('says which env var is missing instead of throwing', () => {
    const c = cfg();
    c.providers.deepseek!.dataPolicyConfirmed = true;
    const res = providerFor(c, modelSpec(c, 'deepseek:chat')!);
    expect(!res.ok && res.reason).toMatch(/DEEPSEEK_TEST_KEY/);
  });

  it('requires a baseUrl for openai-compat', () => {
    process.env.DEEPSEEK_TEST_KEY = 'k';
    const c = cfg();
    c.providers.deepseek!.dataPolicyConfirmed = true;
    delete c.providers.deepseek!.baseUrl;
    const res = providerFor(c, modelSpec(c, 'deepseek:chat')!);
    expect(!res.ok && res.reason).toMatch(/baseUrl/);
  });
});

describe('costUsd', () => {
  it('prices each token class from the model\'s own price list', () => {
    const c = defaultRouterConfig('m');
    const spec = modelSpec(c, 'anthropic:m')!;
    const usd = costUsd(spec, { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 });
    expect(usd.toString()).toBe('22.05'); // 3 + 15 + 0.3 + 3.75
  });

  it('derives cache prices from the input price when a vendor lists none', () => {
    const c = routerConfigSchema.parse(raw());
    const spec = modelSpec(c, 'deepseek:chat')!;
    const usd = costUsd(spec, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 });
    expect(usd.toNumber()).toBeCloseTo(0.03, 6);
  });
});
