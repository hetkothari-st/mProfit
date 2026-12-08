import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../middleware/authenticate.js';
import { asyncHandler } from '../middleware/validate.js';
import { requireSecondFactor } from '../lib/professionalMfa.js';
import { ok } from '../lib/response.js';
import { writeAuditLog } from '../lib/audit.js';
import { getRouterState, setRouter } from '../ai/llm/routerAdmin.js';

/**
 * /api/admin/ai-router — read or change which models answer the assistant.
 * Gated like the other admin tools: ADMIN role plus a second-factor session. It
 * moves cost and, through `adviceApproved`, which models may give advice, so
 * every change leaves an AuditLog row. The gate is structural (router.use).
 */
export const adminAiRouterRouter = Router();
adminAiRouterRouter.use(authenticate, requireRole('ADMIN'), requireSecondFactor('admin tools'));

const body = z.union([
  z.object({ preset: z.enum(['tiered', 'off']) }).strict(),
  z.object({ config: z.unknown() }).strict(),
]);

adminAiRouterRouter.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    ok(res, await getRouterState());
  }),
);

adminAiRouterRouter.put(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const change = body.parse(req.body);
    const next = await setRouter(change);
    await writeAuditLog({
      userId: req.user!.id,
      action: 'ai_router_changed',
      resource: 'AppSetting:llm.assistant_router',
      metadata: { change: 'preset' in change ? change.preset : 'custom', enabled: next.enabled, tiers: next.tiers },
      req,
    });
    ok(res, next);
  }),
);
