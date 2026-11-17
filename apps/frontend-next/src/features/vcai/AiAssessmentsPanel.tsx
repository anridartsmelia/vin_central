import { useEffect, useMemo, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import type { AiAssessment, AiFeedbackStats, AiVerdict, FeedbackDefect } from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { ReportModal } from './ReportModal';
import { FEEDBACK_DEFECT, VERDICT_TONE, cents, pick, stamp, verdictLabel } from './labels';
import { useLang } from '../../legacy/vc/ui/lang';
import { Term } from '../../legacy/vc/ui/Term';
import { DataTable } from '../../kit/ui';

/**
 * Below this many reviewed assessments, any pass rate you compute is dominated
 * by sampling noise — at n=7 the interval on a rate spans roughly forty points.
 * So the panel reports counts and says plainly when a rate would be worthless.
 */
const RATE_FLOOR = 30;

type Filter = 'all' | AiVerdict;

const STATUS_LABEL: Record<string, readonly [string, string]> = {
  done: ['done', 'დასრულდა'], running: ['running', 'მიმდინარეობს'], error: ['failed', 'ვერ მოხერხდა'],
}; // [native]

const FILTERS: { key: Filter; label: readonly [string, string] }[] = [
  { key: 'all', label: ['All', 'ყველა'] },
  { key: 'ELIGIBLE', label: ['Approved', 'დამტკიცებული'] }, // [native]
  // ka-terms-binding 5.3: "doll" / კუკლა is the company's guarantee term and stays; the filter names the decision
  // in full, like the decision labels (labels.ts ELIGIBLE_DOLL_RISK) and the report ("Guarantee, with a doll risk").
  { key: 'ELIGIBLE_DOLL_RISK', label: ['Approved, with a doll risk', 'დამტკიცებული, კუკლის რისკით'] }, // [native]
  { key: 'REJECTED', label: ['Refused', 'უარყოფილი'] }, // [native]
];

/** Cross-vehicle audit view: every assessment, what it decided, what it cost. */
export function AiAssessmentsPanel({ onSelectVin }: { onSelectVin: (vin: string) => void }) {
  const [rows, setRows] = useState<AiAssessment[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<AiAssessment | null>(null);
  const [fb, setFb] = useState<AiFeedbackStats | null>(null);
  const toast = useToast();
  const { lang, ka } = useLang();
  const L = (en: string, kaS: string) => (ka ? kaS : en);

  useEffect(() => { api.aiHistory(undefined, 200).then(setRows).catch(() => setRows([])); }, []);
  // Admin-only route; a non-admin viewing this panel simply gets no block.
  useEffect(() => { api.aiFeedbackStats().then(setFb).catch(() => setFb(null)); }, []);

  async function exportFeedback() {
    try {
      const data = await api.aiFeedbackExport(5000);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `assessment-feedback-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.err(L('Could not export the feedback.', 'შეფასებების ექსპორტი ვერ მოხერხდა.'));
    }
  }

  const all = rows ?? [];
  const shown = useMemo(
    () => (filter === 'all' ? all : all.filter((r) => r.verdict === filter)),
    [all, filter],
  );
  const done = all.filter((r) => r.status === 'done').length;
  const spend = all.reduce((s, r) => s + (r.costCents ?? 0), 0);
  const flagged = all.filter((r) => r.verdict && r.verdict !== 'ELIGIBLE').length;

  return (
    <>
      <div className="cars-stats">
        <div className="cars-stat">
          <span className="cars-stat-val">{all.length}</span>
          {/* Names the completed count too, because the reviewer KPI below
              divides by it — two numbers on one screen need to explain each
              other. */}
          <span className="cars-stat-lbl">
            {L('assessments', 'შეფასება')}{done !== all.length ? ` · ${done} ${L('completed', 'დასრულებული')}` : ''}
          </span>
        </div>
        <div className="cars-stat"><span className="cars-stat-val">{flagged}</span><span className="cars-stat-lbl">{L('refused or doll risk', 'უარყოფილი ან კუკლის რისკით')}</span></div>
        <div className="cars-stat"><span className="cars-stat-val">{cents(spend)}</span><span className="cars-stat-lbl">{L('AI spend, all time', 'AI ხარჯი, სულ')}</span></div>
        <div className="cars-stat">
          <span className="cars-stat-val">{all.length ? cents(Math.round(spend / all.length)) : '—'}</span>
          <span className="cars-stat-lbl">{L('average per run', 'საშუალოდ ერთ შეფასებაზე')}</span>
        </div>
      </div>

      {fb && (
        <div className="card" style={{ padding: 16, marginBottom: 14 }}>
          <div className="ai-fbhead">
            <h4 style={{ margin: 0 }}>{L('Reviewer feedback', 'ექსპერტების შეფასება')}</h4>
            <button className="btn ghost fb-sm" onClick={exportFeedback}>{L('Export JSON', 'JSON ექსპორტი')}</button>
          </div>
          <div className="kpis" style={{ marginTop: 12 }}>
            <div className="kpi">
              {/* Both halves count completed assessments. Showing `reviewed /
                  done` beside a total that included running and failed rows
                  put two different denominators on one screen. */}
              <span className="kpi-val">{fb.reviewed} / {fb.assessments}</span>
              <span className="kpi-lbl">{L('of completed, reviewed', 'დასრულებულიდან განხილული')}</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.submitted}</span><span className="kpi-lbl">{L('signed off', 'დადასტურებული')}</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.explicit_marks}</span>
              <span className="kpi-lbl">{L('marks a human made', 'ადამიანის მონიშვნები')}</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.comments}</span><span className="kpi-lbl">{L('comments', 'კომენტარი')}</span>
            </div>
          </div>
          {fb.byDefect.length > 0 && (
            <div className="ai-codes" style={{ marginTop: 12 }}>
              {fb.byDefect.map((d) => (
                <span className="ai-code" key={d.defect}>
                  {FEEDBACK_DEFECT[d.defect as FeedbackDefect] ? pick(FEEDBACK_DEFECT[d.defect as FeedbackDefect], lang) : d.defect} · {d.n}
                </span>
              ))}
            </div>
          )}
          <p className="muted" style={{ margin: '12px 0 0', fontSize: 12, lineHeight: 1.5 }}>
            {ka
              ? (fb.reviewed < RATE_FLOOR
                ? `მხოლოდ რაოდენობები. დაახლოებით ${RATE_FLOOR} განხილულ შეფასებამდე წარმატების წილი ძირითადად შემთხვევითობაა, ამიტომ არ ჩანს — ამ ზომაზე კომენტარების კითხვაა სასარგებლო.`
                : 'ექსპორტში დააჯგუფეთ სექციის ან ხარვეზის მიხედვით, რომ ნახოთ სად ცდება მოდელი ყველაზე ხშირად.')
              : fb.reviewed < RATE_FLOOR
              ? `Counts only. Below about ${RATE_FLOOR} reviewed assessments a pass rate is ` +
                'mostly sampling noise, so none is shown — the useful work at this size is ' +
                'reading the comments, not plotting them.'
              : 'Group by section or defect in the export to see where the model is wrong ' +
                'most often.'}
          </p>
        </div>
      )}

      <div className="chips-row cars-ai-filters" style={{ marginBottom: 14 }}>
        {FILTERS.map((f) => (
          <button key={f.key} className={`fchip ${filter === f.key ? 'active' : ''}`} aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}>
            {pick(f.label, lang)}
          </button>
        ))}
        {/* "Doll" / კუკლა is the company's own word (docs/ka-terms-binding.md); say what it means. */}
        <span className="muted cars-ai-doll"><Term k="doll">{L('What is a doll?', 'რა არის კუკლა?')}</Term></span>
      </div>

      <div className="card cars-ai-table">
        {rows === null ? (
          <p className="empty"><span className="spin" /> {L('Loading the assessments…', 'შეფასებების ჩატვირთვა…')}</p>
        ) : (
          <DataTable<AiAssessment>
            caption={L('AI guarantee decisions', 'AI საგარანტიო გადაწყვეტილებები')}
            rows={shown}
            rowKey={(r) => r.id}
            primary="verdict"
            onRowClick={(r) => setOpen(r)}
            empty={all.length
              ? L('No assessments match this filter.', 'ამ ფილტრს არცერთი შეფასება არ ემთხვევა.')
              : L('No assessments yet — run one from a vehicle.', 'შეფასებები ჯერ არ არის — გაუშვით მანქანის გვერდიდან.')}
            columns={[
              {
                key: 'verdict', label: L('Verdict', 'საგარანტიო გადაწყვეტილება'),
                sortValue: (r) => (r.verdict ? verdictLabel(r.verdict, lang) : r.status),
                render: (r) => (
                  <>
                    {r.verdict
                      ? <span className={`ai-tag ${VERDICT_TONE[r.verdict]}`}>{verdictLabel(r.verdict, lang)}</span>
                      : <span className={`status ${r.status}`}>{STATUS_LABEL[r.status] ? pick(STATUS_LABEL[r.status], lang) : r.status}</span>}
                    {/* A verdict on an errored row means the damage half never ran. */}
                    {r.verdict && r.status === 'error' && (
                      <span className="ai-tag" title={r.error ?? ''} style={{ marginLeft: 6 }}>{L('partial', 'ნაწილობრივი')}</span>
                    )}
                  </>
                ),
              },
              { key: 'vehicle', label: L('Car', 'მანქანა'), render: (r) => r.vehicle || <span className="muted">—</span> },
              {
                key: 'vin', label: 'VIN',
                render: (r) => (
                  <button className="linkbtn mono" style={{ fontSize: 12 }}
                    onClick={(e) => { e.stopPropagation(); onSelectVin(r.vin); }}>{r.vin}</button>
                ),
              },
              { key: 'findings', label: L('Findings', 'დაზიანებები'), numeric: true,
                sortValue: (r) => (r.damage ? r.damage.findings.length : null),
                render: (r) => (r.damage ? r.damage.findings.length : '—') },
              { key: 'costCents', label: L('Cost', 'ღირებულება'), numeric: true, render: (r) => cents(r.costCents) },
              { key: 'requestedBy', label: L('By', 'ვინ'), render: (r) => <span className="muted cars-ai-by">{r.requestedBy || '—'}</span> },
              { key: 'createdAt', label: L('When', 'როდის'), render: (r) => <span className="muted mono" style={{ fontSize: 12 }}>{stamp(r.createdAt)}</span> },
            ]}
          />
        )}
      </div>

      {open && <ReportModal a={open} onClose={() => setOpen(null)} />}
    </>
  );
}
