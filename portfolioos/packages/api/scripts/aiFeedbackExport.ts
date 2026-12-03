/**
 * Turn client feedback on assistant answers into material for the eval set.
 *
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiFeedbackExport.ts                 # counts only
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiFeedbackExport.ts --write [--since 2026-12-01] [--rating down|up] [--out DIR]
 *
 * Reads rated answers across all clients (system context), pairs each with the
 * question that prompted it, strips identifiers with the same redaction the
 * model sees, and writes a review file. Default output is `.local/ai-feedback/`
 * under this package, which is git-ignored: this repository is public and
 * these are real clients' conversations, so nothing here is ever committed.
 *
 * The file is a worklist, not scenarios. A scenario needs a *synthetic* client
 * (facts and canned tool results); a reviewer reads each rated answer, decides
 * what went wrong, and writes a scenario in test/fixtures/ai-eval/scenarios.json
 * that reproduces the question on invented numbers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '../src/lib/prisma.js';
import { runAsSystem } from '../src/lib/requestContext.js';
import { redactClientText } from '../src/ai/claudeClient.js';

export interface FeedbackItem {
  rating: 'up' | 'down';
  note: string | null;
  ratedAt: string;
  intent: string | null;
  question: string;
  answer: string;
  tier: string | null;
  model: string | null;
  tools: string[];
  guardFailed: string[];
}

interface Trace {
  route?: { tier?: string; modelRef?: string };
  guard?: { failed?: Array<{ id: string }> };
}

export function toItem(
  row: { feedbackRating: number | null; feedbackNote: string | null; feedbackAt: Date | null; queryIntent: string | null; content: string; contextSnapshot: unknown },
  question: string,
): FeedbackItem {
  const snap = (row.contextSnapshot ?? {}) as { advisor?: { model?: string; toolsUsed?: string[]; trace?: Trace } };
  const adv = snap.advisor ?? {};
  return {
    rating: row.feedbackRating === 1 ? 'up' : 'down',
    note: row.feedbackNote ? redactClientText(row.feedbackNote) : null,
    ratedAt: row.feedbackAt?.toISOString() ?? '',
    intent: row.queryIntent,
    question: redactClientText(question),
    answer: redactClientText(row.content),
    tier: adv.trace?.route?.tier ?? null,
    model: adv.model ?? null,
    tools: adv.toolsUsed ?? [],
    guardFailed: (adv.trace?.guard?.failed ?? []).map((f) => f.id),
  };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const since = arg('since') ? new Date(arg('since')!) : null;
  const only = arg('rating');
  const rows = await runAsSystem(() =>
    prisma.aiConversation.findMany({
      where: {
        role: 'ASSISTANT',
        feedbackRating: only === 'up' ? 1 : only === 'down' ? -1 : { not: null },
        ...(since ? { feedbackAt: { gte: since } } : {}),
      },
      orderBy: { feedbackAt: 'desc' },
      take: 500,
    }),
  );
  const items: FeedbackItem[] = [];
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
  const down = items.filter((i) => i.rating === 'down').length;
  console.log(`${items.length} rated answers (${down} not helpful, ${items.length - down} helpful)`);
  const guarded = items.filter((i) => i.guardFailed.length > 0).length;
  console.log(`${guarded} had a failed grounding check`);
  if (!process.argv.includes('--write')) {
    console.log('Counts only. Add --write to save a review file.');
    return;
  }
  const dir = arg('out') ?? join(import.meta.dirname, '..', '.local', 'ai-feedback');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `feedback-${new Date().toISOString().slice(0, 10)}.json`);
  writeFileSync(file, JSON.stringify(items, null, 2));
  console.log(`Wrote ${file}`);
}

if (process.argv[1]?.endsWith('aiFeedbackExport.ts')) {
  main()
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
