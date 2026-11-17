import { useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { useExplain } from '../explain/context';
import ReadAsTable from './ReadAsTable';
import type { TableCol } from './ReadAsTable';
import { useWidth } from './useWidth';

/**
 * Every chart (spec 7, 10): a title, a one-sentence summary above it (also the aria-label),
 * the chart drawn at the measured container width, "Read this chart" (a screen sheet that
 * explains axes, band and line styles) and "Read as a table" below it.
 * The child is a function of the width: `{(w) => <svg width={w} ...>}`. Mark the <svg>
 * aria-hidden: the wrapper is role="img" with the summary as its label.
 */
export default function ChartFrame({ title, summary, table, readCard, children, tourId }: {
  title: string;
  summary: string;
  table: { cols: TableCol[]; rows: Record<string, ReactNode>[] };
  /** Screen sheet id for "Read this chart", e.g. 'read_forecast_chart'. */
  readCard?: string;
  children: (width: number) => ReactNode;
  tourId?: string;
}) {
  const t = useT();
  const { open } = useExplain();
  const [ref, w] = useWidth<HTMLDivElement>();
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="dl-chart" data-tour={tourId}>
      <figcaption>
        <span className="dl-chart-title">{title}</span>
        <span className="dl-chart-summary">{summary}</span>
      </figcaption>
      <div ref={ref} className="dl-chart-body" role="img" aria-label={summary} hidden={asTable}>
        {w > 0 && !asTable && children(w)}
      </div>
      {asTable && <ReadAsTable cols={table.cols} rows={table.rows} caption={title} />}
      <div className="dl-chart-links">
        <button type="button" className="dl-link" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
          {asTable ? t('Show the chart') : t('Read as a table')}
        </button>
        {readCard && (
          <button type="button" className="dl-link" onClick={(e) => open(`screen:${readCard}`, e.currentTarget)}>
            {t('Read this chart')}
          </button>
        )}
      </div>
    </figure>
  );
}
