import type { Request, Response } from 'express';
import { z } from 'zod';
import { ITEM_SHARE_TYPES, type PlanTierValue } from '@everypaisa/shared';
import { UnauthorizedError } from '../lib/errors.js';
import { ok } from '../lib/response.js';
import { writeAuditLog } from '../lib/audit.js';
import { getItemAudience, listMyItemShares, setItemAudience } from '../services/family/itemShare.service.js';

const params = z.object({ entityType: z.enum(ITEM_SHARE_TYPES), entityId: z.string().min(1).max(64) });
const body = z.object({ audience: z.enum(['FAMILY', 'ONLY_ME']) }).strict();

/** GET /api/shares/mine: every item I have kept private. */
export async function listMySharesHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  ok(res, await listMyItemShares(req.user.id));
}

/** GET /api/shares/:entityType/:entityId */
export async function getShareHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const p = params.parse(req.params);
  ok(res, { ...p, audience: await getItemAudience(req.user.id, p.entityType, p.entityId) });
}

/** PUT /api/shares/:entityType/:entityId { audience }. Owner only; ONLY_ME needs the privacy plan. */
export async function putShareHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const p = params.parse(req.params);
  const { audience } = body.parse(req.body);
  const saved = await setItemAudience(req.user.id, req.user.plan as PlanTierValue, p.entityType, p.entityId, audience);
  await writeAuditLog({
    userId: req.user.id,
    action: 'item_share_changed',
    resource: `${p.entityType}:${p.entityId}`,
    metadata: { audience },
    req,
  });
  ok(res, saved);
}
