/**
 * Put a book on the adviser's library shelf.
 *
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiBookIngest.ts <book.pdf|.txt> \
 *       --title "Let's Talk Money" --author "Monika Halan" [--year 2018] [--edition "2nd ed."] [--topics retirement,insurance]
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiBookIngest.ts --list
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiBookIngest.ts --disable shelf:<id>   # or --enable
 *   pnpm --filter @everypaisa/api exec tsx scripts/aiBookIngest.ts --dry-run <book.pdf> ...  # chunk only, no database
 *
 * Writes through DATABASE_URL, so point it at the database you mean (production
 * ingest = the Railway database URL, owner connection). Re-running on the same
 * file changes nothing. The book's text goes into the database only, never into
 * the repository: only ingest books you have the right to use this way, and
 * never commit the PDFs.
 */
import { readFileSync } from 'node:fs';
import { chunkBook, looksScanned } from '../src/ai/knowledge/bookChunker.js';
import { extractPdfPages } from '../src/ai/knowledge/bookPdf.js';
import { ingestBook, shelfIdFor, type IngestDb } from '../src/ai/knowledge/bookIngest.js';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flagsWithValue = new Set(['title', 'author', 'year', 'edition', 'topics', 'enable', 'disable']);

async function pagesOf(file: string): Promise<string[]> {
  if (/\.pdf$/i.test(file)) return extractPdfPages(readFileSync(file));
  // Plain text: split on form feeds if present, else into ~3,000-character "pages".
  const text = readFileSync(file, 'utf8');
  if (text.includes('\f')) return text.split('\f');
  const out: string[] = [];
  for (let i = 0; i < text.length; i += 3000) out.push(text.slice(i, i + 3000));
  return out;
}

async function main(): Promise<number> {
  const file = argv.find((a, i) => !a.startsWith('--') && !flagsWithValue.has((argv[i - 1] ?? '').replace(/^--/, '')));

  if (argv.includes('--dry-run')) {
    if (!file) return usage();
    const pages = await pagesOf(file);
    const chunks = chunkBook(pages);
    console.log(`${pages.length} pages → ${chunks.length} passages${looksScanned(pages) ? ' (looks scanned: would be refused)' : ''}`);
    for (const c of chunks.slice(0, 3)) console.log(`\n[${c.ord}] p.${c.page} ${c.heading ?? '(no heading)'}\n${c.text.slice(0, 300)}…`);
    return 0;
  }

  const { prisma } = await import('../src/lib/prisma.js');
  const { runAsSystem } = await import('../src/lib/requestContext.js');
  try {
    if (argv.includes('--list')) {
      const books = await runAsSystem(() => prisma.libraryBook.findMany({ orderBy: { title: 'asc' } }));
      if (books.length === 0) console.log('The shelf is empty.');
      for (const b of books) console.log(`${b.enabled ? 'on ' : 'off'} ${b.sourceId}  ${b.title} — ${b.author}  (${b.chunkCount} passages)`);
      return 0;
    }
    for (const [flag, enabled] of [['enable', true], ['disable', false]] as const) {
      const id = arg(flag);
      if (id) {
        const r = await runAsSystem(() => prisma.libraryBook.updateMany({ where: { sourceId: id }, data: { enabled } }));
        console.log(r.count ? `${flag}d ${id}` : `No book ${id}. Use --list.`);
        return r.count ? 0 : 1;
      }
    }
    const title = arg('title');
    const author = arg('author');
    if (!file || !title || !author) return usage();
    const year = arg('year') ? Number(arg('year')) : undefined;
    const meta = { title, author, year, edition: arg('edition'), topics: arg('topics')?.split(',').map((t) => t.trim()).filter(Boolean) };
    console.log(`Reading ${file} → ${shelfIdFor(meta)}`);
    const pages = await pagesOf(file);
    const result = await runAsSystem(() => ingestBook(prisma as unknown as IngestDb, meta, pages));
    console.log(`${result.status}: ${result.chunks} passages from ${result.pages} pages as ${result.sourceId}`);
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

function usage(): number {
  console.error('Usage: aiBookIngest.ts <book.pdf> --title T --author A [--year Y --edition E --topics a,b] | --list | --enable ID | --disable ID | --dry-run <book.pdf>');
  return 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
