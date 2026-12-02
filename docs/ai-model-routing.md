# AI assistant — model routing and swapping providers

The assistant never talks to a vendor directly. It talks to a **provider** through one neutral interface, and a **router** picks the model per question. Changing models, adding a vendor or turning routing on is configuration, not code.

```
question ─▶ decideTier()  simple | standard | deep        (ai/llm/router.ts, rules, no model call)
         ─▶ candidatesFor()  ordered models for that tier   (drops non-advice-approved models for advice)
         ─▶ providerFor()   adapter for the model's vendor  (ai/llm/registry.ts)
         ─▶ runAdvisorTurn()  tool loop, vendor-neutral     (ai/claudeClient.ts)
                  └─ provider.stream()  ── anthropicProvider.ts | openaiCompatProvider.ts
```

## What is configurable (no deploy)

One AppSetting, key `llm.assistant_router`. With it absent, the assistant is exactly the old single-model behaviour (`llm.assistant_model` / `LLM_ASSISTANT_MODEL`), router off.

| Part | Meaning |
|---|---|
| `enabled` | Router on/off. Off ⇒ everything uses the `standard` tier. |
| `providers` | id → wire format (`anthropic` or `openai-compat`), `baseUrl`, **`apiKeyEnv`** (the *name* of the env var holding the key — keys are never stored in the database), `dataPolicyConfirmed`. |
| `models` | ref → provider, model id, price per MTok, `adviceApproved`, `tools`. |
| `tiers` | `simple` / `standard` / `deep` → ordered list of model refs. First is primary, the rest are fallbacks if it errors **before** answering. |

Settings are re-read at most once a minute. An invalid or inconsistent config is logged and the single-model default is used, so a typo cannot take the assistant down.

## Adding a vendor

`openai-compat` covers anything that speaks the Chat Completions API with streaming and function calling: OpenAI (GPT), Google Gemini (its OpenAI-compatible endpoint), DeepSeek, Qwen (DashScope), Moonshot/Kimi, Zhipu GLM, Groq, Together, Mistral, OpenRouter, and local servers (Ollama, vLLM). Look up each vendor's current base URL and model ids in its own docs, and put its price in `pricing`.

1. Set the key in the environment (e.g. Railway variable `GEMINI_API_KEY`).
2. Add a provider, a model, and put the model in a tier.
3. **Check that vendor's data-retention / training terms**, then set `dataPolicyConfirmed: true`. Until then the provider is skipped and the reason is logged — client financial data is not sent to a vendor nobody has vetted.
4. Run the evals on it (below). Only then set `adviceApproved: true`.

Example (cheap model for plain lookups, Claude for everything that advises):

```json
{
  "enabled": true,
  "providers": {
    "anthropic": { "kind": "anthropic", "apiKeyEnv": "ANTHROPIC_API_KEY", "dataPolicyConfirmed": true },
    "gemini": {
      "kind": "openai-compat",
      "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
      "apiKeyEnv": "GEMINI_API_KEY",
      "dataPolicyConfirmed": false
    }
  },
  "models": {
    "anthropic:standard": {
      "provider": "anthropic", "model": "claude-sonnet-5",
      "pricing": { "inputUsdPerMTok": 3, "outputUsdPerMTok": 15, "cacheReadUsdPerMTok": 0.3, "cacheWriteUsdPerMTok": 3.75 },
      "adviceApproved": true
    },
    "gemini:flash": {
      "provider": "gemini", "model": "<model id from Google's docs>",
      "pricing": { "inputUsdPerMTok": 0, "outputUsdPerMTok": 0 },
      "adviceApproved": false
    }
  },
  "tiers": {
    "simple":   ["gemini:flash", "anthropic:standard"],
    "standard": ["anthropic:standard"],
    "deep":     ["anthropic:standard"]
  }
}
```

(Fill in real prices; zeros above are placeholders.) Set it with:

```sql
INSERT INTO "AppSetting" (key, value, "updatedAt")
VALUES ('llm.assistant_router', '<the JSON above>'::jsonb, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now();
```

## A vendor that is not OpenAI-compatible

Write one adapter that returns an `LlmProvider` (`ai/llm/types.ts`: `stream(req)` yields text deltas, `final()` returns content blocks, stop reason and usage), add its `kind` to `providerSchema` and the `providerFor` switch in `registry.ts`. Nothing else changes: not the loop, the prompt, the tools, the router or the evals.

## Routing rules (starting points, not final)

- **simple**: short, no advice/emotion/planning/forecast wording, not mid-profiling, a plain lookup or a definition. Never carries advice.
- **deep**: planning with figures, goal/what-if/rebalance intents, or a very long question.
- **standard**: everything else, and the default.
- A model that is not `adviceApproved` is dropped for any advice-bearing turn and the turn **escalates** (simple→standard→deep) rather than being answered by it.
- Insurance, forecast bait, and replies mid-risk-profiling are kept off the simple tier by design.

Every stored answer records its route in `contextSnapshot.advisor.trace.route`: tier, model, the reasons, and any models skipped or failed.

## Proving a model is good enough

```
# one model, any vendor (config file instead of the DB)
pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts --confirm-spend --label gemini \
  --router-config cfg.json --model gemini:flash

# the router as configured, per-scenario model choice
pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts --confirm-spend --label routed \
  --router-config cfg.json --route

# A/B two saved reports
pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts --compare docs/ai/eval/a.json docs/ai/eval/b.json
```

Promote a model to `adviceApproved` only when its report has no regressions against the baseline on the rubric (figures traceable, fund provenance, no forecasts, compliance line).
