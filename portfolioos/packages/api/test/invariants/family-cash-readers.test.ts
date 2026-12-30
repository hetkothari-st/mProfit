/**
 * Every source file that resolves a family scope (`readableUserIds` / `getEffectiveScope(`) is a place
 * where one member's data can reach another. A member who keeps a bank account private must also have
 * their CASH rows hidden there (per-item-sharing-spec.md section 15), and missing one path is a leak.
 *
 * This test pins the set of such files. A NEW file appearing here fails the test: review it for bank
 * accounts, CASH holdings/transactions and cash flows, then add it below with the reason it is safe.
 * Touching the list is the review step; it is not a formality.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', '..', 'src');

const REVIEWED: Record<string, string> = {
  'services/family/familyScope.service.ts': 'defines the scope; reads nothing',
  'services/family/familyAggregate.service.ts': 'member caps come from capsWithHiddenItems (CASH out of assetClasses, bank accounts filtered)',
  'services/analytics/dashboard.service.ts': 'bank accounts filtered by notHidden; CASH leaves via capsWithHiddenItems',
  'services/holdings/portfolio.service.ts': 'hideCashFrom on every per-portfolio read; list aggregates and counts use ownersWithCashHidden',
  'services/holdings/transaction.service.ts': 'fan-out and shared-portfolio reads drop CASH of members who hide a bank account',
  'services/reports/reportSubjects.ts': 'withholds a member who keeps anything private (hasAnyHidden covers BANK_ACCOUNT)',
  'services/mcp/people.ts': 'only lists who can be shared; the tools filter in services/mcp/server.ts and tools/*',
  'services/mf/mfAnalytics/mfAnalysisEngine.service.ts': 'mutual funds only; no CASH or bank rows',
  'services/mf/mfAnalytics/mfPortfolioAnalysis.service.ts': 'mutual funds only; no CASH or bank rows',
  'controllers/mfPortfolio.controller.ts': 'mutual funds only; no CASH or bank rows',
  'ai/contextBuilder.ts': 'family totals come from the dashboard; the rest reads the caller\'s own data',
  'ai/userFacts.ts': 'family totals come from the dashboard; bank rows read are the caller\'s own',
  'routes/aiAssistant.routes.ts': 'passes the scope through to contextBuilder',
  'ai/claudeClient.privacy.test.ts': 'a test file that mentions the scope field',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('family scope readers have all been reviewed for hidden bank accounts and cash', () => {
  const found = sourceFiles(SRC)
    .filter((f) => /readableUserIds|getEffectiveScope\(/.test(readFileSync(f, 'utf8')))
    .map((f) => relative(SRC, f).split(sep).join('/'))
    .sort();

  it('no new file reads a family scope without being reviewed', () => {
    const unreviewed = found.filter((f) => !(f in REVIEWED));
    expect(unreviewed, `New family-scope reader(s): ${unreviewed.join(', ')}. Review for bank accounts and CASH, then add to REVIEWED.`).toEqual([]);
  });

  it('the reviewed list has no stale entries', () => {
    expect(Object.keys(REVIEWED).filter((f) => !found.includes(f))).toEqual([]);
  });
});
