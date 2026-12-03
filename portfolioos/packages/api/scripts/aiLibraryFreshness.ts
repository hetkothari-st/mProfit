/**
 * List library entries whose as-of date is a year or more old.
 *
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiLibraryFreshness.ts [--strict] [--json]
 *
 * --strict exits 1 when anything is stale. The weekly workflow
 * (.github/workflows/ai-library-freshness.yml) runs it and keeps one issue open
 * while entries need re-verifying, so nobody has to remember to look.
 */
import { KNOWLEDGE_LIBRARY } from '../src/ai/knowledge/library.js';
import { staleEntries, STALE_AFTER_MONTHS } from '../src/ai/knowledge/freshness.js';

const stale = staleEntries(KNOWLEDGE_LIBRARY);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(stale, null, 2));
} else if (stale.length === 0) {
  console.log(`All dated library entries are under ${STALE_AFTER_MONTHS} months old.`);
} else {
  console.log(`${stale.length} entries are ${STALE_AFTER_MONTHS}+ months past their as-of date; re-verify against the primary source:\n`);
  for (const e of stale) console.log(`- ${e.id} (as of ${e.asOf}, ${e.ageMonths} months): ${e.title}`);
}
if (process.argv.includes('--strict') && stale.length > 0) process.exitCode = 1;
