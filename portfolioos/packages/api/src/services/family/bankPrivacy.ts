/**
 * Bank-account privacy. See per-item-sharing-spec.md section 15 (option B).
 *
 * A statement import mirrors a bank account as CASH transactions and holdings named after the bank,
 * with no link to the account row, so they cannot be hidden one account at a time. Instead: when an
 * owner keeps ANY bank account from a viewer, that viewer is shown none of the owner's CASH rows.
 * Net worth already ignores CASH whenever a funded account is on file, so totals do not change.
 *
 * `ItemShare` is readable only in its owner's RLS context, so every read here runs as the owner.
 */
import { AssetClass } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { runAsUser } from '../../lib/requestContext.js';
import type { MemberVisibilityCaps } from '../analytics/dashboard.service.js';
import { hasHidden, type HiddenItems } from './itemShare.service.js';

/** Prisma where-fragment dropping CASH. Spread into a HoldingProjection or Transaction `where`. */
export const WITHOUT_CASH = { assetClass: { not: 'CASH' as const } };

/** True when `ownerId` keeps at least one bank account from `viewerId` (null viewer = nobody in particular). */
export async function cashHiddenFrom(ownerId: string, viewerId: string | null): Promise<boolean> {
  if (viewerId !== null && viewerId === ownerId) return false;
  return runAsUser(ownerId, async () => {
    const rows = await prisma.itemShare.findMany({
      where: {
        userId: ownerId,
        entityType: 'BANK_ACCOUNT',
        OR: [
          { audience: 'ONLY_ME' },
          viewerId ? { audience: 'SPECIFIC', NOT: { granteeIds: { has: viewerId } } } : { audience: 'SPECIFIC' },
        ],
      },
      select: { entityId: true },
    });
    if (rows.length === 0) return false;
    // A deleted account leaves its share row behind; it must not keep cash hidden for good.
    return (await prisma.bankAccount.count({ where: { userId: ownerId, id: { in: rows.map((r) => r.entityId) } } })) > 0;
  });
}

/** Which of `ownerIds` keep cash from `viewerId`. */
export async function ownersWithCashHidden(ownerIds: readonly string[], viewerId: string): Promise<Set<string>> {
  const flags = await Promise.all(ownerIds.map(async (id) => [id, await cashHiddenFrom(id, viewerId)] as const));
  return new Set(flags.filter(([, hidden]) => hidden).map(([id]) => id));
}

/**
 * The caps for one member's slice as seen by one viewer, with that member's private items attached.
 * When the member keeps a bank account from this viewer, CASH comes out of the asset-class list, so
 * every query that already honours `caps.assetClasses` drops the cash rows with no other change. The
 * slice then counts as restricted, which is right: "has no accounts" can no longer be claimed.
 */
export function capsWithHiddenItems(caps: MemberVisibilityCaps, hidden: HiddenItems | undefined): MemberVisibilityCaps {
  if (!hasHidden(hidden, 'BANK_ACCOUNT')) return { ...caps, hiddenItems: hidden };
  const base: readonly AssetClass[] = caps.assetClasses ?? Object.values(AssetClass);
  return { ...caps, assetClasses: base.filter((c) => c !== 'CASH'), hiddenItems: hidden };
}
