import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Text below 11px is hard to read on a phone. The uppercase eyebrow labels are
 * the smallest text the app uses and sit at 11px; nothing goes under that.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

const ROOT = join(__dirname, '..');

describe('minimum text size', () => {
  it('has no text-[10px], text-[10.5px] or smaller utility', () => {
    // aria-hidden glyphs (the up/down triangles) are decoration, not text.
    const small = /text-\[(10|10\.5|9|9\.5|8|8\.5|7)px\]/;
    const offenders = sourceFiles(ROOT)
      .filter((f) => readFileSync(f, 'utf8').split('\n').some((l) => small.test(l) && !l.includes('aria-hidden')))
      .map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });
});
