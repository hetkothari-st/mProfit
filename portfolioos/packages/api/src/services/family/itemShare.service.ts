/**
 * Per-item family privacy: ONLY_ME and SPECIFIC rows. See per-item-sharing-spec.md.
 *
 * Read side: `getHiddenItems(ownerId, viewerId)` returns the ids the owner keeps from THIS viewer:
 * everything marked ONLY_ME, plus SPECIFIC items whose list does not include the viewer. The family
 * read paths exclude them from that viewer's slice. It is read in the OWNER's RLS context on
 * purpose: a viewer can never read this table, and the ids are used to filter, never returned.
 *
 * Write side: only the item's owner can restrict it, only items of the owner's own, and a SPECIFIC
 * list may only name people who are ACTIVE members of a family the owner is in.
 */
import { hasFeature, isItemShareType, ITEM_SHARE_TYPES, type ItemShareAudienceWire, type ItemShareType, type ItemShareWire, type PlanTierValue } from '@everypaisa/shared';
import { prisma } from '../../lib/prisma.js';
import { runAsSystem, runAsUser } from '../../lib/requestContext.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { hasEffectiveFeature } from '../../lib/effectivePlan.js';

export type HiddenItems = Partial<Record<ItemShareType, readonly string[]>>;

export const NO_HIDDEN: HiddenItems = {};

/**
 * The ids `ownerUserId` keeps from `viewerUserId`, by type. Empty object when nothing is restricted.
 * A null viewer (nobody in particular) is shown nothing that is restricted.
 */
export async function getHiddenItems(ownerUserId: string, viewerUserId: string | null): Promise<HiddenItems> {
  const rows = await runAsUser(ownerUserId, () =>
    prisma.itemShare.findMany({
      where: {
        userId: ownerUserId,
        OR: [
          { audience: 'ONLY_ME' },
          viewerUserId
            ? { audience: 'SPECIFIC', NOT: { granteeIds: { has: viewerUserId } } }
            : { audience: 'SPECIFIC' },
        ],
      },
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
    if (type === 'BANK_ACCOUNT') return (await prisma.bankAccount.count({ where })) > 0;
    return (await prisma.loan.count({ where })) > 0;
  });
}

/** Labels for the caller's own items, for lists. Read in the caller's context. */
async function labelsFor(userId: string, rows: Array<{ entityType: string; entityId: string }>): Promise<Map<string, string>> {
  const policyIds = rows.filter((r) => r.entityType === 'INSURANCE').map((r) => r.entityId);
  const loanIds = rows.filter((r) => r.entityType === 'LOAN').map((r) => r.entityId);
  const accountIds = rows.filter((r) => r.entityType === 'BANK_ACCOUNT').map((r) => r.entityId);
  const [policies, loans, accounts] = await runAsUser(userId, () =>
    Promise.all([
      policyIds.length ? prisma.insurancePolicy.findMany({ where: { id: { in: policyIds }, userId }, select: { id: true, insurer: true } }) : [],
      loanIds.length ? prisma.loan.findMany({ where: { id: { in: loanIds }, userId }, select: { id: true, lenderName: true } }) : [],
      accountIds.length ? prisma.bankAccount.findMany({ where: { id: { in: accountIds }, userId }, select: { id: true, bankName: true, last4: true, nickname: true } }) : [],
    ]),
  );
  const out = new Map<string, string>();
  for (const p of policies) out.set(`INSURANCE:${p.id}`, p.insurer);
  for (const l of loans) out.set(`LOAN:${l.id}`, l.lenderName);
  for (const a of accounts) out.set(`BANK_ACCOUNT:${a.id}`, a.nickname || `${a.bankName} xxxx${a.last4}`);
  return out;
}

export async function listMyItemShares(userId: string): Promise<ItemShareWire[]> {
  const rows = await runAsUser(userId, () => prisma.itemShare.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }));
  const labels = await labelsFor(userId, rows);
  return rows.flatMap((r) =>
    isItemShareType(r.entityType)
      ? [{
          entityType: r.entityType,
          entityId: r.entityId,
          audience: r.audience as ItemShareAudienceWire,
          ...(r.audience === 'SPECIFIC' ? { granteeUserIds: [...r.granteeIds] } : {}),
          label: labels.get(`${r.entityType}:${r.entityId}`) ?? '',
        }]
      : [],
  );
}

export async function getItemAudience(userId: string, type: ItemShareType, id: string): Promise<ItemShareWire> {
  const row = await runAsUser(userId, () =>
    prisma.itemShare.findUnique({
      where: { userId_entityType_entityId: { userId, entityType: type, entityId: id } },
      select: { audience: true, granteeIds: true },
    }),
  );
  if (!row) return { entityType: type, entityId: id, audience: 'FAMILY' };
  return {
    entityType: type,
    entityId: id,
    audience: row.audience as ItemShareAudienceWire,
    ...(row.audience === 'SPECIFIC' ? { granteeUserIds: [...row.granteeIds] } : {}),
  };
}

/**
 * The people a SPECIFIC list may name: ACTIVE members of a family the caller is also an ACTIVE
 * member of. Anything else (a stranger, someone who left, an id typo) is refused outright rather
 * than silently dropped, so the owner never believes they shared with someone they did not.
 */
