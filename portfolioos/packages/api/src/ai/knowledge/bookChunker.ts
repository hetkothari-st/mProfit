/**
 * Turns the text of a book (one string per page) into passages the library can
 * search and read: clean the extraction, find headings, and cut at paragraph
 * boundaries into chunks of a readable size. Pure and deterministic, so the same
 * PDF always yields the same chunk ids and a re-ingest replaces rather than
 * duplicates.
 *
 * PDF text is messy: running headers and footers repeat on every page, words are
 * hyphenated across line breaks, lines are hard-wrapped inside paragraphs, and
 * page numbers sit on their own line. Each is handled here, because a passage
 * that begins "Chapter 4 - Risk 57" is a worse passage.
 */

export interface BookChunk {
  /** 1-based position in the book; stable for a given text. */
  ord: number;
  /** Nearest heading above the chunk, if one was found. */
  heading: string | null;
  /** Page the chunk starts on (1-based, as in the PDF). */
  page: number;
  text: string;
}

export interface ChunkOptions {
  /** Aim for chunks around this many characters. */
  targetChars?: number;
  /** Never exceed this (a single huge paragraph is split on sentences). */
  maxChars?: number;
  /** Drop chunks shorter than this (title pages, blank pages). */
  minChars?: number;
}

const DEFAULTS = { targetChars: 1100, maxChars: 1600, minChars: 120 };

/** Lines that appear on at least this share of pages are running headers/footers. */
const REPEAT_SHARE = 0.4;
const MIN_PAGES_FOR_REPEATS = 6;

const norm = (line: string) => line.trim().replace(/\d+/g, '#').toLowerCase();

export function findRunningLines(pages: readonly string[]): Set<string> {
  if (pages.length < MIN_PAGES_FOR_REPEATS) return new Set();
  const count = new Map<string, number>();
  for (const p of pages) {
    const seen = new Set<string>();
    const lines = p
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    // Headers and footers live at the edges of a page.
    for (const l of [...lines.slice(0, 2), ...lines.slice(-2)]) {
      const k = norm(l);
      if (k.length > 0 && k.length <= 90 && !seen.has(k)) {
        seen.add(k);
        count.set(k, (count.get(k) ?? 0) + 1);
      }
    }
  }
  const out = new Set<string>();
  for (const [k, n] of count) if (n / pages.length >= REPEAT_SHARE) out.add(k);
  return out;
}

const isPageNumber = (l: string) => /^(page\s+)?\d{1,4}$/i.test(l.trim()) || /^[ivxlc]{1,7}$/i.test(l.trim());

const HEADING = /^(chapter|part|section)\s+[\divxlc]+\b.*$/i;
function looksLikeHeading(line: string): boolean {
  const l = line.trim();
  if (l.length < 3 || l.length > 80 || /[.,;:]$/.test(l)) return false;
  if (HEADING.test(l)) return true;
  const letters = l.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase()) return true; // ALL CAPS
  const words = l.split(/\s+/);
  return words.length >= 2 && words.length <= 9 && words.every((w) => /^[A-Z0-9]/.test(w));
}

interface Para {
  page: number;
  heading: string | null;
  text: string;
}

function parasOf(pages: readonly string[]): Para[] {
  const running = findRunningLines(pages);
  const out: Para[] = [];
  let heading: string | null = null;
  let buf: string[] = [];
  let bufPage = 1;

  const flush = () => {
    if (buf.length === 0) return;
    // Re-join hard-wrapped lines; remove hyphenation at line ends.
    const text = buf
      .join(' ')
      .replace(/(\w)- (?=[a-z])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) out.push({ page: bufPage, heading, text });
    buf = [];
  };

  pages.forEach((raw, i) => {
    const page = i + 1;
    for (const line of raw.split('\n')) {
      const l = line.trim();
      if (!l) {
        flush();
        continue;
      }
      if (isPageNumber(l) || running.has(norm(l))) continue;
      if (looksLikeHeading(l) && buf.length === 0) {
        heading = l.replace(/\s+/g, ' ');
        continue;
      }
      if (buf.length === 0) bufPage = page;
      buf.push(l);
    }
    flush(); // extracted text does not reliably continue a paragraph across a page
  });
  return out;
}

function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && cur.length + s.length + 1 > maxChars) {
      out.push(cur);
      cur = s;
    } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  // A "sentence" longer than maxChars (no punctuation): hard cut on a word boundary.
  return out.flatMap((c) => {
    const parts: string[] = [];
    let rest = c;
    while (rest.length > maxChars) {
      const cut = rest.lastIndexOf(' ', maxChars);
      const at = cut > maxChars / 2 ? cut : maxChars;
      parts.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  });
}

export function chunkBook(pages: readonly string[], opts: ChunkOptions = {}): BookChunk[] {
  const { targetChars, maxChars, minChars } = { ...DEFAULTS, ...opts };
  const chunks: Array<Omit<BookChunk, 'ord'>> = [];
  let cur: { heading: string | null; page: number; parts: string[]; len: number } | null = null;

  const close = () => {
    if (cur) {
      const text = cur.parts.join('\n\n');
      if (text.length >= minChars) chunks.push({ heading: cur.heading, page: cur.page, text });
    }
    cur = null;
  };

  for (const p of parasOf(pages)) {
    for (const piece of splitLong(p.text, maxChars)) {
      // A new heading always starts a new chunk, so a chunk never straddles two sections.
      if (cur && (cur.heading !== p.heading || cur.len + piece.length > targetChars)) close();
      if (!cur) cur = { heading: p.heading, page: p.page, parts: [], len: 0 };
      cur.parts.push(piece);
      cur.len += piece.length;
    }
  }
  close();
  return chunks.map((c, i) => ({ ...c, ord: i + 1 }));
}

/** Average characters per page: a scanned (image-only) PDF extracts almost nothing. */
export function looksScanned(pages: readonly string[]): boolean {
  if (pages.length === 0) return true;
  const total = pages.reduce((a, p) => a + p.replace(/\s+/g, '').length, 0);
  return total / pages.length < 200;
}
