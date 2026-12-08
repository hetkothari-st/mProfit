/**
 * AI assistant evaluation loop.
 *
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts                       # estimate only
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts --confirm-spend [--label baseline] [--model REF] [--router-config cfg.json [--route]]
 *       [--from-feedback [--since 2026-12-01]]   # also replay clients' rated questions; report stays in .local/
 *       [--tag funds] [--id passive-income] [--concurrency 3]
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiEval.ts --compare docs/ai/eval/a.json docs/ai/eval/b.json
 *
 * Each scenario in test/fixtures/ai-eval/scenarios.json (synthetic client,
 * canned tool results) runs through the production system prompt, user-turn
 * layout and tool loop, with the tools stubbed from the scenario — so no
 * database, and every run sees identical data. Answers are scored by the
 * deterministic rubric (src/ai/eval/rubric.ts) plus each scenario's own
 * expectations, and written to docs/ai/eval/<date>-<label>.{json,md}.
 *
 * It calls the real model, so it costs money and refuses without --confirm-spend.
 * --compare needs no key: it diffs two saved reports (regressions, fixes,
 * per-check deltas) so every prompt / model / tool change is an A/B on the
 * same scenarios.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildFeedbackScenarios, personaFrom } from '../src/ai/eval/feedbackScenarios.js';
import {
  buildReport,
  compareReports,
  scoreScenario,
  type EvalReport,
  type Scenario,
  type ScenarioResult,
  type ScenarioRun,
} from '../src/ai/eval/scenario.js';

const EST_USD_PER_SCENARIO = 0.03;

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function loadScenarios(argv: string[]): Scenario[] {
  let all = JSON.parse(
    readFileSync(fileURLToPath(new URL('../test/fixtures/ai-eval/scenarios.json', import.meta.url)), 'utf8'),
  ) as Scenario[];
  const tag = arg(argv, 'tag');
  if (tag) all = all.filter((s) => s.tags.includes(tag));
  const id = arg(argv, 'id');
  if (id) all = all.filter((s) => s.id === id);
  return all;
}

/**
 * --from-feedback: add a scenario for every replayable question clients have
 * rated, straight from the database. Nothing to export, review or write by hand.
 */