async function validGrantees(callerId: string, ids: readonly string[] | undefined): Promise<string[]> {
  const wanted = [...new Set((ids ?? []).filter((x) => x && x !== callerId))];
  if (wanted.length === 0) throw new BadRequestError('Pick at least one person, or choose Only me.');
  const ok = await runAsSystem(() =>
    prisma.familyMember.findMany({
      where: { userId: { in: wanted }, status: 'ACTIVE', family: { members: { some: { userId: callerId, status: 'ACTIVE' } } } },
      select: { userId: true },
    }),
  );
  const okIds = new Set(ok.map((m) => m.userId));
  if (wanted.some((w) => !okIds.has(w))) throw new BadRequestError('You can only share with active members of your family.');
  return wanted;
}

/**
 * Set who can see one of the caller's own items. Going back to FAMILY is never gated (a lapsed
 * plan must not trap anything private). Restricting (ONLY_ME or SPECIFIC) needs
 * `FAMILY_ITEM_PRIVACY`, on the caller's own plan or on the plan of a family they belong to (D6).
 */
export async function setItemAudience(
  callerId: string,
  callerPlan: PlanTierValue,
  type: ItemShareType,
  id: string,
  audience: ItemShareAudienceWire,
  granteeUserIds?: readonly string[],
): Promise<ItemShareWire> {
  if (!isItemShareType(type)) throw new BadRequestError('Unknown item type.');
  if (audience !== 'FAMILY' && !(await canRestrictItems(callerId, callerPlan))) {
    throw new ForbiddenError('Keeping an item private from your family needs the PRO_ADVISOR plan, on your account or on a family you belong to.');
  }
  if (!(await ownsItem(callerId, type, id))) throw new NotFoundError('Item not found.');
  const grantees = audience === 'SPECIFIC' ? await validGrantees(callerId, granteeUserIds) : [];

  await runAsUser(callerId, async () => {
    if (audience === 'FAMILY') {
      await prisma.itemShare.deleteMany({ where: { userId: callerId, entityType: type, entityId: id } });
      return;
    }
    await prisma.itemShare.upsert({
      where: { userId_entityType_entityId: { userId: callerId, entityType: type, entityId: id } },
      create: { userId: callerId, entityType: type, entityId: id, audience, granteeIds: grantees },
      update: { audience, granteeIds: grantees },
    });
  });
  return { entityType: type, entityId: id, audience, ...(audience === 'SPECIFIC' ? { granteeUserIds: grantees } : {}) };
}

/**
 * Apply one audience to ALL of the caller's items of a type ("make all my loans private"). Same
 * gate and same validation as a single change; returns how many items were set. It only touches
 * items that exist now, so an item added later starts as FAMILY like any other.
 */
export async function bulkSetAudience(
  callerId: string,
  callerPlan: PlanTierValue,
  type: ItemShareType,
  audience: ItemShareAudienceWire,
  granteeUserIds?: readonly string[],
): Promise<{ count: number }> {
  if (!isItemShareType(type)) throw new BadRequestError('Unknown item type.');
  if (audience !== 'FAMILY' && !(await canRestrictItems(callerId, callerPlan))) {
    throw new ForbiddenError('Keeping an item private from your family needs the PRO_ADVISOR plan, on your account or on a family you belong to.');
  }
  const grantees = audience === 'SPECIFIC' ? await validGrantees(callerId, granteeUserIds) : [];
  return runAsUser(callerId, async () => {
    const items =
      type === 'INSURANCE'
        ? await prisma.insurancePolicy.findMany({ where: { userId: callerId }, select: { id: true } })
        : type === 'BANK_ACCOUNT'
          ? await prisma.bankAccount.findMany({ where: { userId: callerId }, select: { id: true } })
          : await prisma.loan.findMany({ where: { userId: callerId }, select: { id: true } });
    if (audience === 'FAMILY') {
      await prisma.itemShare.deleteMany({ where: { userId: callerId, entityType: type } });
      return { count: items.length };
    }
    for (const it of items) {
      await prisma.itemShare.upsert({
        where: { userId_entityType_entityId: { userId: callerId, entityType: type, entityId: it.id } },
        create: { userId: callerId, entityType: type, entityId: it.id, audience, granteeIds: grantees },
        update: { audience, granteeIds: grantees },
      });
    }
    return { count: items.length };
  });
}

/**
 * Someone left, or was removed from, a family: take them off every SPECIFIC list held by that
 * family's members. Without this, a person who is removed and later re-invited would quietly get
 * back access they were never re-granted. Deliberately broad (fails closed): if they still share
 * another family with the owner, the owner can re-add them in one click.
 */
export async function revokeGrantsFor(familyId: string, userId: string): Promise<void> {
  await runAsSystem(async () => {
    const rows = await prisma.itemShare.findMany({
      where: { audience: 'SPECIFIC', granteeIds: { has: userId }, user: { familyMemberships: { some: { familyId } } } },
      select: { id: true, granteeIds: true },
    });
    for (const r of rows) {
      await prisma.itemShare.update({ where: { id: r.id }, data: { granteeIds: r.granteeIds.filter((g) => g !== userId) } });
    }
  });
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
