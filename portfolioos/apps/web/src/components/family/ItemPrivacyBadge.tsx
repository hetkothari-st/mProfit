import { Lock, Users } from 'lucide-react';
import type { ItemShareType } from '@everypaisa/shared';
import { useMyItemShares } from './useItemPrivacy';

/**
 * A small lock plus a short label on a list row when I have restricted that item. Renders nothing for shared items and
 * for people who are not in a family, so it costs nothing on a plain account.
 */
export function ItemPrivacyBadge({ entityType, entityId, className = '' }: { entityType: ItemShareType; entityId: string; className?: string }) {
  const { data } = useMyItemShares();
  const row = data?.find((r) => r.entityType === entityType && r.entityId === entityId);
  if (!row || row.audience === 'FAMILY') return null;
  const n = row.granteeUserIds?.length ?? 0;
  const label = row.audience === 'ONLY_ME' ? 'Only you can see this' : `Shared with ${n} ${n === 1 ? 'person' : 'people'}`;
  const Icon = row.audience === 'ONLY_ME' ? Lock : Users;
  const text = row.audience === 'ONLY_ME' ? 'Only me' : `Shared with ${n}`;
  return (
    <span title={label} aria-label={label} className={`inline-flex shrink-0 items-center gap-1 ${className}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="text-[11px] font-medium leading-none" aria-hidden>{text}</span>
    </span>
  );
}
