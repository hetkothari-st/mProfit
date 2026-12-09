import './lib/legacyStorageKeys';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, hashKey } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { App } from './App';
import { useFamilyScopeStore } from './stores/familyScope.store';
import { useActingAsStore } from './stores/actingAs.store';
import { bindSessionBoundary } from './lib/sessionBoundary';
import { installNoAutoKeyboard } from './lib/noAutoKeyboard';
import { installDesktopScale } from './lib/desktopScale';
import { installStackedTables } from './lib/stackedTables';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/globals.css';
import { installZodV3Messages } from '@everypaisa/shared';

// zod 4 reworded its default validation messages; forms show them, so keep
// zod 3's wording (see zodMessages.ts in @everypaisa/shared).
installZodV3Messages();

// Pages are separate chunks with hashed names. A tab opened before a deploy asks for a chunk the new
// build no longer has; reload once to pick up the new build instead of showing a broken page. The
// session flag stops a reload loop if the failure is something else (offline, blocked).
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (sessionStorage.getItem('chunk_reload') === '1') return;
    sessionStorage.setItem('chunk_reload', '1');
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

/**
 * The family scope is a real input to every request — `api/client.ts` attaches
 * it as `X-Viewing-As-Family`, and the server returns different rows for
 * different values. But it appears in almost none of the ~565 query keys in
 * this app, so two different scopes were colliding on one cache entry:
 * `['portfolios']` under the family view overwrote `['portfolios']` under the
 * personal one, and whichever loaded last was served to both.
 *
 * Remounting the page on switch (the previous workaround, in AppShell) does
 * not fix this. A remounted `useQuery` still finds a cache entry that is
 * fresh under `staleTime: 30_000` and serves it without refetching — so
 * switching scope inside that window showed the OTHER scope's data outright,
 * and outside it showed the other scope's data first while a background
 * refetch corrected it.
 *
 * Namespacing the cache key by scope fixes it for every query at once and
 * without touching any call site. Each scope gets its own entry, switching
 * back is an instant cache hit rather than a refetch, and stale cross-scope
 * reads become unrepresentable rather than merely unlikely.
 *
 * `invalidateQueries({ queryKey: ['portfolios'] })` still matches, because
 * filters match on the query key itself, which is left untouched — only the
 * cache's internal hash is namespaced.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // One retry for a network blip or a 5xx. Never for a 4xx: a 429 (rate
      // limited) retried at once just spends more of the same budget, and a
      // 400/403/404 will not change on a second try.
      retry: (failureCount, error) => {
        const status = (error as { response?: { status?: number } } | null)?.response?.status;
        if (status !== undefined && status >= 400 && status < 500) return false;
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      // How long an UNUSED query's data is kept after its page unmounts.
      // The default is 5 minutes, after which coming back to a page showed a
      // spinner. 30 minutes keeps a visited page's data on hand for the whole
      // working session: within staleTime it is served as-is, after that it is
      // shown instantly and refreshed in the background. Money figures are not
      // served stale for longer — staleTime is what governs that. The whole
      // cache is still emptied when the signed-in account changes
      // (lib/sessionBoundary.ts), so a longer gcTime cannot leak across accounts.
      gcTime: 30 * 60_000,
      queryKeyHashFn: (queryKey) =>
        hashKey([
          useFamilyScopeStore.getState().viewingAsFamilyId ?? '__personal__',
          // Whose account: yours, or a managed family member's.
          useActingAsStore.getState().profile?.id ?? '__self__',
          ...queryKey,
        ]),
    },
  },
});

// Empty the cache whenever the signed-in account ends or changes, so no
// screen can render another account's data. See lib/sessionBoundary.ts.
bindSessionBoundary(queryClient);

// Touch devices: no keyboard pop-up from auto-focused dialog fields.
installNoAutoKeyboard();
installDesktopScale();
installStackedTables();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary variant="app">
          <App />
        </ErrorBoundary>
      </BrowserRouter>
      <Toaster
        position="top-right"
        toastOptions={{
          style: { fontSize: '0.875rem' },
          success: { iconTheme: { primary: 'hsl(137 64% 37%)', secondary: '#fff' } },
        }}
      />
    </QueryClientProvider>
  </React.StrictMode>,
);
