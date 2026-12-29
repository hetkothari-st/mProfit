/**
 * Per-item family privacy: ONLY_ME rows. See per-item-sharing-spec.md.
 *
 * Read side: `getHiddenItems(ownerId)` returns the ids the owner has marked ONLY_ME, and the
 * family read paths exclude them from every OTHER member's slice. It is read in the OWNER's
 * RLS context on purpose: a viewer can never read this table, and the ids are used to filter,
 * never returned to the viewer.
 *
 * Write side: only the item's owner can restrict it, and only items of the owner's own.
 */
import { hasFeature, isItemShareType, ITEM_SHARE_TYPES, type ItemShareAudienceWire, type ItemShareType, type ItemShareWire, type PlanTierValue } from '@everypaisa/shared';
import { prisma } from '../../lib/prisma.js';
import { runAsSystem, runAsUser } from '../../lib/requestContext.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { hasEffectiveFeature } from '../../lib/effectivePlan.js';

export type HiddenItems = Partial<Record<ItemShareType, readonly string[]>>;

export const NO_HIDDEN: HiddenItems = {};

/** The ids `ownerUserId` keeps to themselves, by type. Empty object when nothing is restricted. */
export async function getHiddenItems(ownerUserId: string): Promise<HiddenItems> {
  const rows = await runAsUser(ownerUserId, () =>
    prisma.itemShare.findMany({
      where: { userId: ownerUserId, audience: 'ONLY_ME' },
      select: { entityType: true, entityId: true },
    }),
  );
  const out: Partial<Record<ItemShareType, string[]>> = {};
  for (const r of rows) {
    if (!isItemShareType(r.entityType)) continue;
    (out[r.entityType] ??= []).push(r.entityId);
  }
  return out;
}

/** True when this member has restricted anything of any type. */
export function hasAnyHidden(h: HiddenItems | undefined): boolean {
  return !!h && ITEM_SHARE_TYPES.some((t) => (h[t]?.length ?? 0) > 0);
}

export function hasHidden(h: HiddenItems | undefined, type: ItemShareType): boolean {
  return (h?.[type]?.length ?? 0) > 0;
}

/** Prisma where-fragment excluding a member's restricted items. `{}` when there are none. */
export function notHidden(h: HiddenItems | undefined, type: ItemShareType): { NOT?: { id: { in: string[] } } } {
  const ids = h?.[type];
  return ids && ids.length > 0 ? { NOT: { id: { in: [...ids] } } } : {};
}

/** Does this item belong to `userId`? Runs in that user's own RLS context. */
async function ownsItem(userId: string, type: ItemShareType, id: string): Promise<boolean> {
  return runAsUser(userId, async () => {
    const where = { id, userId };
    if (type === 'INSURANCE') return (await prisma.insurancePolicy.count({ where })) > 0;
    return (await prisma.loan.count({ where })) > 0;
  });
}

export async function listMyItemShares(userId: string): Promise<ItemShareWire[]> {
  const rows = await runAsUser(userId, () => prisma.itemShare.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }));
  return rows.flatMap((r) =>
    isItemShareType(r.entityType) ? [{ entityType: r.entityType, entityId: r.entityId, audience: 'ONLY_ME' as const }] : [],
  );
}

export async function getItemAudience(userId: string, type: ItemShareType, id: string): Promise<ItemShareAudienceWire> {
  const row = await runAsUser(userId, () =>
    prisma.itemShare.findUnique({ where: { userId_entityType_entityId: { userId, entityType: type, entityId: id } }, select: { id: true } }),
  );
  return row ? 'ONLY_ME' : 'FAMILY';
}

/**
 * Set who can see one of the caller's own items. Going back to FAMILY is never gated (a lapsed
 * plan must not trap anything private). Going to ONLY_ME needs `FAMILY_ITEM_PRIVACY`, on the
 * caller's own plan or on the plan of a family they belong to (decision D6).
 */
export async function setItemAudience(
  callerId: string,
  callerPlan: PlanTierValue,
  type: ItemShareType,
  id: string,
  audience: ItemShareAudienceWire,
): Promise<ItemShareWire> {
  if (!isItemShareType(type)) throw new BadRequestError('Unknown item type.');
  if (audience === 'ONLY_ME' && !(await canRestrictItems(callerId, callerPlan))) {
    throw new ForbiddenError('Keeping an item private from your family needs the PRO_ADVISOR plan, on your account or on a family you belong to.');
  }
  if (!(await ownsItem(callerId, type, id))) throw new NotFoundError('Item not found.');

  await runAsUser(callerId, async () => {
    if (audience === 'FAMILY') {
      await prisma.itemShare.deleteMany({ where: { userId: callerId, entityType: type, entityId: id } });
      return;
    }
    await prisma.itemShare.upsert({
      where: { userId_entityType_entityId: { userId: callerId, entityType: type, entityId: id } },
      create: { userId: callerId, entityType: type, entityId: id, audience: 'ONLY_ME' },
      update: { audience: 'ONLY_ME' },
    });
  });
  return { entityType: type, entityId: id, audience };
}

/** Own plan, or the plan of whoever created any family the caller is an ACTIVE member of. */
export async function canRestrictItems(userId: string, plan: PlanTierValue): Promise<boolean> {
  if (hasFeature(plan, 'FAMILY_ITEM_PRIVACY')) return true;
  // The caller may not be allowed to read the creator's user row; only the two plan columns are selected.
  const payers = await runAsSystem(() =>
    prisma.familyMember.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { family: { select: { createdBy: { select: { plan: true, planExpiresAt: true } } } } },
    }),
  );
  return payers.some((m) => hasEffectiveFeature(m.family.createdBy, 'FAMILY_ITEM_PRIVACY'));
}