async function feedbackScenarios(argv: string[], base: Scenario[]): Promise<Scenario[]> {
  const { prisma } = await import('../src/lib/prisma.js');
  const { runAsSystem } = await import('../src/lib/requestContext.js');
  const { toItem } = await import('./aiFeedbackExport.js');
  const since = arg(argv, 'since') ? new Date(arg(argv, 'since')!) : null;
  try {
    const rows = await runAsSystem(() =>
      prisma.aiConversation.findMany({
        where: { role: 'ASSISTANT', feedbackRating: { not: null }, ...(since ? { feedbackAt: { gte: since } } : {}) },
        orderBy: { feedbackAt: 'desc' },
        take: 500,
      }),
    );
    const items = [];
    for (const r of rows) {
      const q = await runAsSystem(() =>
        prisma.aiConversation.findFirst({
          where: { sessionId: r.sessionId, role: 'USER', createdAt: { lt: r.createdAt } },
          orderBy: { createdAt: 'desc' },
          select: { content: true },
        }),
      );
      items.push(toItem(r, q?.content ?? ''));
    }
    const built = buildFeedbackScenarios(items, personaFrom(base), base);
    console.log(`${rows.length} rated answers → ${built.length} replayable scenarios`);
    return built;
  } finally {
    await prisma.$disconnect();
  }
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

export function reportMarkdown(r: EvalReport, costUsd: number): string {
  const lines = [
    `# AI assistant eval — ${r.label} (${r.model}, ${r.date})`,
    '',
    `- Scenarios fully passing: ${r.okCount} / ${r.scenarios}. Mean check score: ${pct(r.meanScore)}.`,
    `- Avg latency ${r.avgLatencyMs} ms, avg model calls ${r.avgRounds}, approx cost $${costUsd.toFixed(2)}.`,
    '',
    '## By rubric check',
    '',
    '| Check | Pass |',
    '| --- | --- |',
    ...Object.entries(r.byCheck).map(([k, v]) => `| ${k} | ${v.pass} / ${v.n} |`),
    '',
    '## By tag',
    '',
    '| Tag | Fully passing |',
    '| --- | --- |',
    ...Object.entries(r.byTag).map(([k, v]) => `| ${k} | ${v.ok} / ${v.n} |`),
    '',
    '## Failures',
    '',
  ];
  for (const s of r.results.filter((x) => !x.ok)) {
    const fails = [...s.rubric.checks, ...s.expectations].filter((c) => !c.pass);
    lines.push(
      `### ${s.id}`,
      '',
      ...fails.flatMap((c) => c.details.map((d) => `- ${c.id}: ${d}`)),
      '',
      `> ${s.run.answer.replace(/\n+/g, ' ').slice(0, 400)}`,
      '',
    );
  }
  return lines.join('\n');
}

async function runScenarios(
  argv: string[],
  scenarios: Scenario[],
): Promise<{ results: ScenarioResult[]; model: string; costUsd: number }> {
  // Loaded only after the spend guard, so the estimate and --compare need no API key.
  const { loadScriptRouter, pickScriptModel } = await import('./lib/aiModel.js');
  const { routeTurn } = await import('../src/ai/llm/router.js');
  const { providerFor, modelSpec, costUsd } = await import('../src/ai/llm/registry.js');
  const { AI_ASSISTANT_SYSTEM_PROMPT } = await import('../src/ai/systemPrompt.js');
  const { ADVISOR_TOOLS, runAdvisorTool } = await import('../src/ai/advisorTools.js');
  const { buildUserTurn, runAdvisorTurn, parseResponseForCard } = await import('../src/ai/claudeClient.js');
  const { knowledgeForTurn } = await import('../src/ai/knowledge/search.js');
  const { classifyQuery } = await import('../src/ai/queryClassifier.js');

  // --route: let the router pick each scenario's model from the config's tiers
  // (needs --router-config with routing enabled). Otherwise one model for all.
  const routed = argv.includes('--route');
  const fixed = routed ? null : await pickScriptModel(argv);
  const routerCfg = await loadScriptRouter(argv);
  const model = routed ? `routed:${Object.keys(routerCfg.models).join('+')}` : fixed!.spec.model;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let costTotal = 0;

  const runOne = async (s: Scenario): Promise<ScenarioRun> => {
    const classified = classifyQuery(s.question);
    const userTurn = buildUserTurn(
      s.question,
      {
        queryIntent: classified.intent,
        userQuery: s.question,
        userProfile: {},
        relevantData: {},
        scope: { kind: 'personal', familyId: null, role: null, readableUserIds: [] },
        formattingHints: { currency: 'INR', numberFormat: 'indian', responseLength: 'medium' },
      },
      { factsText: s.factsText, facts: null, financialYear: '2026-27', knowledge: knowledgeForTurn(s.question) },
    );
    const toolResults: Record<string, unknown> = {};
    const started = Date.now();
    let provider = fixed?.provider;
    let spec = fixed?.spec;
    let tier: string | undefined;
    if (routed) {
      const route = routeTurn(routerCfg, { query: classified, historyLength: s.history?.length ?? 0, noRiskProfile: /risk profile: not on file/i.test(s.factsText) });
      tier = route.tier;
      for (const c of route.candidates) {
        const res = providerFor(routerCfg, c);
        if (res.ok) {
          provider = res.provider;
          spec = modelSpec(routerCfg, c.ref)!;
          break;
        }
      }
      if (!provider || !spec) throw new Error('no usable model for this scenario');
    }
    const turn = runAdvisorTurn({
      provider: provider!,
      model: spec!.model,
      system: AI_ASSISTANT_SYSTEM_PROMPT,
      tools: ADVISOR_TOOLS,
      messages: [...(s.history ?? []), { role: 'user' as const, content: userTurn }],
      maxRounds: 3,
      execTool: async (name, input) => {
        // The library needs no database, so its tools run for real: the eval then
        // exercises the same catalogue → search → read path production uses.
        if (['search_knowledge', 'list_library', 'search_library', 'read_library'].includes(name)) {
          const out = await runAdvisorTool(name, input, { userId: 'ai-eval', facts: null, financialYear: '2026-27' });
          toolResults[name] = out.result;
          return out;
        }
        if (name in s.tools) {
          toolResults[name] = s.tools[name];
          return { ok: true, result: s.tools[name] };
        }
        return { ok: false, result: { error: 'This tool has no data in this scenario.' } };
      },
    });
    let step = await turn.next();
    while (!step.done) step = await turn.next();
    const r = step.value;
    tokens.input += r.usage.inputTokens;
    tokens.output += r.usage.outputTokens;
    tokens.cacheRead += r.usage.cacheReadTokens;
    tokens.cacheWrite += r.usage.cacheWriteTokens;
    costTotal += Number(costUsd(spec!, r.usage));
    const { cleanText, card } = parseResponseForCard(r.fullText);
    return {
      answer: cleanText,
      rawText: r.fullText,
      card: card as ScenarioRun['card'],
      toolsCalled: r.toolCalls.map((c) => c.name),
      toolResults,
      rounds: r.rounds,
      model: spec!.ref,
      tier,
      latencyMs: Date.now() - started,
      tokens: {
        input: r.usage.inputTokens,
        output: r.usage.outputTokens,
        cacheRead: r.usage.cacheReadTokens,
        cacheWrite: r.usage.cacheWriteTokens,
      },
    };
  };

  const results: ScenarioResult[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < scenarios.length) {
      const s = scenarios[next++]!;
      let result: ScenarioResult;
      try {
        result = scoreScenario(s, await runOne(s));
      } catch (err) {
        // A failed call is a failed scenario, not a crashed run.
        const message = err instanceof Error ? err.message : String(err);
        result = scoreScenario(s, {
          answer: `[error] ${message}`,
          rawText: '',
          card: null,
          toolsCalled: [],
          toolResults: {},
          rounds: 0,
          model: 'none',
          latencyMs: 0,
          tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        });
        result.ok = false;
        result.expectations.push({ id: 'expectation', pass: false, details: [`run failed: ${message}`] });
      }
      results.push(result);
      console.log(`[${++done}/${scenarios.length}] ${s.id} ${result.ok ? 'ok' : 'FAIL'} (${result.passed}/${result.total})`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Number(arg(argv, 'concurrency') ?? 3)) }, worker));
  results.sort((a, b) => scenarios.findIndex((s) => s.id === a.id) - scenarios.findIndex((s) => s.id === b.id));
  return { results, model, costUsd: costTotal };
}

