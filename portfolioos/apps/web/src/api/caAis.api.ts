import { api, unwrap } from './client';
import type { ApiResponse } from '@everypaisa/shared';

export type AisCategory = 'INTEREST' | 'DIVIDEND' | 'SALARY' | 'RENT' | 'PROFESSIONAL' | 'PROPERTY' | 'OTHER';
export type ReconStatus = 'MATCH' | 'AIS_HIGHER' | 'BOOKS_HIGHER' | 'NOT_IN_BOOKS' | 'NOT_IN_AIS';

export interface AisListItem {
  id: string;
  financialYear: string;
  fileName: string | null;
  parserVersion: string;
  createdAt: string;
  rows: number;
  unreadRows: number;
}

export interface AisTdsRow {
  code: string;
  category: AisCategory;
  source: string | null;
  tan: string | null;
  mapped: boolean;
  amountPaid: string | null;
  taxDeducted: string | null;
  taxDeposited: string | null;
  inactive: boolean;
  raw: string;
}

export interface AisDetail {
  id: string;
  financialYear: string;
  fileName: string | null;
  parserVersion: string;
  createdAt: string;
  parsed: {
    sections: Record<'B1' | 'B2' | 'B3' | 'B4', 'PARSED' | 'EMPTY' | 'NOT_FOUND'>;
    tds: AisTdsRow[];
    sft: Array<{ code: string; source: string | null; amounts: string[]; raw: string }>;
    taxPayments: string[];
    demandRefund: string[];
    unmappedRows: number;
    warnings: string[];
  };
  reconciliation: {
    lines: Array<{ head: 'INTEREST' | 'DIVIDEND'; aisAmount: string; booksAmount: string; difference: string; status: ReconStatus }>;
    tdsIssues: Array<{ kind: 'DEPOSIT_SHORT' | 'INACTIVE'; code: string; source: string | null; taxDeducted: string | null; taxDeposited: string | null }>;
    unmappedRows: number;
    totals: { taxDeducted: string; taxDeposited: string };
  };
}

export const caAisApi = {
  async list(clientId: string): Promise<AisListItem[]> {
    const { data } = await api.get<ApiResponse<AisListItem[]>>(`/api/ca/clients/${clientId}/ais`);
    return unwrap(data);
  },
  async get(clientId: string, id: string): Promise<AisDetail> {
    const { data } = await api.get<ApiResponse<AisDetail>>(`/api/ca/clients/${clientId}/ais/${id}`);
    return unwrap(data);
  },
  async upload(
    clientId: string,
    v: { file: File; password?: string; financialYear?: string },
  ): Promise<{ id: string; duplicate: boolean }> {
    const form = new FormData();
    form.append('file', v.file);
    if (v.password) form.append('password', v.password);
    if (v.financialYear) form.append('financialYear', v.financialYear);
    const { data } = await api.post<ApiResponse<{ id: string; duplicate: boolean }>>(
      `/api/ca/clients/${clientId}/ais`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return unwrap(data);
  },
  async remove(clientId: string, id: string): Promise<void> {
    await api.delete(`/api/ca/clients/${clientId}/ais/${id}`);
  },
};
