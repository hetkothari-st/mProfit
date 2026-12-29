import { api } from './client';
import type { ApiResponse, ItemShareAudienceWire, ItemShareType } from '@everypaisa/shared';

function unwrap<T>(r: ApiResponse<T>): T {
  if (!r.success) throw new Error(r.error);
  return r.data;
}

export interface ItemShareState {
  entityType: ItemShareType;
  entityId: string;
  audience: ItemShareAudienceWire;
}

/** Per-item family privacy: who can see one policy or loan. */
export const itemSharesApi = {
  async get(entityType: ItemShareType, entityId: string): Promise<ItemShareState> {
    const { data } = await api.get<ApiResponse<ItemShareState>>(`/api/shares/${entityType}/${entityId}`);
    return unwrap(data);
  },
  async set(entityType: ItemShareType, entityId: string, audience: ItemShareAudienceWire): Promise<ItemShareState> {
    const { data } = await api.put<ApiResponse<ItemShareState>>(`/api/shares/${entityType}/${entityId}`, { audience });
    return unwrap(data);
  },
};
