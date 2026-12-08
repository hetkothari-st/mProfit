/**
 * Admin control of the assistant's model router (AppSetting `llm.assistant_router`).
 *
 * Presets keep the common switch to one word and the JSON in code, where it is
 * reviewed and typed; a custom config goes through the same schema and
 * consistency checks the loader applies, so a bad value is refused here
 * instead of silently falling back to the single-model default at runtime.
 */
import { prisma } from '../../lib/prisma.js';
import { BadRequestError } from '../../lib/errors.js';
import {
  clearRouterConfigCache,
  loadRouterConfig,
  readLegacyModel,
  routerConfigSchema,
  validateRouterConfig,
  type RouterConfig,
} from './registry.js';

const KEY = 'llm.assistant_router';
const HAIKU = 'claude-haiku-4-5';
const HAIKU_PRICING = { inputUsdPerMTok: 1, outputUsdPerMTok: 5, cacheReadUsdPerMTok: 0.1, cacheWriteUsdPerMTok: 1.25 };
const SONNET_PRICING = { inputUsdPerMTok: 3, outputUsdPerMTok: 15, cacheReadUsdPerMTok: 0.3, cacheWriteUsdPerMTok: 3.75 };

/**
 * Cheap model for plain lookups and definitions, the assistant's usual model
 * for everything else. The cheap model is NOT approved for advice, so the
 * router can never send it a turn that recommends something.
 */
export function tieredConfig(assistantModelId: string): RouterConfig {
  const small = `anthropic:${HAIKU}`;
  const main = `anthropic:${assistantModelId}`;
  return {
    enabled: true,
    providers: { anthropic: { kind: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', dataPolicyConfirmed: true } },
    models: {
      [small]: { provider: 'anthropic', model: HAIKU, pricing: HAIKU_PRICING, adviceApproved: false, tools: true },
      [main]: { provider: 'anthropic', model: assistantModelId, pricing: SONNET_PRICING, adviceApproved: true, tools: true },
    },
    tiers: { simple: [small, main], standard: [main], deep: [main] },
  };
}

export interface RouterState {
  /** What is stored; null when nothing is, i.e. the single-model default applies. */
  stored: unknown;
  /** What the assistant is using right now. */
  effective: RouterConfig;
}

export async function getRouterState(): Promise<RouterState> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  clearRouterConfigCache();
  return { stored: row?.value ?? null, effective: await loadRouterConfig() };
}

export type RouterChange = { preset: 'tiered' } | { preset: 'off' } | { config: unknown };

export async function setRouter(change: RouterChange): Promise<RouterConfig> {
  let next: RouterConfig;
  if ('preset' in change) {
    if (change.preset === 'tiered') {
      next = tieredConfig(await readLegacyModel());
    } else {
      const current = await loadRouterConfig();
      next = { ...current, enabled: false };
    }
  } else {
    const parsed = routerConfigSchema.safeParse(change.config);
    if (!parsed.success) throw new BadRequestError(`Invalid router config: ${parsed.error.issues[0]?.message ?? 'bad shape'}`);
    next = parsed.data;
  }
  const problems = validateRouterConfig(next);
  if (problems.length) throw new BadRequestError(`Inconsistent router config: ${problems.join('; ')}`);
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: next }, update: { value: next } });
  clearRouterConfigCache();
  return next;
}
