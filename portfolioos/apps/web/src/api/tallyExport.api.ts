import { getApiBaseUrl } from '@/api/baseUrl';
import { authedFetch, saveBlob } from '@/api/download';
import { errorFromResponse } from '@/lib/reportDownloads';

/**
 * Download "Export to Tally": the user's books as one ZIP (masters,
 * transactions per financial year, holdings, import guide).
 */
export async function downloadTallyExport(): Promise<void> {
  const r = await authedFetch(`${getApiBaseUrl()}/api/reports/download/tally-export`);
  if (!r.ok) throw await errorFromResponse(r, 'Export failed');
  const blob = await r.blob();
  const named = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1];
  saveBlob(blob, named ?? 'tally-export.zip');
}
