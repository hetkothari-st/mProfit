import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));
vi.mock('../../src/lib/logger.js', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const { chunkBook, findRunningLines, looksScanned } = await import('../../src/ai/knowledge/bookChunker.js');
const { pageTextFromItems } = await import('../../src/ai/knowledge/bookPdf.js');
const { ingestBook, shelfIdFor } = await import('../../src/ai/knowledge/bookIngest.js');
const { createDbStore } = await import('../../src/ai/knowledge/dbStore.js');
const { createCompositeStore } = await import('../../src/ai/knowledge/compositeStore.js');
const { createMemoryStore } = await import('../../src/ai/knowledge/store.js');

const para = (n: number) => `Sentence number ${n} talks about saving regularly and keeping costs low over a long time. `.repeat(6).trim();

describe('book chunker', () => {
  it('joins wrapped lines, removes hyphenation, page numbers and running headers', () => {
    const pages = Array.from({ length: 8 }, (_, i) =>
      [`MONEY BOOK`, '', `Note ${'abcdefgh'[i]} is a long para-`, `graph that wraps across lines and keeps going to make a sentence`, `with enough words in it to matter for a chunk.`, '', String(i + 10), `Page ${i + 1} header`].join('\n'),
    );
    const chunks = chunkBook(pages, { minChars: 20 });
    expect(chunks.length).toBeGreaterThan(0);
    const all = chunks.map((c) => c.text).join(' ');
    expect(all).toContain('paragraph that wraps');
    expect(all).not.toMatch(/MONEY BOOK|header|\b1[0-9]\b/);
  });

  it('finds lines repeated at page edges only when there are enough pages', () => {
    const pages = Array.from({ length: 6 }, (_, i) => `Running Title ${i}\nbody ${i}\nbody two\nbody three\nfooter ${i}`);
    expect(findRunningLines(pages).has('running title #')).toBe(true);
    expect(findRunningLines(pages.slice(0, 3)).size).toBe(0);
  });

  it('starts a new chunk at a heading and records heading and page', () => {
    const pages = ['CHAPTER 1\n' + para(1) + '\n\nCHAPTER 2\n' + para(2), para(3)];
    const chunks = chunkBook(pages);
    const headings = chunks.map((c) => c.heading);
    expect(headings).toContain('CHAPTER 1');
    expect(headings).toContain('CHAPTER 2');
    expect(chunks.find((c) => c.heading === 'CHAPTER 2')!.page).toBe(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(1700);
  });

  it('splits one huge paragraph and is deterministic with 1-based ords', () => {
    const big = Array.from({ length: 60 }, (_, i) => `Sentence ${i} here.`).join(' ');
    const a = chunkBook([big], { maxChars: 300, targetChars: 250, minChars: 10 });
    expect(a.length).toBeGreaterThan(2);
    expect(a.map((c) => c.ord)).toEqual(a.map((_, i) => i + 1));
    expect(chunkBook([big], { maxChars: 300, targetChars: 250, minChars: 10 })).toEqual(a);
  });

  it('drops fragments and detects scanned PDFs', () => {
    expect(chunkBook(['tiny'])).toEqual([]);
    expect(looksScanned(['', ' ', '12'])).toBe(true);
    expect(looksScanned([para(1) + para(2)])).toBe(false);
  });
});

describe('pdf text items', () => {
  it('turns a bigger vertical gap into a paragraph break', () => {
    const item = (str: string, y: number) => ({ str, transform: [1, 0, 0, 1, 0, y], height: 10, hasEOL: true });
    const text = pageTextFromItems([item('Line one', 700), item('Line two', 688), item('New paragraph', 660)]);
    expect(text).toBe('Line one\nLine two\n\nNew paragraph\n');
  });
});

describe('book ingest', () => {
  function fakeDb(existing: { id: string; textHash: string } | null) {
    const calls = { upsert: 0, deleted: 0, created: 0 };
    const db = {
      libraryBook: { findUnique: async () => existing },
      $transaction: async <T,>(fn: (tx: unknown) => Promise<T>) =>
        fn({
          libraryBook: {
            upsert: async () => {
              calls.upsert++;
              return { id: 'b1' };
            },
          },
          libraryChunk: {
            deleteMany: async () => void calls.deleted++,
            createMany: async ({ data }: { data: unknown[] }) => void (calls.created += data.length),
          },
        }),
    };
    return { db: db as never, calls };
  }
  const pages = [para(1), para(2), para(3), para(4)];
  const meta = { title: "Let's Talk Money", author: 'Monika Halan' };

  it('derives a stable shelf id', () => {
    expect(shelfIdFor(meta)).toBe('shelf:let-s-talk-money-halan');
  });

  it('creates, then is a no-op for identical text, and replaces changed text', async () => {
    const first = fakeDb(null);
    const r1 = await ingestBook(first.db, meta, pages);
    expect(r1).toMatchObject({ status: 'created', sourceId: 'shelf:let-s-talk-money-halan' });
    expect(first.calls.created).toBe(r1.chunks);

    // Same text again: find the hash the first run computed by replaying through a db that echoes it.
    let hash = '';
    await ingestBook(
      { libraryBook: { findUnique: async () => null }, $transaction: async (fn: never) => (fn as (tx: unknown) => Promise<unknown>)({ libraryBook: { upsert: async (a: { create: { textHash: string } }) => ((hash = a.create.textHash), { id: 'b1' }) }, libraryChunk: { deleteMany: async () => 0, createMany: async () => 0 } }) } as never,
      meta,
      pages,
    );
    const same = fakeDb({ id: 'b1', textHash: hash });
    expect((await ingestBook(same.db, meta, pages)).status).toBe('unchanged');
    expect(same.calls.upsert).toBe(0);

    const changed = fakeDb({ id: 'b1', textHash: 'old' });
    expect((await ingestBook(changed.db, meta, pages)).status).toBe('replaced');
    expect(changed.calls.deleted).toBe(1);
  });

  it('refuses scanned files, empty books and missing metadata', async () => {
    const { db } = fakeDb(null);
    await expect(ingestBook(db, meta, ['', '', ''])).rejects.toThrow(/scanned/);
    await expect(ingestBook(db, { title: '', author: 'A' }, pages)).rejects.toThrow(/title and an author/);
  });
});

describe('book shelf in the library', () => {
  const books = [{ sourceId: 'shelf:x-halan', title: 'X', author: 'Halan', year: 2018, edition: null, topics: ['insurance'], enabled: true, chunkCount: 3 }];
  const chunk = { entryId: 'bk:x-halan-2', bookId: 'b1', ord: 2, heading: 'Term cover', page: 41, text: 'Buy term cover early.', book: { ...books[0], id: 'b1' } };
  const db = {
    libraryBook: { findMany: async () => books, findUnique: async () => ({ id: 'b1' }) },
    libraryChunk: {
      findUnique: async ({ where }: { where: { entryId: string } }) => (where.entryId === chunk.entryId ? chunk : null),
      findFirst: async ({ where }: { where: { ord: number } }) => (where.ord === 1 ? { entryId: 'bk:x-halan-1', heading: null, page: 40 } : null),
      findMany: async () => [{ entryId: 'bk:x-halan-1', heading: null, page: 40 }, { entryId: chunk.entryId, heading: 'Term cover', page: 41 }],
    },
    $queryRaw: async () => [{ entryId: chunk.entryId, sourceId: 'shelf:x-halan', heading: 'Term cover', page: 41, text: chunk.text, rank: 0.4, edition: null, title: 'X', author: 'Halan' }],
  };
  const shelf = createDbStore(db as never);

  it('searches, reads and lists a book with a credit that names the page', async () => {
    const [hit] = await shelf.search('term cover');
    expect(hit).toMatchObject({ id: 'bk:x-halan-2', sourceId: 'shelf:x-halan', stale: false });
    expect(hit!.credit).toBe('from "X" by Halan, p. 41');
    const e = await shelf.readEntry('bk:x-halan-2');
    expect(e).toMatchObject({ principle: 'Buy term cover early.', previous: { id: 'bk:x-halan-1', title: 'p. 40' }, next: null });
    expect((await shelf.readSource('shelf:x-halan'))!.entries).toHaveLength(2);
    expect(await shelf.readEntry('xa-01-smart-goals')).toBeNull();
  });

  it('merges with the curated shelf and puts both in the catalogue and in search', async () => {
    const lib = createCompositeStore(createMemoryStore(), shelf);
    const cat = await lib.catalog({ kind: 'BOOK' });
    expect(cat.map((c) => c.id)).toContain('shelf:x-halan');
    expect(cat.length).toBeGreaterThan(1);
    const hits = await lib.search('term cover insurance');
    expect(hits.map((h) => h.id)).toContain('bk:x-halan-2');
    expect(await lib.readEntry('bk:x-halan-2')).not.toBeNull();
    expect(await lib.readEntry('xa-01-smart-goals')).not.toBeNull();
  });

  it('keeps the curated library working when the database is down', async () => {
    const broken = createDbStore({ libraryBook: { findMany: async () => { throw new Error('db down'); } }, libraryChunk: {}, $queryRaw: async () => { throw new Error('db down'); } } as never);
    const lib = createCompositeStore(createMemoryStore(), broken);
    expect((await lib.catalog()).length).toBeGreaterThan(10);
    expect((await lib.search('compounding returns')).length).toBeGreaterThan(0);
  });
});
