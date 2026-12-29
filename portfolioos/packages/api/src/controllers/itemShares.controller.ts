import type { Request, Response } from 'express';
import { z } from 'zod';
import { ITEM_SHARE_TYPES, type PlanTierValue } from '@everypaisa/shared';
import { UnauthorizedError } from '../lib/errors.js';
import { ok } from '../lib/response.js';
import { writeAuditLog } from '../lib/audit.js';
import { bulkSetAudience, getItemAudience, listMyItemShares, setItemAudience } from '../services/family/itemShare.service.js';

const params = z.object({ entityType: z.enum(ITEM_SHARE_TYPES), entityId: z.string().min(1).max(64) });
const audienceField = z.enum(['FAMILY', 'ONLY_ME', 'SPECIFIC']);
const granteeField = z.array(z.string().min(1).max(64)).max(50).optional();
const body = z.object({ audience: audienceField, granteeUserIds: granteeField }).strict();
const bulkBody = z.object({ entityType: z.enum(ITEM_SHARE_TYPES), audience: audienceField, granteeUserIds: granteeField }).strict();

/** GET /api/shares/mine: every item I have restricted, with a label and who it is shared with. */
export async function listMySharesHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  ok(res, await listMyItemShares(req.user.id));
}

/** GET /api/shares/:entityType/:entityId */
export async function getShareHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const p = params.parse(req.params);
  ok(res, await getItemAudience(req.user.id, p.entityType, p.entityId));
}

/** PUT /api/shares/:entityType/:entityId { audience, granteeUserIds? }. Owner only; restricting needs the privacy plan. */
export async function putShareHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const p = params.parse(req.params);
  const { audience, granteeUserIds } = body.parse(req.body);
  const saved = await setItemAudience(req.user.id, req.user.plan as PlanTierValue, p.entityType, p.entityId, audience, granteeUserIds);
  await writeAuditLog({
    userId: req.user.id,
    action: 'item_share_changed',
    resource: `${p.entityType}:${p.entityId}`,
    metadata: { audience, grantees: saved.granteeUserIds?.length ?? 0 },
    req,
  });
  ok(res, saved);
}

/** POST /api/shares/bulk { entityType, audience, granteeUserIds? }: every item of that type I own. */
export async function bulkShareHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const b = bulkBody.parse(req.body);
  const result = await bulkSetAudience(req.user.id, req.user.plan as PlanTierValue, b.entityType, b.audience, b.granteeUserIds);
  await writeAuditLog({
    userId: req.user.id,
    action: 'item_share_changed',
    resource: `${b.entityType}:*`,
    metadata: { audience: b.audience, bulk: true, count: result.count, grantees: b.granteeUserIds?.length ?? 0 },
    req,
  });
  ok(res, result);
}