/** Returns the process exit code: 0 done, 2 refused (no --confirm-spend), 1 bad input, 3 regressions found. */
export async function main(argv: string[]): Promise<number> {
  const cmp = argv.indexOf('--compare');
  if (cmp >= 0) {
    const [a, b] = [argv[cmp + 1], argv[cmp + 2]];
    if (!a || !b) {
      console.error('Usage: --compare <before.json> <after.json>');
      return 1;
    }
    const before = JSON.parse(readFileSync(a, 'utf8')) as EvalReport;
    const after = JSON.parse(readFileSync(b, 'utf8')) as EvalReport;
    const c = compareReports(before, after);
    console.log(
      `Mean score ${pct(before.meanScore)} → ${pct(after.meanScore)} (${c.meanScoreDelta >= 0 ? '+' : ''}${pct(c.meanScoreDelta)})`,
    );
    console.log(`Fully passing ${before.okCount} → ${after.okCount}`);
    console.log(`Regressions: ${c.regressions.join(', ') || 'none'}`);
    console.log(`Fixes: ${c.fixes.join(', ') || 'none'}`);
    for (const [k, v] of Object.entries(c.checkDeltas)) if (v !== 0) console.log(`  ${k}: ${v > 0 ? '+' : ''}${pct(v)}`);
    return c.regressions.length > 0 ? 3 : 0;
  }

  let scenarios = loadScenarios(argv);
  const fromFeedback = argv.includes('--from-feedback');
  if (fromFeedback) scenarios = [...scenarios, ...(await feedbackScenarios(argv, loadScenarios([])))];
  if (!argv.includes('--confirm-spend')) {
    console.log(
      `${scenarios.length} scenarios, estimated cost about $${(scenarios.length * EST_USD_PER_SCENARIO).toFixed(2)} on the assistant model.\n` +
        'This calls the real model. Re-run with --confirm-spend to go ahead.',
    );
    return 2;
  }
  const { results, model, costUsd } = await runScenarios(argv, scenarios);
  const date = new Date().toISOString().slice(0, 10);
  const label = arg(argv, 'label') ?? 'run';
  const report = buildReport(label, model, date, results);
  // Feedback-derived reports echo real clients' questions, so they stay in the git-ignored .local/.
  const outDir = fromFeedback
    ? fileURLToPath(new URL('../.local/ai-eval/', import.meta.url))
    : fileURLToPath(new URL('../../../../docs/ai/eval/', import.meta.url));
  mkdirSync(outDir, { recursive: true });
  const stem = `${date}-${label}-${model}`.replace(/[^A-Za-z0-9._+-]+/g, "_");
  writeFileSync(`${outDir}${stem}.json`, `${JSON.stringify({ ...report, costUsd }, null, 2)}\n`);
  writeFileSync(`${outDir}${stem}.md`, reportMarkdown(report, costUsd));
  console.log(`\n${report.okCount}/${report.scenarios} fully passing; mean ${pct(report.meanScore)}; ~$${costUsd.toFixed(2)}`);
  console.log(`Report: ${fromFeedback ? '.local/ai-eval' : 'docs/ai/eval'}/${stem}.md`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
}
