import { api } from './client';
import type { ApiResponse, ItemShareAudienceWire, ItemShareType, ItemShareWire } from '@everypaisa/shared';

function unwrap<T>(r: ApiResponse<T>): T {
  if (!r.success) throw new Error(r.error);
  return r.data;
}

/** Per-item family privacy: who can see one policy or loan. */
export const itemSharesApi = {
  async get(entityType: ItemShareType, entityId: string): Promise<ItemShareWire> {
    const { data } = await api.get<ApiResponse<ItemShareWire>>(`/api/shares/${entityType}/${entityId}`);
    return unwrap(data);
  },
  async set(
    entityType: ItemShareType,
    entityId: string,
    audience: ItemShareAudienceWire,
    granteeUserIds?: string[],
  ): Promise<ItemShareWire> {
    const { data } = await api.put<ApiResponse<ItemShareWire>>(`/api/shares/${entityType}/${entityId}`, {
      audience,
      ...(granteeUserIds ? { granteeUserIds } : {}),
    });
    return unwrap(data);
  },
  /** Every item I have restricted, with a label and who it is shared with. */
  async mine(): Promise<ItemShareWire[]> {
    const { data } = await api.get<ApiResponse<ItemShareWire[]>>('/api/shares/mine');
    return unwrap(data);
  },
  /** One audience for ALL my items of a type. */
  async bulk(entityType: ItemShareType, audience: ItemShareAudienceWire, granteeUserIds?: string[]): Promise<{ count: number }> {
    const { data } = await api.post<ApiResponse<{ count: number }>>('/api/shares/bulk', {
      entityType,
      audience,
      ...(granteeUserIds ? { granteeUserIds } : {}),
    });
    return unwrap(data);
  },
};
