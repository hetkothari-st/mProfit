import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Lock, UserCheck, Users } from 'lucide-react';
import type { ItemShareAudienceWire, ItemShareType } from '@everypaisa/shared';
import { itemSharesApi } from '@/api/itemShares.api';
import { apiErrorMessage } from '@/api/client';
import { cn } from '@/lib/cn';
import { PeoplePicker } from './PeoplePicker';
import { useFamilyPeople, useInFamily, useRefreshAfterShareChange } from './useItemPrivacy';

/**
 * "Who can see this": Family (the default), Specific people, or Only me, for one policy or loan.
 *
 * Shown only to someone who belongs to a family, since it means nothing otherwise. Anything but
 * Family hides the item from every member not named, the family owner included; you always see
 * your own items. Whether the plan allows restricting is decided by the server (your plan, or your
 * family's), so a refusal arrives as a message here instead of the control guessing.
 */
export function ItemPrivacyControl({
  entityType,
  entityId,
  tone = 'default',
}: {
  entityType: ItemShareType;
  entityId: string;
  /** `onDark` for the coloured policy header. */
  tone?: 'default' | 'onDark';
}) {
  const refresh = useRefreshAfterShareChange();
  const inFamily = useInFamily();
  const { people } = useFamilyPeople(inFamily);
  const key = ['item-share', entityType, entityId];
  const share = useQuery({ queryKey: key, queryFn: () => itemSharesApi.get(entityType, entityId), enabled: inFamily });
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const saved = share.data?.granteeUserIds;
  useEffect(() => setDraft(saved ?? []), [saved]);

  const save = useMutation({
    mutationFn: (v: { audience: ItemShareAudienceWire; grantees?: string[] }) =>
      itemSharesApi.set(entityType, entityId, v.audience, v.grantees),
    onSuccess: (s) => {
      setPicking(false);
      refresh();
      toast.success(
        s.audience === 'ONLY_ME'
          ? 'Now only you can see this'
          : s.audience === 'SPECIFIC'
            ? 'Shared with the people you picked'
            : 'Your family can see this again',
      );
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Couldn't save - try again"), { duration: 6000 }),
  });

  if (!inFamily || !share.data) return null;
  const current = share.data.audience;
  const dark = tone === 'onDark';
  const nameOf = (id: string) => people.find((p) => p.userId === id)?.name ?? 'Someone';

  const option = (value: ItemShareAudienceWire, label: string, Icon: typeof Lock, onPick: () => void) => (
    <button
      type="button"
      role="radio"
      aria-checked={current === value}
      disabled={save.isPending}
      onClick={onPick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60',
        current === value
          ? dark ? 'bg-white text-zinc-900' : 'bg-accent text-accent-foreground'
          : dark ? 'text-white/80 hover:bg-white/15' : 'text-muted-foreground hover:bg-muted',
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('text-xs', dark ? 'text-white/70' : 'text-muted-foreground')}>Who can see this</span>
        <div
          role="radiogroup"
          aria-label="Who can see this"
          className={cn('inline-flex rounded-lg p-0.5', dark ? 'bg-white/10' : 'border bg-background')}
        >
          {option('FAMILY', 'Family', Users, () => {
            setPicking(false);
            if (current !== 'FAMILY') save.mutate({ audience: 'FAMILY' });
          })}
          {option('SPECIFIC', 'Specific people', UserCheck, () => setPicking(true))}
          {option('ONLY_ME', 'Only me', Lock, () => {
            setPicking(false);
            if (current !== 'ONLY_ME') save.mutate({ audience: 'ONLY_ME' });
          })}
        </div>
      </div>
      {current === 'SPECIFIC' && !picking && (
        <p className={cn('text-xs', dark ? 'text-white/80' : 'text-muted-foreground')}>
          Shared with {(share.data.granteeUserIds ?? []).map(nameOf).join(', ') || 'no one'}.{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => setPicking(true)}>
            Change
          </button>
        </p>
      )}
      {picking && (
        <div className={cn('flex flex-col gap-2 rounded-md p-2', dark ? 'bg-white/10' : 'border bg-muted/30')}>
          <PeoplePicker people={people} value={draft} onChange={setDraft} disabled={save.isPending} tone={tone} />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={save.isPending || draft.length === 0}
              onClick={() => save.mutate({ audience: 'SPECIFIC', grantees: draft })}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50',
                dark ? 'bg-white text-zinc-900' : 'bg-accent text-accent-foreground',
              )}
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => { setPicking(false); setDraft(saved ?? []); }}
              className={cn('rounded-md px-3 py-1 text-xs', dark ? 'text-white/80' : 'text-muted-foreground')}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
