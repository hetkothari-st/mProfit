import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ItemShareWire } from '@everypaisa/shared';
import { familiesApi } from '@/api/family/families.api';
import { itemSharesApi } from '@/api/itemShares.api';
import { useAuthStore } from '@/stores/auth.store';

export interface FamilyPerson {
  userId: string;
  name: string;
}

/** True when the signed-in user is an ACTIVE member of at least one family. */
export function useInFamily(): boolean {
  const families = useQuery({ queryKey: ['families', 'mine'], queryFn: () => familiesApi.list(), staleTime: 30_000 });
  return (families.data ?? []).some((f) => f.status === 'ACTIVE');
}

/** Everyone else in my families (active, de-duplicated), the people a "Specific people" list can name. */
export function useFamilyPeople(enabled = true): { people: FamilyPerson[]; loading: boolean } {
  const me = useAuthStore((s) => s.user?.id);
  const families = useQuery({ queryKey: ['families', 'mine'], queryFn: () => familiesApi.list(), staleTime: 30_000, enabled });
  const active = (families.data ?? []).filter((f) => f.status === 'ACTIVE');
  const lists = useQueries({
    queries: active.map((f) => ({
      queryKey: ['families', f.id, 'members'],
      queryFn: () => familiesApi.members(f.id),
      staleTime: 30_000,
      enabled,
    })),
  });
  const seen = new Map<string, FamilyPerson>();
  for (const l of lists) {
    for (const m of l.data ?? []) {
      if (m.status === 'ACTIVE' && m.userId !== me && !seen.has(m.userId)) seen.set(m.userId, { userId: m.userId, name: m.name });
    }
  }
  return { people: [...seen.values()], loading: families.isLoading || lists.some((l) => l.isLoading) };
}

export const MY_SHARES_KEY = ['item-share', 'mine'] as const;

/** My restricted items. Only fetched for people in a family, so everyone else pays nothing. */
export function useMyItemShares() {
  const inFamily = useInFamily();
  return useQuery<ItemShareWire[]>({ queryKey: MY_SHARES_KEY, queryFn: () => itemSharesApi.mine(), enabled: inFamily, staleTime: 30_000 });
}

/** After any change: this item, my list, and every family view built from it. */
export function useRefreshAfterShareChange() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['item-share'] });
    void qc.invalidateQueries({ queryKey: ['family'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}
