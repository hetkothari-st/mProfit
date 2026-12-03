/**
 * One library, two shelves: the curated passages (in memory, always there) and
 * the ingested books (Postgres, may be empty or unreachable). The tools see a
 * single async store. Curated sources win on an id clash; search interleaves
 * the two shelves by rank so neither crowds the other out, since BM25 and
 * Postgres ts_rank scores are not comparable.
 */
import type { AsyncKnowledgeStore } from './dbStore.js';
import type { KnowledgeStore, SearchResult } from './store.js';

export function createCompositeStore(curated: KnowledgeStore, shelf: AsyncKnowledgeStore): AsyncKnowledgeStore {
  return {
    async catalog(filter) {
      const mine = curated.catalog(filter);
      const have = new Set(mine.map((s) => s.id));
      return [...mine, ...(await shelf.catalog(filter)).filter((s) => !have.has(s.id))];
    },

    async search(query, opts = {}) {
      const limit = Math.min(Math.max(opts.limit ?? 5, 1), 8);
      const [a, b] = [curated.search(query, { ...opts, limit }), await shelf.search(query, { ...opts, limit })];
      const out: SearchResult[] = [];
      for (let i = 0; out.length < limit && (i < a.length || i < b.length); i++) {
        if (a[i]) out.push(a[i]!);
        if (b[i] && out.length < limit) out.push(b[i]!);
      }
      return out;
    },

    async readEntry(id) {
      return curated.readEntry(id) ?? (await shelf.readEntry(id));
    },

    async readSource(sourceId, opts) {
      return curated.readSource(sourceId, opts) ?? (await shelf.readSource(sourceId, opts));
    },
  };
}

let library: AsyncKnowledgeStore | null = null;

/**
 * The store the assistant's library tools use: curated passages plus the book
 * shelf. Prisma is loaded on first use, so importing this never opens a
 * database connection (evals and unit tests run without one).
 */
export async function getLibrary(): Promise<AsyncKnowledgeStore> {
  if (library) return library;
  const [{ getKnowledgeStore }, { createDbStore }, { prisma }] = await Promise.all([
    import('./store.js'),
    import('./dbStore.js'),
    import('../../lib/prisma.js'),
  ]);
  library = createCompositeStore(getKnowledgeStore(), createDbStore(prisma));
  return library;
}
