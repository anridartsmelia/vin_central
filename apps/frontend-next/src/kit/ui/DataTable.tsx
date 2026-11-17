import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useLang, useT, useTp } from '../i18n';
import Field from './Field';
import { SortDown, SortUp } from './icons';

/**
 * The one table for lists of records (dealers, vehicles, jobs, users): a real <table> with a
 * caption, a header cell per column, a row header per row, sorting you can reach by keyboard
 * and, under 768 px, the stacked label/value cards the kit's tables already use (kit.css
 * `.dl-table`), plus a "Sort by" control, because the header row is hidden there.
 *
 *  - Every column header that can sort is a button inside the <th>, and the <th> says
 *    `aria-sort`; a sort is announced ("Sorted by Price, ascending").
 *  - Missing values (null, undefined, '') sort LAST in either direction and are shown as the
 *    caller renders them (a dash or a reason), never as 0.
 *  - No rows is a sentence ("Nothing to show here." or the caller's), never an empty table.
 *  - Sorting is stable; text sorts with the reader's language (Intl.Collator, numeric aware).
 *
 * The first column is the row header (`<th scope="row">`); put the name there.
 */
export interface Column<T> {
  key: string;
  /** Already translated. */
  label: string;
  numeric?: boolean;
  /** Turn sorting off for a column (default: on). */
  sortable?: boolean;
  /** What to sort by (default: `row[key]`). */
  sortValue?: (row: T) => string | number | null | undefined;
  /** What to show (default: `row[key]`). */
  render?: (row: T) => ReactNode;
}

export type SortDir = 'asc' | 'desc';
export interface SortState { key: string; dir: SortDir }

const isMissing = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));

/** Pure and exported for tests: a new array, stable, missing values last. */
export function sortRows<T>(rows: readonly T[], col: Pick<Column<T>, 'key' | 'sortValue'>, dir: SortDir, locale = 'en'): T[] {
  const value = (r: T) => (col.sortValue ? col.sortValue(r) : (r as Record<string, unknown>)[col.key]) as string | number | null | undefined;
  const coll = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const sign = dir === 'asc' ? 1 : -1;
  return rows.map((r, i) => ({ r, i, v: value(r) })).sort((a, b) => {
    const am = isMissing(a.v), bm = isMissing(b.v);
    if (am || bm) return am && bm ? a.i - b.i : am ? 1 : -1;       // missing last, whatever the direction
    const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : coll.compare(String(a.v), String(b.v));
    return c !== 0 ? sign * c : a.i - b.i;
  }).map((x) => x.r);
}

/** True while the viewport is narrower than `px` (matchMedia; false where it is not available). */
function useNarrow(px: number): boolean {
  const q = `(max-width: ${Math.max(0, px - 1)}px)`;
  const get = () => { try { return px > 0 && window.matchMedia(q).matches; } catch { return false; } };
  const [n, setN] = useState(get);
  useEffect(() => {
    if (px <= 0) { setN(false); return; }
    let mq: MediaQueryList;
    try { mq = window.matchMedia(q); } catch { return; }
    const f = () => setN(mq.matches);
    f();
    mq.addEventListener?.('change', f);
    return () => mq.removeEventListener?.('change', f);
  }, [q, px]);
  return n;
}

