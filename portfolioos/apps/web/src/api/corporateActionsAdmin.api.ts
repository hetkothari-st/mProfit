import { api } from './client';
import type { ApiResponse } from '@everypaisa/shared';

export type ManualCorporateActionInput =
  | { type: 'SPLIT'; stock: string; exDate: string; fromFaceValue: string; toFaceValue: string; applyNow: boolean }
  | { type: 'BONUS'; stock: string; exDate: string; bonusShares: string; heldShares: string; applyNow: boolean };

export interface ManualCorporateActionResult {
  corporateActionId: string;
  symbol: string;
  type: 'SPLIT' | 'BONUS';
  exDate: string;
  ratio: string;
  created: boolean;
  portfoliosApplied: number;
  transactionsBooked: number;
}

/**
 * What a save did, in words. "Applied to N portfolios" used to be printed even
 * when no units changed (a holding bought after the ex-date already carries the
 * post-action price, so there is nothing to adjust), which read as a fix that
 * had not happened.
 */
export function corporateActionResultMessage(r: ManualCorporateActionResult, applyNow: boolean): string {
  const head = `${r.symbol} ${r.type.toLowerCase()} ${r.created ? 'saved' : 'already stored'} (ratio ${r.ratio}).`;
  if (!applyNow) return `${head} The nightly job will apply it to holdings.`;
  if (r.transactionsBooked > 0) {
    return `${head} Units changed in ${r.portfoliosApplied} holding${r.portfoliosApplied === 1 ? '' : 's'}.`;
  }
  if (r.portfoliosApplied === 0) return `${head} No holdings changed: nobody holds it yet.`;
  return (
    `${head} No holdings changed: any holding bought on or after the ex-date already carries the ` +
    'post-action price, and earlier ones are already adjusted.'
  );
}

export interface ManualCorporateActionRow {
  id: string;
  symbol: string | null;
  name: string | null;
  type: string;
  exDate: string;
  ratio: string | null;
  createdAt: string;
}

function unwrap<T>(data: ApiResponse<T>): T {
  if (!data.success) throw new Error(data.error);
  return data.data;
}

export const corporateActionsAdminApi = {
  async list(): Promise<ManualCorporateActionRow[]> {
    const { data } = await api.get<ApiResponse<ManualCorporateActionRow[]>>('/api/corporate-actions/manual');
    return unwrap(data);
  },
  async add(input: ManualCorporateActionInput): Promise<ManualCorporateActionResult> {
    const { data } = await api.post<ApiResponse<ManualCorporateActionResult>>('/api/corporate-actions/manual', input);
    return unwrap(data);
  },
};
