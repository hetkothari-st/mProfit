/**
 * Model catalogue + provider registry for the assistant.
 *
 * Everything that varies by vendor lives in ONE config value
 * (AppSetting `llm.assistant_router`), changeable without a release:
 *
 *   providers  id → how to reach it (wire format, base URL, the NAME of the env
 *              var holding its key — keys are never stored in the database)
 *   models     ref → provider + model id + price + whether it is approved to give advice
 *   tiers      simple | standard | deep → ordered model refs (first is primary,
 *              the rest are fallbacks if the primary errors before answering)
 *
 * With no setting, the catalogue is a single Anthropic model taken from
 * `llm.assistant_model` / LLM_ASSISTANT_MODEL and the router is off, so the
 * assistant behaves exactly as it did before routing existed.
 *
 * Privacy: client financial data goes to whichever provider answers. Anthropic
 * is covered by the existing zero-retention switch. Any other provider is used
 * only if its config says `dataPolicyConfirmed: true` — i.e. someone has checked
 * that vendor's retention/training terms. Until then it is skipped, loudly.
 */
import { z } from 'zod';
import { Decimal } from 'decimal.js';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { createAnthropicProviderFromKey } from './anthropicProvider.js';
import { createOpenAiCompatProvider } from './openaiCompatProvider.js';
import { TIERS, type LlmProvider, type LlmUsage, type Tier } from './types.js';

export { TIERS };
export type { Tier };

const providerSchema = z.object({
  kind: z.enum(['anthropic', 'openai-compat']),
  baseUrl: z.string().url().optional(),
  /** NAME of the environment variable that holds the key. */
  apiKeyEnv: z.string().min(1),
  headers: z.record(z.string(), z.string()).optional(),
  maxTokensParam: z.enum(['max_tokens', 'max_completion_tokens']).optional(),
  /** Required for every non-Anthropic provider: retention/training terms were checked. */
  dataPolicyConfirmed: z.boolean().default(false),
});

const pricingSchema = z.object({
  inputUsdPerMTok: z.number().nonnegative(),
  outputUsdPerMTok: z.number().nonnegative(),
  cacheReadUsdPerMTok: z.number().nonnegative().optional(),
  cacheWriteUsdPerMTok: z.number().nonnegative().optional(),
});

const modelSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  pricing: pricingSchema,
  /**
   * Passed the guard-rail evals (scripts/aiEval.ts) well enough to give advice.
   * A model without this can answer plain factual/help questions only.
   */
  adviceApproved: z.boolean().default(false),
  /** Can call tools. A model without tools is never routed a turn that needs them. */
  tools: z.boolean().default(true),
});

export const routerConfigSchema = z.object({
  enabled: z.boolean().default(false),
  providers: z.record(z.string(), providerSchema),
  models: z.record(z.string(), modelSchema),
  tiers: z.object({
    simple: z.array(z.string()).min(1),
    standard: z.array(z.string()).min(1),
    deep: z.array(z.string()).min(1),
  }),
});
export type RouterConfig = z.infer<typeof routerConfigSchema>;
export type ModelSpec = z.infer<typeof modelSchema> & { ref: string };

// Sonnet-class list prices, as the assistant has always used.
const DEFAULT_PRICING = { inputUsdPerMTok: 3, outputUsdPerMTok: 15, cacheReadUsdPerMTok: 0.3, cacheWriteUsdPerMTok: 3.75 };

/** The pre-router behaviour: one Anthropic model for every tier, router off. */
export function defaultRouterConfig(modelId: string): RouterConfig {
  const ref = `anthropic:${modelId}`;
  return {
    enabled: false,
    providers: { anthropic: { kind: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', dataPolicyConfirmed: true } },
    models: { [ref]: { provider: 'anthropic', model: modelId, pricing: DEFAULT_PRICING, adviceApproved: true, tools: true } },
    tiers: { simple: [ref], standard: [ref], deep: [ref] },
  };
}

/** Every model a tier lists must exist, and every model's provider must too. */
export function validateRouterConfig(cfg: RouterConfig): string[] {
  const problems: string[] = [];
  for (const [ref, m] of Object.entries(cfg.models)) {
    if (!cfg.providers[m.provider]) problems.push(`model ${ref}: unknown provider "${m.provider}"`);
  }
  for (const t of TIERS) {
    for (const ref of cfg.tiers[t]) if (!cfg.models[ref]) problems.push(`tier ${t}: unknown model "${ref}"`);
  }
  if (!cfg.tiers.standard.some((r) => cfg.models[r]?.adviceApproved)) {
    problems.push('tier standard needs at least one adviceApproved model, or advice has nowhere to go');
  }
  return problems;
}

// ── Loading (cached briefly so a settings change lands without a restart) ──

const CACHE_MS = 60_000;
let cached: { at: number; cfg: RouterConfig } | null = null;

export async function readLegacyModel(): Promise<string> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'llm.assistant_model' } });
  return row && typeof row.value === 'string' ? row.value : env.LLM_ASSISTANT_MODEL;
}

