import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The browser draws its own date box from the browser's region, so every date
 * the app asks for goes through components/ui/date-input (dd/mm/yyyy always).
 * A native <Input type="date"> sneaking back in shows mm/dd/yyyy to a user on
 * a US-set browser. Two were missed on the first sweep because the type came in
 * through a helper call (`{...field('x', 'date')}`), which a search for
 * type="date" does not see — so this looks for both shapes.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

const ROOT = join(__dirname, '..');
// The component itself holds the one native date input it uses to open the calendar.
const ALLOWED = new Set(['components/ui/date-input.tsx']);

describe('no native date boxes', () => {
  it('uses <DateInput> wherever a date is asked for', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(ROOT)) {
      const rel = relative(ROOT, file).split('\\').join('/');
      if (ALLOWED.has(rel)) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith('*') || code.startsWith('//') || code.startsWith('/*')) return;
        // <Input ... type="date">  /  <input type="date">
        if (/type="date"/.test(line) && !/DateInput|<Field /.test(line)) offenders.push(`${rel}:${i + 1}  ${code.slice(0, 90)}`);
        // <Input {...field('x', 'date')} />  — the type arrives through a helper
        if (/<Input\b[^>]*\{\.\.\.\w+\([^)]*['"]date['"]\)\}/.test(line)) offenders.push(`${rel}:${i + 1}  ${code.slice(0, 90)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
