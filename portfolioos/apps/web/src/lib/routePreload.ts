/**
 * Route preloading.
 *
 * Every page is its own lazy chunk, so opening a page downloads only that
 * page. The cost is that the FIRST click on a page waits for its chunk. This
 * file starts that download earlier — when the pointer or keyboard focus
 * reaches a link (the click usually follows 100-300 ms later), and for the
 * handful of most-used pages once the browser is idle.
 *
 * The `import()` specifiers in routeLoaders.ts are the same modules App.tsx lazy-loads, so
 * Vite resolves them to the SAME chunk: preloading warms exactly what
 * `React.lazy` will ask for, nothing is downloaded twice, and a preload that
 * is never followed by a visit costs only the bandwidth. Moving a page in
 * App.tsx without updating its line there is a type error (bad import path),
 * not a silent regression.
 *
 * Only static, user-facing routes are listed. Parameterised routes
 * (`/loans/:id`) are reached from a list page that is already loaded.
 */

type Loader = () => Promise<unknown>;

type LoaderTable = Record<string, Loader>;

/** Pages worth fetching in idle time: the ones most sessions touch. */
export const IDLE_PRELOAD_PATHS: readonly string[] = [
  '/portfolios',
  '/transactions',
  '/mutual-funds',
  '/stocks',
  '/reports',
  '/loans',
  '/analytics',
  '/insurance',
];

function normalise(to: string): string {
  const path = to.split('?')[0]!.split('#')[0]!;
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * A preloader over an (async) table of loaders. Exported as a factory so the behaviour
 * is testable without importing 60 real pages.
 */
export function createPreloader(getLoaders: () => Promise<LoaderTable>) {
  const started = new Set<string>();

  function preload(to: string): void {
    const path = normalise(to);
    if (!path || started.has(path)) return;
    started.add(path);
    // A failed fetch (offline blip) must not be remembered as "done": the
    // next hover should try again. It is also never surfaced — the real
    // navigation will report a genuine failure through the route fallback.
    void getLoaders()
      .then((loaders) => {
        const load = loaders[path];
        // Unknown path (parameterised, redirect, typo): nothing to warm.
        if (!load) return undefined;
        return load();
      })
      .catch(() => {
        started.delete(path);
      });
  }

  return { preload };
}

const shared = createPreloader(() => import('./routeLoaders').then((m) => m.ROUTE_LOADERS));

/** Start downloading the chunk behind `to`, if it has one. Safe to call repeatedly. */
export const preloadRoute = shared.preload;

/** Event handlers for a link: preload on hover, keyboard focus, or touch. */
export function preloadOnIntent(to: string) {
  const go = () => preloadRoute(to);
  return { onMouseEnter: go, onFocus: go, onTouchStart: go };
}

interface NetworkInformation {
  saveData?: boolean;
  effectiveType?: string;
}

/** Skip speculative downloads when the user has asked to save data or is on a slow link. */
function shouldSkipIdlePreload(): boolean {
  if (typeof navigator === 'undefined') return true;
  const conn = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  if (!conn) return false;
  return conn.saveData === true || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
}

/**
 * Preload the common pages one at a time while the browser is idle. Returns a
 * cancel function for effect cleanup.
 */
export function preloadCommonRoutesWhenIdle(paths: readonly string[] = IDLE_PRELOAD_PATHS): () => void {
  if (shouldSkipIdlePreload()) return () => {};
  let cancelled = false;
  let handle: number | undefined;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let index = 0;

  const schedule = (cb: () => void) => {
    handle = w.requestIdleCallback
      ? w.requestIdleCallback(cb, { timeout: 4000 })
      : window.setTimeout(cb, 1500);
  };
  const step = () => {
    if (cancelled || index >= paths.length) return;
    preloadRoute(paths[index++]!);
    schedule(step);
  };
  schedule(step);

  return () => {
    cancelled = true;
    if (handle === undefined) return;
    if (w.cancelIdleCallback) w.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
  };
}