export async function loadRouterConfig(now = Date.now()): Promise<RouterConfig> {
  if (cached && now - cached.at < CACHE_MS) return cached.cfg;
  let cfg: RouterConfig | null = null;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'llm.assistant_router' } });
    if (row) {
      const parsed = routerConfigSchema.safeParse(row.value);
      if (!parsed.success) {
        logger.error({ issues: parsed.error.issues.slice(0, 5) }, '[ai.router] llm.assistant_router is invalid; using the single-model default');
      } else {
        const problems = validateRouterConfig(parsed.data);
        if (problems.length) logger.error({ problems }, '[ai.router] llm.assistant_router is inconsistent; using the single-model default');
        else cfg = parsed.data;
      }
    }
  } catch (err) {
    logger.error({ err }, '[ai.router] could not read llm.assistant_router; using the single-model default');
  }
  cfg ??= defaultRouterConfig(await readLegacyModel());
  cached = { at: now, cfg };
  return cfg;
}

/** For tests and for a settings change that must apply now. */
export function clearRouterConfigCache(): void {
  cached = null;
}

// ── Providers ──

const providers = new Map<string, LlmProvider>();

function readKey(name: string): string | undefined {
  const v = process.env[name];
  if (v) return v;
  return name === 'ANTHROPIC_API_KEY' ? env.ANTHROPIC_API_KEY : undefined;
}

export type ProviderResult = { ok: true; provider: LlmProvider } | { ok: false; reason: string };

/** The provider for a model, or why it can't be used right now. Never throws. */
export function providerFor(cfg: RouterConfig, spec: ModelSpec): ProviderResult {
  const id = spec.provider;
  const pc = cfg.providers[id];
  if (!pc) return { ok: false, reason: `unknown provider ${id}` };
  if (pc.kind !== 'anthropic' && !pc.dataPolicyConfirmed) {
    return { ok: false, reason: `provider ${id}: dataPolicyConfirmed is not set, so client data is not sent there` };
  }
  const key = readKey(pc.apiKeyEnv);
  if (!key) return { ok: false, reason: `provider ${id}: env ${pc.apiKeyEnv} is not set` };
  // Key the cache on the settings that shape the client, so a changed URL or key name takes effect.
  const cacheKey = `${id}|${pc.kind}|${pc.baseUrl ?? ''}|${pc.apiKeyEnv}|${pc.maxTokensParam ?? ''}`;
  const hit = providers.get(cacheKey);
  if (hit) return { ok: true, provider: hit };
  let provider: LlmProvider;
  if (pc.kind === 'anthropic') {
    provider = createAnthropicProviderFromKey(id, key, pc.baseUrl);
  } else {
    if (!pc.baseUrl) return { ok: false, reason: `provider ${id}: baseUrl is required for openai-compat` };
    provider = createOpenAiCompatProvider({
      id,
      baseUrl: pc.baseUrl,
      apiKey: key,
      headers: pc.headers,
      maxTokensParam: pc.maxTokensParam,
    });
  }
  providers.set(cacheKey, provider);
  return { ok: true, provider };
}

export function modelSpec(cfg: RouterConfig, ref: string): ModelSpec | null {
  const m = cfg.models[ref];
  return m ? { ...m, ref } : null;
}

/** Cost of a turn on a model, in USD, from that model's own price list. */
export function costUsd(spec: ModelSpec, u: LlmUsage): Decimal {
  const p = spec.pricing;
  const cacheRead = p.cacheReadUsdPerMTok ?? p.inputUsdPerMTok * 0.1;
  const cacheWrite = p.cacheWriteUsdPerMTok ?? p.inputUsdPerMTok * 1.25;
  return new Decimal(p.inputUsdPerMTok)
    .mul(u.inputTokens)
    .plus(new Decimal(p.outputUsdPerMTok).mul(u.outputTokens))
    .plus(new Decimal(cacheRead).mul(u.cacheReadTokens))
    .plus(new Decimal(cacheWrite).mul(u.cacheWriteTokens))
    .dividedBy(1_000_000);
}
