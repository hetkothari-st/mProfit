# EveryPaisa AI Assistant — Architecture & Capability Review

Status: as of 2026-12-02, from reading `main` (code under `portfolioos/packages/api/src/ai/`, `routes/aiAssistant.routes.ts`, `apps/web/src/components/ai/`). Nothing here was run against a live model for this review.

---

## 1. What it is

An in-app chat adviser ("EveryPaisa") that answers a signed-in client's money questions using **their own data**, a **curated knowledge library**, and a set of **read-only tools**, via the Anthropic API (Claude, streaming). It speaks as the AI adviser of a SEBI-registered investment-adviser (RIA) practice. It can give planning advice (sizing, category-level splits, tax cost of a sale, step plan) inside hard guard rails; it cannot give market forecasts, individual stock calls, or name funds except from the firm's approved-ranking tool.

Not to be confused with:
- `/advisor` page prose (separate deterministic engine + stricter prompt, `advisorSystemPrompt.ts`).
- **AI Connector** (`services/mcp/`): an MCP server letting the user's *own* ChatGPT/Claude read their data. Different surface, different auth (OAuth), masking layer; off until env is set.
- Document/email ingestion LLM (`ingestion/llm/`): parsing, not chat.

## 2. High-level architecture

```
 Web (React)                         API (Express)                              External
 ───────────                         ─────────────                              ────────
 AIAssistant.tsx  ──POST /chat──▶  authenticate → feature flag → AI-use disclosure gate
 useAIAssistant   ◀──SSE stream──  → quota check + reserve (AiUsage)
 MessageBubble                      → classifyQuery()        deterministic, no LLM
 PortfolioDataCard                  → buildContext()         per-intent DB data (JSON)
                                    → loadAdvisorContext()   <user_facts> (cached)
                                    → knowledgeForTurn()     BM25 over library
                                    → save USER msg
                                    → streamAssistantResponse() ─────────────▶  Anthropic Messages API
                                         └ tool loop (≤3 rounds, read-only)     (zero-retention header)
                                    → CardStreamFilter → SSE events
                                    → save ASSISTANT msg + contextSnapshot
                                    → recordSpend (LLM ledger)
```

Style: **retrieval + tools around a single LLM call**, not an autonomous agent. All retrieval is in-process (no vector DB, no embeddings service). All numbers are meant to come from deterministic services; the model narrates and plans.

## 3. Request lifecycle (`POST /api/assistant/chat`)

Body: `{ message (1–2000 chars), sessionId }`. Response: Server-Sent Events.

