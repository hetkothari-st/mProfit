/**
 * Phones: wide data tables become stacked cards (one card per row, each value
 * labelled by its column header) so nobody has to scroll sideways to read a row.
 *
 * Done as a DOM pass instead of per-table markup so every current and future
 * table with four or more columns gets it. The layout itself is CSS in
 * globals.css (`table.m-stack`, only under 768px); this just marks the tables
 * and copies each header into a `data-label` on its cells. Opt a table out
 * with `data-no-stack`; tables that already switch to `block` on phones
 * (class `block`) are left alone.
 */
const MIN_COLUMNS = 4;

function headerCells(table: HTMLTableElement): HTMLTableCellElement[] {
  const inHead = table.querySelectorAll<HTMLTableCellElement>('thead th');
  if (inHead.length > 0) return [...inHead];
  const firstRow = table.querySelector('tr');
  return firstRow ? [...firstRow.querySelectorAll<HTMLTableCellElement>('th')] : [];
}

function label(table: HTMLTableElement): void {
  if (table.hasAttribute('data-no-stack') || table.classList.contains('block')) return;
  const heads = headerCells(table);
  if (heads.length < MIN_COLUMNS) return;
  // A header may span columns; expand to one label per column.
  const labels: string[] = [];
  for (const h of heads) {
    const text = (h.textContent ?? '').trim();
    for (let i = 0; i < Math.max(1, h.colSpan); i++) labels.push(text);
  }
  table.classList.add('m-stack');
  for (const row of table.querySelectorAll<HTMLTableRowElement>('tbody tr, tfoot tr')) {
    let col = 0;
    for (const cell of row.cells) {
      if (cell.tagName === 'TD') {
        const text = cell.colSpan > 1 ? '' : (labels[col] ?? '');
        if (cell.getAttribute('data-label') !== text) cell.setAttribute('data-label', text);
      }
      col += Math.max(1, cell.colSpan);
    }
  }
}

export function labelStackedTables(root: ParentNode = document): void {
  for (const t of root.querySelectorAll<HTMLTableElement>('table')) label(t);
}

export function installStackedTables(): void {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  let queued = false;
  const run = () => {
    queued = false;
    labelStackedTables();
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  run();
}
