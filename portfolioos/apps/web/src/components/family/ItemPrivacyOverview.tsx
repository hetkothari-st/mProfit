import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Lock, UserCheck } from 'lucide-react';
import type { ItemShareAudienceWire, ItemShareType } from '@everypaisa/shared';
import { itemSharesApi } from '@/api/itemShares.api';
import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PeoplePicker } from './PeoplePicker';
import { useFamilyPeople, useInFamily, useMyItemShares, useRefreshAfterShareChange } from './useItemPrivacy';

const TYPE_LABEL: Record<ItemShareType, string> = { INSURANCE: 'insurance policies', LOAN: 'loans', BANK_ACCOUNT: 'bank accounts' };
const PATH: Record<ItemShareType, string> = { INSURANCE: '/insurance', LOAN: '/loans', BANK_ACCOUNT: '/bank-accounts' };
const FALLBACK_LABEL: Record<ItemShareType, string> = { INSURANCE: 'Policy', LOAN: 'Loan', BANK_ACCOUNT: 'Bank account' };

/**
 * Settings > Privacy and sharing: what I have kept from my family, in one place, plus a preset per
 * kind of item ("make all my loans private"). A preset only touches items that exist today; a new
 * item starts shared with the family like any other.
 */
export function ItemPrivacyOverview() {
  const inFamily = useInFamily();
  const { people } = useFamilyPeople(inFamily);
  const mine = useMyItemShares();
  const refresh = useRefreshAfterShareChange();
  const [specificFor, setSpecificFor] = useState<ItemShareType | null>(null);
  const [draft, setDraft] = useState<string[]>([]);

  const apply = useMutation({
    mutationFn: (v: { type: ItemShareType; audience: ItemShareAudienceWire; grantees?: string[] }) =>
      itemSharesApi.bulk(v.type, v.audience, v.grantees),
    onSuccess: (r, v) => {
      setSpecificFor(null);
      refresh();
      toast.success(
        v.audience === 'FAMILY' ? `Your family can see all ${TYPE_LABEL[v.type]} again` : `${r.count} ${r.count === 1 ? 'item' : 'items'} updated`,
      );
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Couldn't save - try again"), { duration: 6000 }),
  });
  const reopen = useMutation({
    mutationFn: (r: { entityType: ItemShareType; entityId: string }) => itemSharesApi.set(r.entityType, r.entityId, 'FAMILY'),
    onSuccess: () => { refresh(); toast.success('Your family can see this again'); },
    onError: (err) => toast.error(apiErrorMessage(err, "Couldn't save - try again")),
  });

  if (!inFamily) return null;
  const rows = (mine.data ?? []).filter((r) => r.audience !== 'FAMILY');
  const nameOf = (id: string) => people.find((p) => p.userId === id)?.name ?? 'Someone';
  const busy = apply.isPending || reopen.isPending;

  return (
    <Card className="mt-6">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-accent-ink/70" />
          <CardTitle>Privacy and sharing</CardTitle>
        </div>
        <CardDescription>
          By default your family can see your insurance, loans and bank accounts. Keep individual ones to yourself, or share them with chosen people.
          Anything you restrict is hidden from everyone else, family owners included. Hiding a bank account also hides your imported statement lines and cash entries from them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div>
          <h3 className="text-sm font-medium">Everything I have restricted</h3>
          {mine.isLoading ? (
            <p className="mt-2 text-sm text-muted-foreground">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Nothing yet. Everything you have is shared with your family.</p>
          ) : (
            <ul className="mt-2 divide-y rounded-md border">
              {rows.map((r) => (
                <li key={`${r.entityType}:${r.entityId}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <a className="font-medium underline-offset-2 hover:underline" href={`${PATH[r.entityType]}/${r.entityId}`}>
                      {r.label || FALLBACK_LABEL[r.entityType]}
                    </a>
                    <span className="ml-2 text-muted-foreground">
                      {r.audience === 'ONLY_ME' ? 'Only you' : `Shared with ${(r.granteeUserIds ?? []).map(nameOf).join(', ') || 'no one'}`}
                    </span>
                  </span>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => reopen.mutate(r)}>
                    Share with family
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h3 className="text-sm font-medium">Quick presets</h3>
          <div className="mt-2 space-y-2">
            {(['INSURANCE', 'LOAN', 'BANK_ACCOUNT'] as const).map((type) => (
              <div key={type} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">All my {TYPE_LABEL[type]}</span>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => apply.mutate({ type, audience: 'FAMILY' })}>
                      Family
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => { setSpecificFor(type); setDraft([]); }}>
                      <UserCheck className="h-3.5 w-3.5" /> Specific people
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => apply.mutate({ type, audience: 'ONLY_ME' })}>
                      <Lock className="h-3.5 w-3.5" /> Only me
                    </Button>
                  </div>
                </div>
                {specificFor === type && (
                  <div className="mt-3 space-y-2">
                    <PeoplePicker people={people} value={draft} onChange={setDraft} disabled={busy} />
                    <div className="flex gap-2">
                      <Button size="sm" disabled={busy || draft.length === 0} onClick={() => apply.mutate({ type, audience: 'SPECIFIC', grantees: draft })}>
                        Apply to all
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setSpecificFor(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