export default function DataTable<T>({ columns, rows, rowKey, caption, empty, defaultSort, cardsBelow = 640, primary, dense, onRowClick }: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  /** The table's name: what a screen reader announces first. Already translated. */
  caption: string;
  /** What to say when there are no rows. */
  empty?: string;
  defaultSort?: SortState;
  /** Below this viewport width (px) every row is a card: title + label/value pairs. 0 = never. Default 640. */
  cardsBelow?: number;
  /** The column shown as the card title (default: the first column). */
  primary?: string;
  /** Tighter rows for long admin lists. */
  dense?: boolean;
  /** Make each row (or card) open something; Enter and Space work too. */
  onRowClick?: (row: T) => void;
}) {
  const t = useT();
  const tp = useTp();
  const { lang: locale } = useLang();
  const [sort, setSort] = useState<SortState | null>(defaultSort ?? null);

  // A column that has stopped being sortable (a list that grew past one server page) no longer orders the rows.
  const col = sort ? columns.find((c) => c.key === sort.key && c.sortable !== false) : undefined;
  const shown = useMemo(() => (sort && col ? sortRows(rows, col, sort.dir, locale) : [...rows]), [rows, sort, col, locale]);
  const sortable = columns.filter((c) => c.sortable !== false);

  const toggle = (key: string) => setSort((s) => (s && s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  const narrow = useNarrow(cardsBelow);

  if (!rows.length) return <p className="dl-table-empty" role="status">{empty ?? t('Nothing to show here.')}</p>;

  const cellOf = (c: Column<T>, r: T) => (c.render ? c.render(r) : ((r as Record<string, unknown>)[c.key] as ReactNode));
  const clickProps = (r: T) => onRowClick ? {
    tabIndex: 0, role: 'button' as const,
    onClick: () => onRowClick(r),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r); } },
  } : {};

  return (
    <div className="dl-table-wrap">
      {sortable.length > 0 && (
        <div className="dl-table-sortbar">
          <Field label={t('Sort by')} hint={t('Choose what to order the rows by.')}>
            <select value={sort?.key ?? ''} onChange={(e) => (e.target.value ? setSort({ key: e.target.value, dir: sort?.dir ?? 'asc' }) : setSort(null))}>
              <option value="">{t('As listed')}</option>
              {sortable.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </Field>
          {sort && (
            <button type="button" className="dl-btn dl-btn--ghost dl-btn--small"
                    onClick={() => setSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}>
              {sort.dir === 'asc' ? t('Ascending') : t('Descending')}
            </button>
          )}
        </div>
      )}
      {narrow ? (
        <ul className={`dl-cards${dense ? ' dl-cards--dense' : ''}`} aria-label={caption}>
          {shown.map((r) => {
            const head = columns.find((c) => c.key === primary) ?? columns[0];
            return (
              <li key={rowKey(r)} className={`dl-card-row${onRowClick ? ' dl-card-row--click' : ''}`} {...clickProps(r)}>
                <p className="dl-card-title">{cellOf(head, r)}</p>
                <dl className="dl-card-pairs">
                  {columns.filter((c) => c !== head).map((c) => (
                    <div key={c.key} className="dl-card-pair">
                      <dt>{c.label}</dt>
                      <dd className={c.numeric ? 'num' : ''}>{cellOf(c, r)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
      ) : (
      <table className={`dl-table dl-datatable${dense ? ' dl-datatable--dense' : ''}${onRowClick ? ' dl-datatable--click' : ''}`}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => {
              const on = sort?.key === c.key;
              const can = c.sortable !== false;
              return (
                <th key={c.key} scope="col" className={c.numeric ? 'num' : ''}
                    aria-sort={can ? (on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}>
                  {can ? (
                    <button type="button" className="dl-sortbtn" onClick={() => toggle(c.key)}>
                      <span>{c.label}</span>
                      {on && (sort!.dir === 'asc' ? <SortUp size={14} /> : <SortDown size={14} />)}
                    </button>
                  ) : c.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={rowKey(r)} {...clickProps(r)}>
              {columns.map((c, j) => {
                const cell = c.render ? c.render(r) : ((r as Record<string, unknown>)[c.key] as ReactNode);
                return j === 0
                  ? <th key={c.key} scope="row">{cell}</th>
                  : <td key={c.key} data-label={c.label} className={c.numeric ? 'num' : ''}>{cell}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      )}
      <p className="dl-sr-only" role="status" aria-live="polite">
        {sort && col ? (sort.dir === 'asc'
          ? tp('Sorted by {column}, ascending', { column: col.label })
          : tp('Sorted by {column}, descending', { column: col.label })) : ''}
      </p>
    </div>
  );
}
