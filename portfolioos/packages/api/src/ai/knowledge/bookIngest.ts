/**
 * Puts one book on the shelf: chunk it, then replace its rows in a single
 * transaction. Re-ingesting the same text is a no-op (textHash); a different
 * text for the same book replaces the old chunks, so ids never duplicate.
 * Split from the script so it can be tested with a stand-in database.
 */
import { createHash } from 'node:crypto';
import { chunkBook, looksScanned } from './bookChunker.js';

export interface BookMeta {
  title: string;
  author: string;
  year?: number;
  edition?: string;
  topics?: string[];
}

export interface IngestResult {
  status: 'created' | 'replaced' | 'unchanged';
  sourceId: string;
  chunks: number;
  pages: number;
}

export const slugOf = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export const shelfIdFor = (m: Pick<BookMeta, 'title' | 'author'>): string => `shelf:${slugOf(m.title)}-${slugOf(m.author.split(/\s+/).pop() ?? m.author)}`;

/** The slice of the Prisma client the ingest needs. */
export interface IngestDb {
  libraryBook: {
    findUnique(args: { where: { sourceId: string }; select: { id: true; textHash: true } }): Promise<{ id: string; textHash: string } | null>;
  };
  $transaction<T>(fn: (tx: IngestTx) => Promise<T>): Promise<T>;
}
export interface IngestTx {
  libraryBook: {
    upsert(args: unknown): Promise<{ id: string }>;
  };
  libraryChunk: {
    deleteMany(args: { where: { bookId: string } }): Promise<unknown>;
    createMany(args: { data: Array<{ bookId: string; entryId: string; ord: number; heading: string | null; page: number; text: string }> }): Promise<unknown>;
  };
}

export async function ingestBook(db: IngestDb, meta: BookMeta, pages: readonly string[]): Promise<IngestResult> {
  if (!meta.title.trim() || !meta.author.trim()) throw new Error('A book needs a title and an author.');
  if (looksScanned(pages)) {
    throw new Error('This PDF has almost no text (it looks scanned). Run OCR on it first, then ingest the result.');
  }
  const chunks = chunkBook(pages);
  if (chunks.length === 0) throw new Error('No readable passages were found in this file.');

  const sourceId = shelfIdFor(meta);
  const textHash = createHash('sha256').update(chunks.map((c) => `${c.heading ?? ''}\n${c.text}`).join('\n\n')).digest('hex');
  const existing = await db.libraryBook.findUnique({ where: { sourceId }, select: { id: true, textHash: true } });
  if (existing && existing.textHash === textHash) return { status: 'unchanged', sourceId, chunks: chunks.length, pages: pages.length };

  const slug = sourceId.slice('shelf:'.length);
  await db.$transaction(async (tx) => {
    const fields = {
      title: meta.title.trim(),
      author: meta.author.trim(),
      year: meta.year ?? null,
      edition: meta.edition ?? null,
      topics: meta.topics ?? [],
      chunkCount: chunks.length,
      textHash,
    };
    const book = await tx.libraryBook.upsert({ where: { sourceId }, create: { sourceId, ...fields }, update: fields });
    await tx.libraryChunk.deleteMany({ where: { bookId: book.id } });
    // Batches keep each statement well under Postgres's parameter limit.
    for (let i = 0; i < chunks.length; i += 200) {
      await tx.libraryChunk.createMany({
        data: chunks.slice(i, i + 200).map((c) => ({
          bookId: book.id,
          entryId: `bk:${slug}-${c.ord}`,
          ord: c.ord,
          heading: c.heading,
          page: c.page,
          text: c.text,
        })),
      });
    }
  });
  return { status: existing ? 'replaced' : 'created', sourceId, chunks: chunks.length, pages: pages.length };
}