1. **Auth + flags.** `authenticate`. Router 404s everything except `/status` unless `ANTHROPIC_API_KEY` is set and `ENABLE_LLM_INSIGHTS != 'false'`.
2. **Session ownership** (`assertSessionOwnership`).
3. **AI-use disclosure gate.** Chat refuses (`ai_disclosure_required`) until the payer acknowledged the current notice version (SEBI IA Regs 15(14), 18(9)); ack stored as an `AuditLog` row naming the version, so a new version re-prompts everyone.
4. **Quota.** Plan → daily messages: FREE 0, PLUS 100, FAMILY 200, PRO_ADVISOR 500 (`rateLimit.ts`). Message is *reserved atomically before any work* (fix for parallel-request bypass, F9) and refunded if the request fails before any output. FREE gets exactly one server-enforced, unbilled "locked preview" (synthetic empty ASSISTANT row, blurred in UI). While acting for a family member (`X-Act-As`), data follows the profile but quota and disclosure follow the **manager/payer**.
5. **Classify** (§4) → **context** (§5) → **user facts** (§6) → **knowledge** (§7).
6. **Persist the user turn before calling the model** so a mid-stream failure still leaves a record; set session title from the first message.
7. **Stream** (§8). `CardStreamFilter` pulls the trailing ```json card out so raw JSON never streams as text; the card arrives as its own SSE event.
8. **Persist** the assistant message, card, and `contextSnapshot` (facts, tools called, passages used) in `AiConversation` for reconstruction/audit.

SSE event types seen: text chunks, `card`, `locked`, `done`, error fallback.

## 4. Layer 1 — Query classifier (`queryClassifier.ts`)

Deterministic keyword/regex, no LLM. First match wins (specific → broad). Intents:

`xirr_query, tax_drag, allocation_check, goal_projection, net_worth_compare, debt_analysis, what_if, portfolio_health, benchmark_compare, rebalance_advice, holding_detail, insurance, general` (fallback).

Also extracts `entity`, `amount` (₹5000, 5k, 10 lakh, 1 crore, bare 4+ digit number), `period`. Intent drives which context builder runs and a response-length hint (short: xirr/holding; long: what-if; else medium).

Trade-off: cheap and predictable, but keyword matching mis-routes paraphrases and mixed questions; the fallback (`general`) still gets a broad summary and the model has tools, so misrouting degrades context quality rather than breaking the answer.

## 5. Layer 2 — Context builder (`contextBuilder.ts`, ~800 lines)

Produces `AssistantContext`: `queryIntent`, `userProfile`, `relevantData` (intent-specific JSON), `scope` (personal vs family, readable user IDs, role), `lengthHint`. One builder per intent (XIRR, allocation, tax, net worth incl. family, goals, debt, what-if, health, benchmark, rebalance, holding detail, insurance, general). Insurance builder also injects `helpTopics` from the in-app Help & rights library (each rule carries its official IRDAI source) and **deliberately omits policy/claim numbers**. A builder exception is caught and replaced with an explicit "context failed — acknowledge missing data" marker (not silent).

Before sending, `promptSafeContext` strips identity fields (fullName, email, phone, PAN, DOB).

## 6. Layer 3 — User facts (`userFacts.ts`)

`<user_facts>` is a compact text block (cached a few minutes per user) built from the advisor engine's `AdvisorFacts` plus profile/insurance/health: net worth, allocation vs target, largest holdings, emergency fund, goals, risk profile, insurance, income, health score, open recommendations, today's date and FY. Rule baked into the prompt: **"not on file" ≠ zero**; unknowns are stated, never zero-filled.

## 7. Knowledge base

In-process, BM25 over each entry's title/principle/keywords/topics with a crude stemmer and stop-list (`knowledge/search.ts`). No embeddings, no DB. Entries are **own-words paraphrases credited to sources**, never verbatim (a test guards long quotes).

| Layer | Content | Size (by `id:` count) |
|---|---|---|
| Books + framework | 5 classic investing/personal-finance books (credited paraphrase), planning framework | ~59 |
| NISM | Investment Adviser syllabus, Series X-A (Level 1, Jun 2025) 20 chapters + X-B (Level 2, Dec 2025) 20 chapters | ~330 |
| Law | Income-tax Act 2025 as amended by Finance Act 2026 (basics, income, capital gains, NRI, trading, FA2026 changes); SEBI rules for advisers, MFs, PMS/AIF/RA | ~51 |

Total ≈ 440+ curated passages; each carries `source` (BOOK / FRAMEWORK / NISM series+edition+chapter / LAW act+ref+effective date). The prompt tells the model to **name the edition** when a figure may have changed and to **prefer the app's own tax/capital-gains figures** over library numbers.

Access paths: (a) `knowledgeForTurn(message)` injects top passages as `<library>` every turn; (b) `search_knowledge` tool lets the model search again mid-turn.

Rule/figure ownership: tax rates, IRDAI rules and fund picks come from the services that own them, not the library.

### 7.1 Browsable library tools (added 2026-12-02)

The library is no longer only pushed into the prompt. `ai/knowledge/store.ts` exposes a `KnowledgeStore` (catalogue, filtered search, read entry / table of contents) and three tools sit on it: `list_library` (sources with id, kind, edition, topics, summary), `search_library` (BM25 inside chosen sources, kind or topic; returns snippets) and `read_library` (one entry in full with credit, as-of date and neighbours, or a source's table of contents). The lookup is catalogue → search → read → answer, crediting the source and edition; the prompt tells the model to read an entry before quoting a rate, limit or rule. `search_knowledge` stays as the one-shot lookup. The store is an interface: a file-backed implementation (parsed books, ripgrep over chapter files) can replace the in-memory one in `getKnowledgeStore()` without touching the assistant. Questions that turn on an exact rule or rate are kept off the simple model tier.

## 8. LLM runtime (`claudeClient.ts`)

- Anthropic SDK, streaming. Model from `AppSetting llm.assistant_model` else `env.LLM_ASSISTANT_MODEL` (default `claude-sonnet-5`) — swappable at runtime.
- **User message layout**: `<user_facts>`, `<library>`, `<portfolio_context>`, `<question>`. Client text and prior user turns pass through `redactText` (PAN/Aadhaar/account/phone/OTP masking). History = last 10 messages, role-alternation sanitised.
- **System prompt** (`systemPrompt.ts`) and tool definitions are static → **prompt-cached** (`cache_control: ephemeral`).
- **Tool loop** `runAdvisorTurn`: up to `MAX_TOOL_ROUNDS = 3`, then `tool_choice: none` forces a final answer. `MAX_OUTPUT_TOKENS = 2048`. Thinking disabled.
- Empty-turn handling: distinct fallback texts for refusal vs "couldn't finish"; errors emit a short fallback and record failed spend.
- Cost: priced per token (Sonnet-class: $3 in / $15 out per MTok; cache read 0.1×, write 1.25×), converted at `llm.usd_inr_fx` (default 90), recorded via `recordSpend(purpose: 'ai_assistant')` into the same ledger as insight generation (budget warn/cap config lives there).
- `warnIfZeroRetentionUnconfirmed('assistant')` logs when zero-retention isn't confirmed.

### 8.1 Provider-neutral runtime and model router (added 2026-12-02)

`claudeClient.ts` no longer touches the Anthropic SDK. The tool loop speaks a neutral interface (`ai/llm/types.ts`); `anthropicProvider.ts` and `openaiCompatProvider.ts` (GPT, Gemini, DeepSeek, Qwen, Kimi, Groq, OpenRouter, local) are the only vendor-aware code. `ai/llm/router.ts` picks a tier (simple / standard / deep) per question by rules, and only `adviceApproved` models may answer advice. Models, prices, tiers and fallbacks are one AppSetting (`llm.assistant_router`); with it unset behaviour is unchanged. See [ai-model-routing.md](ai-model-routing.md).

## 9. Tools (`advisorTools.ts`)

All read-only **except** `save_risk_profile`. Tools do the arithmetic so the model doesn't.

| Tool | Purpose |
|---|---|
| `get_holdings` | Top holdings (≤25) with value, cost, gain, share; filter by asset bucket |
| `get_goal_projection` | Goals: target, current, years left, on-track, return needed, SIP |
| `compute_sip_for_goal` | SIP for a named goal or ad-hoc target/years/return (nets off existing investments) |
| `get_tax_harvest_candidates` | Unrealised gains/losses + statutory CG rates |
| `get_capital_gains_summary` | Realised gains + estimated tax for a FY |
| `get_advisor_recommendations` | Advisor engine's open recommendations |
| `get_recommended_funds` | **Only source of fund names**: firm-signed ranking, narrowed to the portfolio, with evidence; returns SEBI reg. no.; `fallback:true` ⇒ name nothing |
| `save_risk_profile` | Only write tool: scores the 5 in-chat answers through the same service as the Advisor page |
| `get_health_score` | Portfolio health score |
| `get_insurance_overview` | Policies, premiums due, cover |
| `plan_passive_income` | Retirement / passive-income corpus + SIP scenarios |
| `search_knowledge` | Library search |

## 10. Behaviour contract (system prompt)

Persona: 20-year planner, decisive, numerate, first person, never claims to be human. Key rules:

- Answer the question asked first; assume sensible defaults and state them; show 2–3 scenarios; be concrete (numbers, route, category split, tax, 1–2 actions this month).
- Foundation gaps (emergency fund, term cover, expensive debt) flagged in **one** closing line, not used to withhold a plan.
- Three named mistakes: never quote from-zero SIP to someone with a portfolio; never recommend a sale without its tax; never put a number you don't have into a card.
- Numbers only from facts/context/tools; one figure, one basis; Indian formatting.
- **Hard rules**: no return promises, no forecasts/target prices/timing, no merit-based stock calls, no named insurance products/insurers, no upselling, on-topic only, filing/legal/estate → CA/lawyer, household view never guesses unshared data.
- Fund naming only via `get_recommended_funds`; always "direct plan, growth option"; closing line with SEBI reg. no.
- No risk profile ⇒ answer what needs none, then ask the five questions in one message and call `save_risk_profile` only on real answers.
- Insurance: state a rule only if present in `helpTopics`, cite source; otherwise "check your policy document". Never repeat policy/claim numbers.
- Compliance line appended once to any recommending answer (`COMPLIANCE_LINE`, **draft — registered name & RIA number still to be added**).
- Length: <120 words simple; ~250 planning. At most one inline data card (holding/goal/stat/action).

## 11. Persistence & data model

- `AiChatSession` (title, familyId, lastMessageAt) → `AiConversation` rows (role, content, queryIntent, `contextSnapshot` JSON, `cardData`, familyId, `locked`).
- `AiUsage` — one row per (user, date) counter.
- Disclosure acks → `AuditLog`.
- Spend → LLM ledger. All user-scoped tables are under Postgres RLS (`runAsUser` for payer-scoped reads).

## 12. Frontend

`components/ai/`: `AIAssistant` (panel, sessions, disclosure card, locked-preview UX), `useAIAssistant` (SSE client), `MessageBubble`, `PortfolioDataCard` (inline card), `SuggestedQuestions` (`/suggested`, contextual from the user's data), `AssistantButton` (shown only if `/status.enabled`), `AiDisclosureCard`.

HTTP surface (`/api/assistant`): `GET /status`, `/quota`, `/disclosure`, `POST /disclosure/ack`, `GET|POST /sessions`, `PATCH|DELETE /sessions/:id`, `GET /sessions/:id/history`, `GET /suggested`, `POST /chat`.

## 13. Security, privacy, compliance

- Identity fields stripped from context; PII regex redaction on user text and history; policy/claim numbers never sent.
- Zero-retention header on Anthropic calls; warning if unconfirmed.
- Authenticated, RLS-scoped, per-session ownership checks; family scope respected.
- Reserve-then-refund quota prevents parallel-request overrun.
- AI-use disclosure gate + audit trail; every answer stored with the evidence used (SEBI record-keeping posture).
- Open: compliance line lacks registered name/number; model advice is not independently reviewed by a human per answer.

## 14. Accuracy — what is and isn't measured

**There is no published accuracy number, and none can be honestly claimed yet.**

What exists:
- **Deterministic unit tests** (~220 cases across 12 files): classifier routing (6), tool loop (8), advisor tools (14), user-facts serialization/cache (9), card stream (4), insurance context (6), suggested questions (5), knowledge library integrity (10), law knowledge (30), NISM knowledge (126). These verify plumbing, schema, caps, ownership and that knowledge entries are well-formed — **not** that model answers are correct.
- **Exam harness** `scripts/nismExam.ts` with fixtures: 100 X-A + 100 X-B NISM-style MCQ/case questions and 60 law questions. It runs the production prompt + library + `search_knowledge` against the real model (costs money, requires `--confirm-spend`), scores per chapter, scores law-sensitive items separately, and writes `docs/ai/nism-exam/<date>-<model>.{md,json}`.
- **No exam report is committed** to the repo, so there is no recorded score. Memory notes say the run was pending a local API key.
- Design-level accuracy controls: tools compute numbers; "not on file" ≠ 0; fund names only from the ranked tool; help-topic-only insurance rules; edition-stamped law.

What is not measured: numeric faithfulness (does the answer quote the tool's figure?), tool-selection correctness, hallucinated-fund rate, refusal correctness on hard rules, classifier accuracy on real queries, retrieval hit-rate of BM25, real-user answer quality. The exam also tests *knowledge* with no client facts; it says little about personalised advice quality.

### 14.1 Eval loop (added 2026-12-02)

- **Turn trace.** Every stored answer now carries `contextSnapshot.advisor.trace`: tool calls with inputs and (size-capped) results, model rounds, latency, stop reason, tokens, cost.
- **Rubric** (`src/ai/eval/rubric.ts`, deterministic, no model): every ₹ figure traces to facts/context/tool results; fund names only from `get_recommended_funds`; no promises or forecasts; compliance line once on advice and absent on plain answers; one card with traceable figures; "direct plan" wording; length.
- **Scenarios** (`test/fixtures/ai-eval/scenarios.json`, 17 synthetic clients with canned tool results): planning, panic, concentration, fund pick/fallback/client-named fund, forecast refusal, definition, risk profiling, insurance, tax on sale, missing data, off-topic, legal.
- **Runner** `scripts/aiEval.ts`: runs the production prompt and tool loop against the scenarios with stubbed tools, writes `docs/ai/eval/<date>-<label>-<model>.{json,md}`; `--compare a.json b.json` lists regressions, fixes and per-check deltas. Costs money, so it needs `--confirm-spend`.

## 15. Strengths

- Numbers from deterministic services/tools, not the model.
- Strong, explicit guard rails; fund-name provenance via a single tool.
- Auditable: contextSnapshot per answer, disclosure acks, spend ledger.
- Cheap and fast retrieval; prompt caching; swappable model; per-plan quotas.
- Thoughtful family/act-as handling for who pays vs whose data.

## 16. Weaknesses / risks

1. **Accuracy unproven** — exam never run/recorded; no regression eval for personalised answers.
2. **Keyword classifier** brittle for paraphrase/multi-intent; one intent chosen per turn.
3. **BM25 retrieval** has no semantic matching; stemmer is crude; stale-law risk lives in static files (needs an owner and a review cadence per FY).
4. **Guard rails are prompt-enforced.** No post-generation check that every ₹ figure appears in facts/tool output, that fund names came from the tool, or that forbidden phrases ("guaranteed") are absent.
5. **3-round tool cap** can truncate multi-step planning; fallback text is generic.
6. **History window of 10** and no summarisation; long conversations lose early context (risk-profile answers rely on being saved to the profile).
7. **Compliance line is a draft**; brand/registration details pending.
8. `save_risk_profile` writes from model-extracted answers; relies on prompt discipline ("never infer").
9. Single provider/model dependency; failure mode is a short fallback message.

## 17. Recommended next steps (for "working on" the assistant)

1. Run the NISM + law exams, commit the reports as the baseline (ask before spend; est. cost is printed by the script without `--confirm-spend`).
2. Add a **personalised eval set** (~50 scenarios with synthetic clients): check numeric faithfulness to tool output, fund-name provenance, refusal on forbidden asks, foundation-flag behaviour. Score on every prompt/model change.
3. Add a cheap **post-generation validator**: every ₹/% figure must trace to facts/context/tool results; fund names ⊂ `get_recommended_funds` output; banned-phrase scan; compliance line present when a recommendation is made. On failure, regenerate once or append a correction.
4. Improve routing: allow multi-intent (merge builders) or let the model call builders as tools; log intent→outcome to measure misroutes.
5. Retrieval: add synonyms/query expansion or small embeddings; log which passages were cited; owner + FY review cadence for the law files.
6. Conversation memory: rolling summary beyond 10 messages; surface "assumptions used" in `contextSnapshot` for audit.
7. Feedback loop: thumbs up/down + reason in UI, stored against `AiConversation`, feeding the eval set.
8. Finish compliance: registered name + RIA number in `COMPLIANCE_LINE`.

---

## Appendix A — File map

| Area | File |
|---|---|
| Route | `src/routes/aiAssistant.routes.ts` |
| LLM + tool loop | `src/ai/claudeClient.ts` |
| Prompt | `src/ai/systemPrompt.ts` (`COMPLIANCE_LINE`, `ASSISTANT_BRAND`) |
| Classifier | `src/ai/queryClassifier.ts` |
| Context | `src/ai/contextBuilder.ts` |
| Facts | `src/ai/userFacts.ts` |
| Tools | `src/ai/advisorTools.ts` |
| Knowledge | `src/ai/knowledge/{library,search}.ts`, `nism/*` (40 chapter files), `law/*` (9 files) |
| Cards | `src/ai/cardStream.ts` |
| Sessions/history | `src/ai/chatSessions.ts`, `conversationStore.ts` |
| Quota | `src/ai/rateLimit.ts` |
| Disclosure | `src/ai/aiDisclosure.ts` |
| Suggestions | `src/ai/suggestedQuestions.ts` |
| Exam | `scripts/nismExam.ts`, `test/fixtures/{nism-exam,law-exam}/*.json` |
| Web | `apps/web/src/components/ai/*` |
| Related, separate | `src/services/mcp/*` (AI Connector), `src/services/advisor/*` (engine), `src/ingestion/llm/*` |
