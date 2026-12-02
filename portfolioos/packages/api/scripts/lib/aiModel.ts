/**
 * Picks the model(s) a script (aiEval, nismExam) talks to, through the same
 * registry the app uses — so evals can run any configured vendor.
 *
 *   --router-config <file.json>   a full router config (see ai/llm/registry.ts);
 *                                  default: single Anthropic model, as in production
 *   --model <ref>                  a model ref from that config (default: the standard tier's first)
 *
 * Scripts have no database, so the config comes from a file, not AppSetting.
 */
import { readFileSync } from 'node:fs';

export function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function loadScriptRouter(argv: string[]) {
  const { env } = await import('../../src/config/env.js');
  const { defaultRouterConfig, routerConfigSchema, validateRouterConfig } = await import('../../src/ai/llm/registry.js');
  const file = arg(argv, 'router-config');
  if (!file) return defaultRouterConfig(arg(argv, 'model') ?? env.LLM_ASSISTANT_MODEL);
  const cfg = routerConfigSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const problems = validateRouterConfig(cfg);
  if (problems.length) throw new Error(`router config invalid: ${problems.join('; ')}`);
  return cfg;
}

/** The model a non-routed run uses: --model, else the standard tier's first model. */
export async function pickScriptModel(argv: string[]) {
  const { modelSpec, providerFor } = await import('../../src/ai/llm/registry.js');
  const cfg = await loadScriptRouter(argv);
  const ref = arg(argv, 'model');
  const wanted = ref && cfg.models[ref] ? ref : cfg.tiers.standard[0]!;
  const spec = modelSpec(cfg, wanted);
  if (!spec) throw new Error(`Unknown model ref "${ref}". Known: ${Object.keys(cfg.models).join(', ')}`);
  const res = providerFor(cfg, spec);
  if (!res.ok) throw new Error(res.reason);
  return { cfg, spec, provider: res.provider };
}
