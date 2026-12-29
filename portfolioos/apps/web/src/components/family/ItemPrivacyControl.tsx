import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Lock, Users } from 'lucide-react';
import type { ItemShareAudienceWire, ItemShareType } from '@everypaisa/shared';
import { itemSharesApi } from '@/api/itemShares.api';
import { familiesApi } from '@/api/family/families.api';
import { apiErrorMessage } from '@/api/client';
import { cn } from '@/lib/cn';

/**
 * "Who can see this": Family (the default) or Only me, for one policy or loan.
 *
 * Shown only to someone who belongs to a family, since it means nothing otherwise. "Only me" hides
 * the item from every other member, the family owner included; you always see your own items.
 * Whether the plan allows turning it on is decided by the server (your plan, or your family's), so
 * a refusal arrives as a message here instead of the control guessing.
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
  const qc = useQueryClient();
  const families = useQuery({ queryKey: ['families', 'mine'], queryFn: () => familiesApi.list(), staleTime: 30_000 });
  const inFamily = (families.data ?? []).some((f) => f.status === 'ACTIVE');
  const key = ['item-share', entityType, entityId];
  const share = useQuery({ queryKey: key, queryFn: () => itemSharesApi.get(entityType, entityId), enabled: inFamily });
  const save = useMutation({
    mutationFn: (audience: ItemShareAudienceWire) => itemSharesApi.set(entityType, entityId, audience),
    onSuccess: (saved) => {
      qc.setQueryData(key, saved);
      // Family views are built from this, so they must not keep serving the old answer.
      void qc.invalidateQueries({ queryKey: ['family'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(saved.audience === 'ONLY_ME' ? 'Now only you can see this' : 'Your family can see this again');
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Couldn't save - try again"), { duration: 6000 }),
  });

  if (!inFamily || !share.data) return null;
  const current = share.data.audience;
  const dark = tone === 'onDark';

  const option = (value: ItemShareAudienceWire, label: string, Icon: typeof Lock) => (
    <button
      type="button"
      role="radio"
      aria-checked={current === value}
      disabled={save.isPending}
      onClick={() => current !== value && save.mutate(value)}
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
    <div className="flex flex-wrap items-center gap-2">
      <span className={cn('text-xs', dark ? 'text-white/70' : 'text-muted-foreground')}>Who can see this</span>
      <div
        role="radiogroup"
        aria-label="Who can see this"
        className={cn('inline-flex rounded-lg p-0.5', dark ? 'bg-white/10' : 'border bg-background')}
      >
        {option('FAMILY', 'Family', Users)}
        {option('ONLY_ME', 'Only me', Lock)}
      </div>
    </div>
  );
}
