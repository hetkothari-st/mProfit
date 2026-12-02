import { api } from './client';
import type { ApiResponse } from '@everypaisa/shared';

function unwrap<T>(r: ApiResponse<T>): T {
  if (!r.success) throw new Error(r.error);
  return r.data;
}

export type IncomeType =
  | 'SALARY'
  | 'BUSINESS'
  | 'TRADING'
  | 'FREELANCE'
  | 'RENTAL'
  | 'INTEREST_DIVIDEND'
  | 'CAPITAL_GAINS'
  | 'OTHER';

export interface IncomeDTO {
  id: string;
  type: IncomeType;
  sourceName: string;
  monthlyAmount: string;
  payDay: number;
  isActive: boolean;
  notes: string | null;
  bankAccountId: string | null;
  /** First month (YYYY-MM-01) the monthly prompt may appear; null for entries that never prompt. */
  promptsFrom: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncomeInput {
  type?: IncomeType;
  sourceName: string;
  monthlyAmount: string | number;
  payDay?: number;
  isActive?: boolean;
  notes?: string | null;
  bankAccountId?: string | null;
  /** Start the monthly prompts this month instead of next. */
  startThisMonth?: boolean;
}

export interface IncomeSuggestion {
  sourceName: string;
  monthlyAmount: string;
  payDay?: number;
  note: string;
}

export type IncomeReceiptStatus = 'PENDING' | 'RECEIVED' | 'SKIPPED';

export interface IncomeReceiptDTO {
  id: string;
  incomeId: string;
  sourceName: string;
  type: IncomeType;
  /** YYYY-MM */
  forMonth: string;
  dueDate: string;
  expectedAmount: string;
  receivedAmount: string | null;
  receivedOn: string | null;
  status: IncomeReceiptStatus;
  bankAccountId: string | null;
}

export interface ConfirmReceiptInput {
  amount?: string;
  receivedOn?: string;
  bankAccountId?: string | null;
}

export interface PushConfigDTO {
  /** null = the server has no VAPID keys, so push is off. */
  publicKey: string | null;
  subscribed: boolean;
}

export const incomeApi = {
  async pendingReceipts(): Promise<IncomeReceiptDTO[]> {
    const { data } = await api.get<ApiResponse<IncomeReceiptDTO[]>>('/api/income/receipts/pending');
    return unwrap(data);
  },
  async receiptHistory(): Promise<IncomeReceiptDTO[]> {
    const { data } = await api.get<ApiResponse<IncomeReceiptDTO[]>>('/api/income/receipts/history');
    return unwrap(data);
  },
  async confirmReceipt(id: string, input: ConfirmReceiptInput): Promise<void> {
    await api.post(`/api/income/receipts/${id}/confirm`, input);
  },
  async skipReceipt(id: string): Promise<void> {
    await api.post(`/api/income/receipts/${id}/skip`);
  },
  async undoReceipt(id: string): Promise<void> {
    await api.post(`/api/income/receipts/${id}/undo`);
  },
  async pushConfig(): Promise<PushConfigDTO> {
    const { data } = await api.get<ApiResponse<PushConfigDTO>>('/api/income/push/config');
    return unwrap(data);
  },
  async pushSubscribe(sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<void> {
    await api.post('/api/income/push/subscribe', sub);
  },
  async pushUnsubscribe(endpoint: string): Promise<void> {
    await api.post('/api/income/push/unsubscribe', { endpoint });
  },
  async list(): Promise<IncomeDTO[]> {
    const { data } = await api.get<ApiResponse<IncomeDTO[]>>('/api/income');
    return unwrap(data);
  },
  async suggestions(type: IncomeType): Promise<IncomeSuggestion[]> {
    const { data } = await api.get<ApiResponse<IncomeSuggestion[]>>('/api/income/suggestions', { params: { type } });
    return unwrap(data);
  },
  async get(id: string): Promise<IncomeDTO> {
    const { data } = await api.get<ApiResponse<IncomeDTO>>(`/api/income/${id}`);
    return unwrap(data);
  },
  async create(input: IncomeInput): Promise<IncomeDTO> {
    const { data } = await api.post<ApiResponse<IncomeDTO>>('/api/income', input);
    return unwrap(data);
  },
  async update(id: string, input: Partial<IncomeInput>): Promise<IncomeDTO> {
    const { data } = await api.patch<ApiResponse<IncomeDTO>>(`/api/income/${id}`, input);
    return unwrap(data);
  },
  async remove(id: string): Promise<void> {
    await api.delete(`/api/income/${id}`);
  },
};
