import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DataTable, Lightbox, sortRows } from '../src/kit/ui';
import type { DataTableColumn } from '../src/kit/ui';

/** DataTable's sorting and markup, and the Lightbox's dialog markup (rendered to text; keyboard behaviour is the browser's, in e2e/). */
interface Row { name: string | null; price: number | null; city?: string }
const rows: Row[] = [
  { name: 'Bravo', price: 30, city: 'Tbilisi' },
  { name: 'alpha', price: 5 },
  { name: null, price: 100 },
  { name: 'Charlie 10', price: null },
  { name: 'Charlie 2', price: 7 },
];
const names = (r: Row[]) => r.map((x) => x.name);

describe('sortRows', () => {
  it('text is case-insensitive and numeric-aware; missing values go last whichever way', () => {
    expect(names(sortRows(rows, { key: 'name' }, 'asc'))).toEqual(['alpha', 'Bravo', 'Charlie 2', 'Charlie 10', null]);
    expect(names(sortRows(rows, { key: 'name' }, 'desc'))).toEqual(['Charlie 10', 'Charlie 2', 'Bravo', 'alpha', null]);
  });
  it('numbers are compared as numbers, and null is never 0', () => {
    expect(sortRows(rows, { key: 'price' }, 'asc').map((r) => r.price)).toEqual([5, 7, 30, 100, null]);
    expect(sortRows(rows, { key: 'price' }, 'desc').map((r) => r.price)).toEqual([100, 30, 7, 5, null]);
  });
  it('is stable and does not touch the input', () => {
    const same = [{ name: 'a', price: 1 }, { name: 'b', price: 1 }, { name: 'c', price: 1 }];
    expect(names(sortRows(same, { key: 'price' }, 'desc'))).toEqual(['a', 'b', 'c']);
    const copy = JSON.stringify(rows);
    sortRows(rows, { key: 'name' }, 'asc');
    expect(JSON.stringify(rows)).toBe(copy);
  });
  it('sorts by a given value function', () => {
    // 'Bravo' and 'alpha' tie on length 5: the original order (Bravo first) is kept
    expect(names(sortRows(rows, { key: 'x', sortValue: (r) => (r.name ? r.name.length : null) }, 'asc'))).toEqual(['Bravo', 'alpha', 'Charlie 2', 'Charlie 10', null]);
  });
});

describe('DataTable', () => {
  const cols: DataTableColumn<Row>[] = [
    { key: 'name', label: 'Dealer', render: (r) => r.name ?? '-' },
    { key: 'price', label: 'Price', numeric: true, render: (r) => (r.price === null ? 'not estimated' : `$${r.price}`) },
    { key: 'city', label: 'City', sortable: false },
  ];
  const html = (extra: object = {}) => renderToStaticMarkup(
    <DataTable columns={cols} rows={rows} rowKey={(r) => String(r.name)} caption="Dealers by price" {...extra} />);

  it('a real table: caption, column headers, a row header per row, labelled cells for the phone layout', () => {
    const h = html();
    expect(h).toContain('<caption>Dealers by price</caption>');
    expect(h).toContain('<th scope="col"');
    expect(h).toContain('<th scope="row">Bravo</th>');
    expect(h).toContain('data-label="Price"');
    expect(h).toContain('class="num"');
  });
  it('sortable headers are buttons with aria-sort; an unsortable one is plain text', () => {
    const h = html();
    expect(h).toContain('aria-sort="none"');
    expect(h).toContain('class="dl-sortbtn"');
    expect(h).toMatch(/<th scope="col" class="">City<\/th>/);
  });
  it('a default sort is applied and announced', () => {
    const h = html({ defaultSort: { key: 'price', dir: 'desc' } });
    expect(h).toContain('aria-sort="descending"');
    expect(h.indexOf('$100')).toBeLessThan(h.indexOf('$30'));
    expect(h.indexOf('$30')).toBeLessThan(h.indexOf('$5'));
    expect(h).toContain('Sorted by Price, descending');
  });
  it('a missing price reads as its words, last in the order', () => {
    const h = html({ defaultSort: { key: 'price', dir: 'asc' } });
    expect(h).toContain('not estimated');
    expect(h.lastIndexOf('not estimated')).toBeGreaterThan(h.lastIndexOf('$100'));
  });
  it('the "Sort by" control for the phone layout lists exactly the sortable columns', () => {
    const h = html();
    expect(h).toContain('<option value="name">Dealer</option>');
    expect(h).toContain('<option value="price">Price</option>');
    expect(h).not.toContain('<option value="city">');
  });
  it('no rows is a sentence, not an empty table', () => {
    const h = renderToStaticMarkup(<DataTable columns={cols} rows={[]} rowKey={() => 'x'} caption="c" />);
    expect(h).toContain('Nothing to show here.');
    expect(h).not.toContain('<table');
    expect(renderToStaticMarkup(<DataTable columns={cols} rows={[]} rowKey={() => 'x'} caption="c" empty="No dealers match." />)).toContain('No dealers match.');
  });
});

describe('Lightbox', () => {
  it('a modal dialog with a name, the position, controls with names, and the image\'s own description', () => {
    const h = renderToStaticMarkup(<Lightbox images={['/api/a.png', '/api/b.png', '/api/c.png']} alts={['Front', 'Rear', 'Side']} index={1} onClose={() => {}} />);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('aria-modal="true"');
    expect(h).toContain('aria-label="Image viewer"');
    expect(h).toContain('2 of 3');
    expect(h).toContain('src="/api/b.png"');
    expect(h).toContain('alt="Rear"');
    for (const name of ['Zoom in', 'Zoom out', 'Close', 'Previous image', 'Next image']) expect(h).toContain(`aria-label="${name}"`);
  });
  it('one image: no previous or next', () => {
    const h = renderToStaticMarkup(<Lightbox images={['/x.png']} onClose={() => {}} />);
    expect(h).not.toContain('Previous image');
    expect(h).toContain('alt=""');
  });
  it('nothing to show: nothing drawn; an index out of range is clamped', () => {
    expect(renderToStaticMarkup(<Lightbox images={[]} onClose={() => {}} />)).toBe('');
    expect(renderToStaticMarkup(<Lightbox images={['/a.png', '/b.png']} index={9} onClose={() => {}} />)).toContain('src="/b.png"');
  });
});
