import { useState } from 'react';
import { getApiBaseUrl } from '@/api/baseUrl';
import { currentReportTheme } from '@/lib/reportTheme';
import { downloadFile } from '@/api/download';

export type ReportFormat = 'pdf' | 'xlsx';

export function useDownloadReport() {
  const [loading, setLoading] = useState(false);

  async function download(
    path: string,
    params: Record<string, string | string[] | undefined>,
    filename: string,
  ): Promise<void> {
    const base = getApiBaseUrl();
    const qs = new URLSearchParams();
    // Matches the app's current theme by default; a caller can override by
    // including its own `theme` in `params` (e.g. from a light/dark toggle
    // on the download dialog) — that spreads in after this default and wins.
    const merged: Record<string, string | string[] | undefined> = {
      theme: currentReportTheme(),
      ...params,
    };
    for (const [k, v] of Object.entries(merged)) {
      if (v === undefined || v === '') continue;
      if (Array.isArray(v)) {
        if (v.length > 0) qs.set(k, v.join(','));
      } else {
        qs.set(k, v);
      }
    }
    const url = `${base}${path}?${qs.toString()}`;

    setLoading(true);
    try {
      await downloadFile(url, filename);
    } finally {
      setLoading(false);
    }
  }

  return { download, loading };
}
