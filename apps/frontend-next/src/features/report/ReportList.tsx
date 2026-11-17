import { useEffect, useState } from 'react';
import { useRoute } from '../../kit/route';
import { useLang, useT, useTp } from '../../kit/i18n';
import { dateTime } from '../../kit/fmt';
import { useApi } from '../../kit/useApi';
import { ApiProblem, DataTable, LoadingState } from '../../kit/ui';
import type { ReportListItem } from './types';
import { useAuth } from '../../auth';
import { reportsApi, isMock } from './api';
import { REPORT_STATUS_LABEL, VERDICT_LABEL, reportTone } from './catalog';
import { normVin } from './types';
import { cents } from './words';
import { REPAIR_INPUT } from '../car/carRoute';

/** The list's verdict: with the repair field hidden, a finished report without a call was priced before repairs. */
function verdictCell(r: ReportListItem, t: (s: string) => string): string {
  const done = r.status === 'done' || r.status === 'partial';
  if (!REPAIR_INPUT && done && (!r.verdict || r.verdict === 'unknown' || r.verdict === 'need_repair')) {
    return r.modules.includes('price.bid_limit') ? t('Bid before repairs') : '—';
  }
  return r.verdict ? t(VERDICT_LABEL[r.verdict] ?? r.verdict) : '—';
}

const SIZE = 25;

/** #/report/list: my reports; admins and up may show everyone's (vin-report.md 3.3, 5). */
export default function ReportListPage({ embedded }: { embedded?: boolean } = {}) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const route = useRoute();
  const { atLeast } = useAuth();
  const admin = atLeast('admin');
  const all = admin && route.query.get('all') === '1';
  const vin = normVin(route.query.get('vin') ?? '');
  const page = Math.max(1, Number(route.query.get('page')) || 1);
  const [vinText, setVinText] = useState(vin);
  // fefix1: the box follows the address (a link or Back that changes ?vin= used to leave the old text in it).
  useEffect(() => { setVinText(vin); }, [vin]);
  const q = useApi((signal) => reportsApi.list({ mine: !all, vin: vin || undefined, page, size: SIZE }, signal), [all, vin, page]);
  const mock = isMock() ? '?mock=1' : '';
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / SIZE)) : 1;
  // fefix1: the server sends one page of 25, newest first, and cannot sort. A sort here would order only the rows of
  // this page and pass for the whole list, so the columns sort only when everything is on one page.
  const sortable = pages <= 1;

  return (
    <>
      {!embedded && <header className="rp-head">
        <p className="rp-kicker">{t('Full report')}</p>
        <h1>{all ? t('All reports') : t('My reports')}</h1>
        <a className="dl-btn rp-noprint" href={'#/car' + mock}>{t('Start a new report')}</a>
      </header>}

      <form className="rp-listbar" onSubmit={(e) => { e.preventDefault(); route.setQuery({ vin: normVin(vinText) || null, page: null }); }}>
        <label className="rp-listbar-vin">
          <span>{t('Filter by VIN')}</span>
          <input value={vinText} onChange={(e) => setVinText(e.target.value)} spellCheck={false} autoCapitalize="characters" />
        </label>
        <button type="submit" className="dl-btn dl-btn--ghost dl-btn--small">{t('Filter')}</button>
        {admin && (
          <label className="rp-listbar-all">
            <input type="checkbox" checked={all} onChange={(e) => route.setQuery({ all: e.target.checked ? 1 : null, page: null })} />
            <span>{t('Show everyone’s reports')}</span>
          </label>
        )}
      </form>

      {q.error && <ApiProblem what={t('the report list')} kind={q.kind} cause={q.cause} error={q.error} onRetry={q.retry} />}
      {!q.data && q.loading && <LoadingState what={t('the report list')} lines={3} />}
      {q.data && (q.data.items.length === 0 ? (
        <p className="rp-empty-line">{vin ? t('No report for this VIN yet.') : t('No reports yet. Start one from a VIN.')}</p>
      ) : (
        <DataTable<ReportListItem>
          caption={all ? t('All reports') : t('My reports')}
          rows={q.data.items}
          rowKey={(r) => r.id}
          primary="vin"
          onRowClick={(r) => route.go(['car', 'report', r.id], isMock() ? { mock: 1 } : {})}
          columns={[
            { key: 'vin', label: t('VIN'), sortable, render: (r) => <a className="dl-link dl-mono" href={'#/car/report/' + encodeURIComponent(r.id) + mock}>{r.vin}</a> },
            // State and verdict sort by the words shown, not by their codes.
            { key: 'status', label: t('State'), sortable, sortValue: (r) => t(REPORT_STATUS_LABEL[r.status] ?? r.status),
              render: (r) => <span className={`rp-pill rp-pill--${reportTone(r.status)}`}>{t(REPORT_STATUS_LABEL[r.status])}</span> },
            { key: 'verdict', label: t('Verdict'), sortable, sortValue: (r) => { const v = verdictCell(r, t); return v === '—' ? null : v; },
              render: (r) => verdictCell(r, t) },
            { key: 'created_at', label: t('Created'), sortable, render: (r) => dateTime(r.created_at, lang) },
            { key: 'spend_cents', label: t('Spent'), sortable, numeric: true, render: (r) => cents(r.spend_cents) },
            ...(all ? [{ key: 'created_by', label: t('Created by'), sortable }] : []),
          ]}
        />
      ))}
      {q.data && pages > 1 && (
        <nav className="rp-pager" aria-label={t('Pages')}>
          <button type="button" className="dl-btn dl-btn--ghost dl-btn--small" disabled={page <= 1} onClick={() => route.setQuery({ page: page - 1 })}>{t('Previous')}</button>
          <span>{tp('Page {page} of {pages}', { page, pages })}</span>
          <button type="button" className="dl-btn dl-btn--ghost dl-btn--small" disabled={page >= pages} onClick={() => route.setQuery({ page: page + 1 })}>{t('Next')}</button>
        </nav>
      )}
    </>
  );
}
