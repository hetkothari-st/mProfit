// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { labelStackedTables } from './stackedTables';

function table(html: string): HTMLTableElement {
  document.body.innerHTML = html;
  labelStackedTables();
  return document.querySelector('table') as HTMLTableElement;
}

describe('labelStackedTables', () => {
  it('labels cells of a 4+ column table from its headers', () => {
    const t = table(
      '<table><thead><tr><th>Member</th><th>Assets</th><th>Loans</th><th>Net</th></tr></thead>' +
        '<tbody><tr><td>A</td><td>1</td><td>2</td><td>3</td></tr><tr><td colspan="4">note</td></tr></tbody></table>',
    );
    expect(t.classList.contains('m-stack')).toBe(true);
    const cells = [...t.querySelectorAll('td')].map((c) => c.getAttribute('data-label'));
    expect(cells).toEqual(['Member', 'Assets', 'Loans', 'Net', '']);
  });
  it('leaves narrow, opted-out and block tables alone', () => {
    expect(table('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>').classList.contains('m-stack')).toBe(false);
    expect(table('<table data-no-stack><thead><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr></thead></table>').classList.contains('m-stack')).toBe(false);
    expect(table('<table class="block"><thead><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr></thead></table>').classList.contains('m-stack')).toBe(false);
  });
});
