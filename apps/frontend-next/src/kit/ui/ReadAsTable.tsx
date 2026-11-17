import type { ReactNode } from 'react';

export interface TableCol { key: string; label: string; numeric?: boolean }

/**
 * A chart's data as a table (spec 7, 10). Under 768px rows become stacked label/value cards
 * (CSS), so nothing hides off to the right.
 */
export default function ReadAsTable({ cols, rows, caption }: {
  cols: TableCol[];
  rows: Record<string, ReactNode>[];
  caption?: string;
}) {
  return (
    <div className="dl-table-wrap">
      <table className="dl-table">
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>{cols.map((c) => <th key={c.key} scope="col" className={c.numeric ? 'num' : ''}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c, j) => (j === 0
                ? <th key={c.key} scope="row">{r[c.key]}</th>
                : <td key={c.key} data-label={c.label} className={c.numeric ? 'num' : ''}>{r[c.key]}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
