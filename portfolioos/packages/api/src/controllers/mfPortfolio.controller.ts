/**
 * HTTP surface for the two MF-analytics reads that `mfAnalytics.controller.ts`
 * deliberately cannot host (`07-IMPLEMENTATION-PLAN.md` Task 4.3):
 *
 *  - `GET /api/mf-analytics/portfolio`   — the caller's own `MfPortfolioAnalysisDto`.
 *
 * The scoring methodology is deliberately NOT published by any endpoint.
 *
 * **Why a second controller rather than two more handlers in the first one.**
 * The header of `mfAnalytics.controller.ts` states, as an invariant a reader is
 * meant to rely on, that every table behind it is shared market data: absent
 * from `USER_SCOPED_MODELS`, carrying no RLS policy, and therefore containing
 * "no `userId` filter and no `runAsUser` wrapper anywhere below". The portfolio
 * analysis is the exact opposite — it reads `HoldingProjection`, `Transaction`
 * and `Goal` under the caller's RLS context and fans out across family members.
 * Putting it in that file would make its header a lie, and the next person to
 * add a handler there would inherit the wrong mental model. The two concerns
 * get two files and the header of each stays true.
 *
 * Same three constraints as the reference controller otherwise:
 *
 * 1. **No hand-written response shape for the portfolio read.**
 *    `computeMfPortfolioAnalysis` already returns `MfPortfolioAnalysisDto` from
 *    `@everypaisa/shared`; the handler hands it to `ok()` untouched. Nothing
 *    here re-serialises a numeric — every `Money`, `Ratio` and `Pct` in that
 *    DTO is already a Decimal string, and a round trip through `JSON.parse`
 *    would be the IEEE-754 loss the brands exist to prevent (CONTEXT.md §16.1).
 *
 * 2. **It does not compute** beyond assembling constants. The one piece of
 *    arithmetic below is the rating-bucket widths, and it is done in `Decimal`
 *    for a reason spelled out at `ratingBuckets`.
 *
 * 3. **The scope is resolved once, by `getEffectiveScope`, and passed down.**
 *    `readableUserIds` is not on its own an authorisation decision; the service
 *    applies the caps too (CONTEXT.md §6). This file makes no visibility
 *    decision of its own.
 */

import type { Request, Response } from 'express';
import type { MfPortfolioAnalysisDto } from '@everypaisa/shared';

import { ok } from '../lib/response.js';
import { UnauthorizedError } from '../lib/errors.js';
import { parseFamilyId } from '../lib/familyHeader.js';
import { getEffectiveScope } from '../services/family/familyScope.service.js';
import { computeMfPortfolioAnalysis } from '../services/mf/mfAnalytics/mfPortfolioAnalysis.service.js';

// ---------------------------------------------------------------------------
// Portfolio analysis (`04-PORTFOLIO-ANALYSIS.md`, Task 4.3)
// ---------------------------------------------------------------------------

/**
 * `GET /api/mf-analytics/portfolio`
 *
 * Read-only. There is no write path here and none is planned on this route:
 * persisting a run onto `MfAnalysisRun` belongs to the analysis engine
 * (Task 5.4), which another agent owns. A page that called this endpoint and a
 * page that read a persisted run must therefore be able to show the same
 * numbers, which is why `runId` comes back as the service's `UNPERSISTED_RUN_ID`
 * sentinel rather than as a plausible-looking id resolving to nothing.
 *
 * `X-Viewing-As-Family` (or `?familyId=`) selects the household view. The
 * header is re-verified inside `getEffectiveScope`, which throws
 * `ForbiddenError` for a forged one — the client's selection is a request, not
 * a grant.
 */
export async function getPortfolioAnalysis(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const scope = await getEffectiveScope(req.user.id, { familyId: parseFamilyId(req) });
  const dto: MfPortfolioAnalysisDto = await computeMfPortfolioAnalysis(scope);
  ok(res, dto);
}
