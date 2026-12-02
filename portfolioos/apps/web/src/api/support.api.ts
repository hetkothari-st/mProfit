import { api } from './client';
import type {
  AdminSupportThreadDTO,
  AdminSupportTicketDTO,
  ApiResponse,
  CreateSupportTicketRequest,
  SupportStatus,
  SupportThreadDTO,
  SupportTicketDTO,
} from '@everypaisa/shared';

function unwrap<T>(data: ApiResponse<T>): T {
  if (!data.success) throw new Error(data.error);
  return data.data;
}

export const supportApi = {
  async create(payload: CreateSupportTicketRequest): Promise<SupportTicketDTO> {
    const { data } = await api.post<ApiResponse<SupportTicketDTO>>('/api/support/tickets', payload);
    return unwrap(data);
  },
  async mine(): Promise<SupportTicketDTO[]> {
    const { data } = await api.get<ApiResponse<SupportTicketDTO[]>>('/api/support/tickets');
    return unwrap(data);
  },
  async unread(): Promise<number> {
    const { data } = await api.get<ApiResponse<{ unread: number }>>('/api/support/unread');
    return unwrap(data).unread;
  },
  async thread(id: string): Promise<SupportThreadDTO> {
    const { data } = await api.get<ApiResponse<SupportThreadDTO>>(`/api/support/tickets/${id}`);
    return unwrap(data);
  },
  async reply(id: string, body: string): Promise<SupportThreadDTO> {
    const { data } = await api.post<ApiResponse<SupportThreadDTO>>(`/api/support/tickets/${id}/messages`, { body });
    return unwrap(data);
  },
  async resolve(id: string): Promise<SupportThreadDTO> {
    const { data } = await api.post<ApiResponse<SupportThreadDTO>>(`/api/support/tickets/${id}/resolve`);
    return unwrap(data);
  },
  async reopen(id: string): Promise<SupportThreadDTO> {
    const { data } = await api.post<ApiResponse<SupportThreadDTO>>(`/api/support/tickets/${id}/reopen`);
    return unwrap(data);
  },
};

export const supportAdminApi = {
  async list(status?: SupportStatus): Promise<AdminSupportTicketDTO[]> {
    const { data } = await api.get<ApiResponse<AdminSupportTicketDTO[]>>('/api/admin/support/tickets', {
      params: status ? { status } : {},
    });
    return unwrap(data);
  },
  async thread(id: string): Promise<AdminSupportThreadDTO> {
    const { data } = await api.get<ApiResponse<AdminSupportThreadDTO>>(`/api/admin/support/tickets/${id}`);
    return unwrap(data);
  },
  async reply(id: string, body: string, resolve?: boolean): Promise<AdminSupportThreadDTO> {
    const { data } = await api.post<ApiResponse<AdminSupportThreadDTO>>(`/api/admin/support/tickets/${id}/messages`, {
      body,
      resolve,
    });
    return unwrap(data);
  },
  async update(id: string, patch: { status?: SupportStatus; adminNote?: string | null }): Promise<AdminSupportTicketDTO> {
    const { data } = await api.patch<ApiResponse<AdminSupportTicketDTO>>(`/api/admin/support/tickets/${id}`, patch);
    return unwrap(data);
  },
};
