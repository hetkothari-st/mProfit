/**
 * The library's second shelf: books ingested from PDFs into Postgres
 * (scripts/aiBookIngest.ts), searched with Postgres full text so it scales to
 * hundreds of titles without a search service. It mirrors the curated
 * in-memory KnowledgeStore, but async; compositeStore puts both behind one set
 * of tools.
 *
 * Book text is copyrighted and lives only in the database, never in the repo.
 * Results are passages, not whole books: a search returns the start of a
 * passage, a read returns one ~1,000-character chunk and its neighbours.
 *
 * The library must keep working when the database is slow or down (evals run
 * without one), so every query here fails soft: log once, return nothing.
 */
import { logger } from '../../lib/logger.js';
import type { EntryView, LibrarySource, SearchOptions, SearchResult, SourceKind, TocView } from './store.js';

/** The extended app client; tests pass a stand-in with these three members. */
export type Db = Pick<typeof import('../../lib/prisma.js').prisma, 'libraryBook' | 'libraryChunk' | '$queryRaw'>;

const SNIPPET_CHARS = 220;
const snippet = (t: string) => (t.length <= SNIPPET_CHARS ? t : `${t.slice(0, SNIPPET_CHARS).replace(/\s+\S*$/, '')}…`);
const CATALOG_TTL_MS = 60_000;

export interface AsyncKnowledgeStore {
  catalog(filter?: { kind?: SourceKind; topic?: string; query?: string }): Promise<LibrarySource[]>;
  search(query: string, opts?: SearchOptions): Promise<SearchResult[]>;
  readEntry(id: string): Promise<EntryView | null>;
  readSource(sourceId: string, opts?: { offset?: number; limit?: number }): Promise<TocView | null>;
}

export const creditOf = (b: { title: string; author: string; edition: string | null }, page?: number | null): string =>
  `from "${b.title}" by ${b.author}${b.edition ? ` (${b.edition})` : ''}${page ? `, p. ${page}` : ''}`;

export function createDbStore(db: Db): AsyncKnowledgeStore {
  let cache: { at: number; books: LibrarySource[] } | null = null;
  let warned = false;
  const soft = async <T>(fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (!warned) {
        warned = true;
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, '[ai.library] book shelf unavailable');
      }
      return fallback;
    }
  };

  const books = () =>
    soft([] as LibrarySource[], async () => {
      if (cache && Date.now() - cache.at < CATALOG_TTL_MS) return cache.books;
      const rows = await db.libraryBook.findMany({ where: { enabled: true }, orderBy: { title: 'asc' } });
      const list: LibrarySource[] = rows.map((b) => ({
        id: b.sourceId,
        kind: 'BOOK',
        title: `${b.title} — ${b.author}`,
        edition: b.edition,
        topics: b.topics,
        entryCount: b.chunkCount,
        summary: `${b.chunkCount} passages from the book${b.year ? ` (${b.year})` : ''}`,
      }));
      cache = { at: Date.now(), books: list };
      return list;
    });

  return {
    async catalog(filter = {}) {
      if (filter.kind && filter.kind !== 'BOOK') return [];
      const q = filter.query?.trim().toLowerCase();
      return (await books()).filter(
        (s) =>
          (!filter.topic || s.topics.includes(filter.topic)) &&
          (!q || `${s.title} ${s.summary} ${s.topics.join(' ')}`.toLowerCase().includes(q)),
      );
    },

    async search(query, opts = {}) {
      if (opts.kind && opts.kind !== 'BOOK') return [];
      const q = query.trim();
      if (!q) return [];
      const limit = Math.min(Math.max(opts.limit ?? 5, 1), 8);
      return soft([] as SearchResult[], async () => {
        const all = await books();
        const wanted = opts.sourceIds?.length ? all.filter((b) => opts.sourceIds!.includes(b.id)) : all;
        const eligible = opts.topic ? wanted.filter((b) => b.topics.includes(opts.topic!)) : wanted;
        if (eligible.length === 0) return [];
        const ids = eligible.map((b) => b.id);
        const rows = await db.$queryRaw<
          Array<{
            entryId: string;
            sourceId: string;
            heading: string | null;
            page: number;
            text: string;
            rank: number;
            edition: string | null;
            title: string;
            author: string;
          }>
        >`
          WITH q AS (
            -- Any word may match, best cover first. websearch_to_tsquery alone ANDs every
            -- word, so a natural question ("how should money be split by time horizon")
            -- would find no passage that happens to contain all of them.
            SELECT replace(plainto_tsquery('english', ${q})::text, ' & ', ' | ')::tsquery AS tq
          )
          SELECT c."entryId", b."sourceId", c."heading", c."page", c."text", b."edition", b."title", b."author",
                 ts_rank_cd(c."tsv", q.tq, 32) AS rank
          FROM "LibraryChunk" c JOIN "LibraryBook" b ON b."id" = c."bookId", q
          WHERE b."enabled" AND b."sourceId" = ANY(${ids}) AND c."tsv" @@ q.tq
          ORDER BY rank DESC, c."entryId" ASC
          LIMIT ${limit}`;
        return rows.map((r) => ({
          id: r.entryId,
          sourceId: r.sourceId,
          credit: creditOf(r, r.page),
          title: r.heading ?? `${r.title}, p. ${r.page}`,
          snippet: snippet(r.text),
          asOf: null,
          stale: false,
          score: Math.round(Number(r.rank) * 1000) / 10,
        }));
      });
    },

    async readEntry(id) {
      if (!id.startsWith('bk:')) return null;
      return soft<EntryView | null>(null, async () => {
        const c = await db.libraryChunk.findUnique({ where: { entryId: id }, include: { book: true } });
        if (!c || !c.book.enabled) return null;
        const near = (ord: number) =>
          db.libraryChunk.findFirst({ where: { bookId: c.bookId, ord }, select: { entryId: true, heading: true, page: true } });
        const [prev, next] = await Promise.all([near(c.ord - 1), near(c.ord + 1)]);
        const ref = (x: { entryId: string; heading: string | null; page: number } | null) =>
          x ? { id: x.entryId, title: x.heading ?? `p. ${x.page}` } : null;
        return {
          id: c.entryId,
          sourceId: c.book.sourceId,
          credit: creditOf(c.book, c.page),
          title: c.heading ?? `${c.book.title}, p. ${c.page}`,
          principle: c.text,
          inPractice: null,
          asOf: null,
          stale: false,
          ageMonths: null,
          topics: c.book.topics,
          supersededBy: null,
          previous: ref(prev),
          next: ref(next),
        };
      });
    },

    async readSource(sourceId, opts = {}) {
      if (!sourceId.startsWith('shelf:')) return null;
      return soft<TocView | null>(null, async () => {
        const source = (await books()).find((b) => b.id === sourceId);
        if (!source) return null;
        const offset = Math.max(0, opts.offset ?? 0);
        const limit = Math.min(Math.max(opts.limit ?? 25, 1), 50);
        const book = await db.libraryBook.findUnique({ where: { sourceId }, select: { id: true } });
        if (!book) return null;
        const rows = await db.libraryChunk.findMany({
          where: { bookId: book.id },
          orderBy: { ord: 'asc' },
          skip: offset,
          take: limit,
          select: { entryId: true, heading: true, page: true },
        });
        return {
          source,
          offset,
          total: source.entryCount,
          entries: rows.map((r) => ({ id: r.entryId, title: r.heading ?? `p. ${r.page}`, asOf: null })),
        };
      });
    },
  };
}
