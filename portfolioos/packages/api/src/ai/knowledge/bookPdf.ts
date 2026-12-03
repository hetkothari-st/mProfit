/**
 * Text out of a book PDF, one string per page, with paragraph breaks kept.
 *
 * pdf.js gives text items with positions but no paragraph structure. A new
 * line is a vertical step of about one line height; a paragraph break is a
 * visibly bigger gap, which becomes a blank line so bookChunker can cut
 * on paragraphs. Uses pdfjs-dist (the project's PDF reader) rather than
 * pdf-parse, whose bundled pdf.js cannot read newer PDFs.
 */

export interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
  /** [a, b, c, d, x, y]: y is the baseline (PDF space, grows upward). */
  transform?: number[];
  height?: number;
}

/** A gap bigger than this many line heights starts a new paragraph. */
const PARAGRAPH_GAP = 1.6;

export function pageTextFromItems(items: readonly PdfTextItem[]): string {
  let out = '';
  let lastY: number | null = null;
  let lineHeight = 0;
  for (const it of items) {
    const y = it.transform?.[5];
    const h = it.height && it.height > 0 ? it.height : lineHeight;
    if (it.str && typeof y === 'number' && lastY !== null && lastY - y > 0.5 && h > 0) {
      // Moved down a line. If the step is much more than one line, it is a paragraph break.
      if (!out.endsWith('\n')) out += '\n';
      if (lastY - y > h * PARAGRAPH_GAP) out += '\n';
    }
    if (it.str) {
      out += it.str;
      if (typeof y === 'number') lastY = y;
      if (h > 0) lineHeight = h;
    }
    if (it.hasEOL && !out.endsWith('\n')) out += '\n';
    else if (it.str && !it.hasEOL && !out.endsWith(' ') && !out.endsWith('\n')) out += ' ';
  }
  return out;
}

export async function extractPdfPages(buf: Buffer): Promise<string[]> {
  if (buf.length === 0) throw new Error('Empty PDF file.');
  // pdf.js transfers the buffer it is given, so pass a standalone copy, not Node's pooled one.
  const standalone = new ArrayBuffer(buf.byteLength);
  new Uint8Array(standalone).set(buf);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: standalone, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(pageTextFromItems(content.items as PdfTextItem[]));
    }
    return pages;
  } finally {
    await doc.cleanup();
    await task.destroy();
  }
}
