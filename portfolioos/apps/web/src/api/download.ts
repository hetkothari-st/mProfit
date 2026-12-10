import { useAuthStore } from '@/stores/auth.store';
import { errorFromResponse } from '@/lib/reportDownloads';
import { isAuthRejection, refreshSession } from './client';

/**
 * `fetch` with the signed-in user's token, retried once after a token refresh
 * when the server answers 401.
 *
 * File downloads and streams cannot go through the axios `api` client (they
 * need the raw body), so before this each one attached the token by hand and
 * none refreshed it: fifteen minutes after sign-in, when the access token
 * expired, every download failed with "Unauthorized" while the rest of the app
 * carried on. This shares the axios client's single-flight refresh, so the two
 * never race each other with a single-use refresh token.
 *
 * Deliberately adds no other header. The axios client also sends the family
 * and act-as selectors; downloads carry who they are about on the URL instead,
 * and adding those headers here would change whose data some of them return.
 */
export async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  const res = await send(useAuthStore.getState().accessToken);
  if (res.status !== 401) return res;

  let token: string;
  try {
    token = await refreshSession();
  } catch (err) {
    // Same rule as the axios client: only a rejected session signs the user
    // out. A 429 or a dropped connection leaves them signed in, and the
    // caller sees the original 401.
    if (isAuthRejection(err)) useAuthStore.getState().clearSession();
    return res;
  }
  return send(token);
}

/** Save a blob under a filename. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Not revoked straight away: some browsers read the blob after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Download `url` and save it as `fileName`. Throws an Error carrying the
 * server's message on failure; pair it with `apiErrorMessage` and a toast.
 *
 * `fileName` may be a function of the response, for endpoints that name the
 * file themselves in Content-Disposition.
 */
export async function downloadFile(
  url: string,
  fileName: string | ((res: Response) => string),
  init?: RequestInit,
): Promise<void> {
  const res = await authedFetch(url, init);
  if (!res.ok) throw await errorFromResponse(res);
  const blob = await res.blob();
  saveBlob(blob, typeof fileName === 'function' ? fileName(res) : fileName);
}
