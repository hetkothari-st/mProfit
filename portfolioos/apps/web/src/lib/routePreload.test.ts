import { describe, expect, it, vi } from 'vitest';
import { createPreloader, IDLE_PRELOAD_PATHS } from './routePreload';
import { ROUTE_LOADERS } from './routeLoaders';

const table = (loaders: Record<string, () => Promise<unknown>>) => () => Promise.resolve(loaders);
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('createPreloader', () => {
  it('starts the loader for a known path once, however often it is called', async () => {
    const load = vi.fn().mockResolvedValue({});
    const { preload } = createPreloader(table({ '/loans': load }));
    preload('/loans');
    preload('/loans');
    preload('/loans');
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does nothing for unknown or parameterised paths and empty input', async () => {
    const load = vi.fn().mockResolvedValue({});
    const { preload } = createPreloader(table({ '/loans': load }));
    preload('/nope');
    preload('/loans/123');
    preload('');
    await flush();
    expect(load).not.toHaveBeenCalled();
  });

  it('matches through a query string, hash and trailing slash', async () => {
    const load = vi.fn().mockResolvedValue({});
    const { preload } = createPreloader(table({ '/loans': load }));
    preload('/loans/?tab=emi#top');
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed download instead of remembering it as done', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const { preload } = createPreloader(table({ '/loans': load }));
    preload('/loans');
    await flush();
    preload('/loans');
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('retries when the loader table itself fails to load', async () => {
    const load = vi.fn().mockResolvedValue({});
    const getLoaders = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ '/loans': load });
    const { preload } = createPreloader(getLoaders);
    preload('/loans');
    await flush();
    preload('/loans');
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never throws, and leaves no unhandled rejection, when a loader fails', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const { preload } = createPreloader(table({ '/loans': () => Promise.reject(new Error('boom')) }));
    expect(() => preload('/loans')).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('route table', () => {
  it('has a loader for every idle-preloaded path', () => {
    for (const path of IDLE_PRELOAD_PATHS) {
      expect(ROUTE_LOADERS[path], path).toBeTypeOf('function');
    }
  });

  it('only lists static paths', () => {
    for (const path of Object.keys(ROUTE_LOADERS)) {
      expect(path.startsWith('/')).toBe(true);
      expect(path).not.toContain(':');
    }
  });
});
