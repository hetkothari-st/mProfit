/**
 * Per-item family privacy. An item with no ItemShare row is shared with the
 * family as before; ONLY_ME hides that one item from every other family member,
 * the OWNER role included (spec: per-item-sharing-spec.md, decision D1).
 */
// BANK_ACCOUNT: hiding an account also hides the owner's CASH holdings and transactions from the same
// viewer (a statement import mirrors accounts as CASH rows keyed by bank NAME, not by account, so they
// cannot be split per account). See per-item-sharing-spec.md section 15, option B.
export const ITEM_SHARE_TYPES = ['INSURANCE', 'LOAN', 'BANK_ACCOUNT'] as const;
export type ItemShareType = (typeof ITEM_SHARE_TYPES)[number];

export type ItemShareAudienceWire = 'FAMILY' | 'ONLY_ME' | 'SPECIFIC';

export interface ItemShareWire {
  entityType: ItemShareType;
  entityId: string;
  audience: ItemShareAudienceWire;
  /** Only for SPECIFIC: the members who can see it besides the owner. */
  granteeUserIds?: string[];
  /** Human label for overview lists (insurer / lender). Present on `GET /mine`. */
  label?: string;
}

export function isItemShareType(v: unknown): v is ItemShareType {
  return typeof v === 'string' && (ITEM_SHARE_TYPES as readonly string[]).includes(v);
}
