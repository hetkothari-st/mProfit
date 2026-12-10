// @vitest-environment jsdom
/**
 * File downloads and streams use fetch, not the axios client, so they used to
 * miss its token refresh: fifteen minutes after sign-in every download failed
 * with "Unauthorized" while the rest of the app carried on.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { useAuthStore } from '@/stores/auth.store';
import { authedFetch, downloadFile } from './download';

function res(status: number, body = ''): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
}

function authOf(call: unknown[]): string | null {
  return new Headers((call[1] as RequestInit).headers).get('Authorization');
}

function refreshReturns(accessToken: string) {
  return vi.spyOn(axios, 'post').mockResolvedValue({
    data: {
      data: {
        user: { id: 'u1' },
        tokens: { accessToken, refreshToken: 'r2', accessTokenExpiresAt: new Date().toISOString() },
      },
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, accessTokenExpiresAt: null });
});

describe('authedFetch', () => {
  it('sends the bearer token and keeps the caller headers', async () => {
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1' });
    const fetchMock = vi.fn().mockResolvedValue(res(200));
    vi.stubGlobal('fetch', fetchMock);

    await authedFetch('/x', { headers: { Accept: 'text/event-stream' } });

    expect(authOf(fetchMock.mock.calls[0]!)).toBe('Bearer a1');
    expect(new Headers(fetchMock.mock.calls[0]![1].headers).get('Accept')).toBe('text/event-stream');
  });

  it('refreshes an expired token once and retries with the new one', async () => {
    useAuthStore.setState({ accessToken: 'expired', refreshToken: 'r1' });
    const post = refreshReturns('fresh');
    const fetchMock = vi.fn().mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(200, 'ok'));
    vi.stubGlobal('fetch', fetchMock);

    const r = await authedFetch('/x', { method: 'POST', body: '{"ids":["d1"]}' });

    expect(r.status).toBe(200);
    expect(post).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authOf(fetchMock.mock.calls[1]!)).toBe('Bearer fresh');
    expect(fetchMock.mock.calls[1]![1].body).toBe('{"ids":["d1"]}');
  });

  it('signs out when the refresh itself is rejected', async () => {
    useAuthStore.setState({ accessToken: 'expired', refreshToken: 'r1' });
    const headers = new AxiosHeaders();
    vi.spyOn(axios, 'post').mockRejectedValue(
      new AxiosError('fail', '401', { headers }, null, { status: 401, statusText: '', headers: {}, config: { headers }, data: {} }),
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(401)));

    const r = await authedFetch('/x');

    expect(r.status).toBe(401);
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('stays signed in when the refresh fails for another reason', async () => {
    useAuthStore.setState({ accessToken: 'expired', refreshToken: 'r1' });
    vi.spyOn(axios, 'post').mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(401)));

    await authedFetch('/x');

    expect(useAuthStore.getState().accessToken).toBe('expired');
  });

  it('adds no family or act-as header', async () => {
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1' });
    const fetchMock = vi.fn().mockResolvedValue(res(200));
    vi.stubGlobal('fetch', fetchMock);

    await authedFetch('/x');

    const sent = new Headers(fetchMock.mock.calls[0]![1].headers);
    expect(sent.has('X-Viewing-As-Family')).toBe(false);
    expect(sent.has('X-Act-As')).toBe(false);
  });
});

describe('downloadFile', () => {
  it("throws the server's message, not its JSON envelope", async () => {
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(403, '{"success":false,"error":"Not your report"}')));

    await expect(downloadFile('/x', 'f.pdf')).rejects.toThrow('Not your report');
  });
});
