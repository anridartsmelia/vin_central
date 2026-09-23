import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { AiAssessment, AiFeedbackStats, AiVerdict, FeedbackDefect } from '../../api/types';
import { useToast } from '../../ui/Toast';
import { ReportModal } from './ReportModal';
import { FEEDBACK_DEFECT, VERDICT_EN, VERDICT_TONE, cents, stamp } from './labels';

/**
 * Below this many reviewed assessments, any pass rate you compute is dominated
 * by sampling noise — at n=7 the interval on a rate spans roughly forty points.
 * So the panel reports counts and says plainly when a rate would be worthless.
 */
const RATE_FLOOR = 30;

type Filter = 'all' | AiVerdict;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'ELIGIBLE', label: 'Approved' },
  { key: 'ELIGIBLE_DOLL_RISK', label: 'Doll risk' },
  { key: 'REJECTED', label: 'Refused' },
];

/** Cross-vehicle audit view: every assessment, what it decided, what it cost. */
export function AiAssessmentsPanel({ onSelectVin }: { onSelectVin: (vin: string) => void }) {
  const [rows, setRows] = useState<AiAssessment[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<AiAssessment | null>(null);
  const [fb, setFb] = useState<AiFeedbackStats | null>(null);
  const toast = useToast();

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
      toast.err('Could not export the feedback.');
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
      <div className="kpis">
        <div className="kpi">
          <span className="kpi-val">{all.length}</span>
          {/* Names the completed count too, because the reviewer KPI below
              divides by it — two numbers on one screen need to explain each
              other. */}
          <span className="kpi-lbl">
            assessments{done !== all.length ? ` · ${done} completed` : ''}
          </span>
        </div>
        <div className="kpi"><span className="kpi-val">{flagged}</span><span className="kpi-lbl">refused or doll risk</span></div>
        <div className="kpi"><span className="kpi-val">{cents(spend)}</span><span className="kpi-lbl">AI spend, all time</span></div>
        <div className="kpi">
          <span className="kpi-val">{all.length ? cents(Math.round(spend / all.length)) : '—'}</span>
          <span className="kpi-lbl">average per run</span>
        </div>
      </div>

      {fb && (
        <div className="card" style={{ padding: 16, marginBottom: 14 }}>
          <div className="ai-fbhead">
            <h4 style={{ margin: 0 }}>Reviewer feedback</h4>
            <button className="btn ghost fb-sm" onClick={exportFeedback}>Export JSON</button>
          </div>
          <div className="kpis" style={{ marginTop: 12 }}>
            <div className="kpi">
              {/* Both halves count completed assessments. Showing `reviewed /
                  done` beside a total that included running and failed rows
                  put two different denominators on one screen. */}
              <span className="kpi-val">{fb.reviewed} / {fb.assessments}</span>
              <span className="kpi-lbl">of completed, reviewed</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.submitted}</span><span className="kpi-lbl">signed off</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.explicit_marks}</span>
              <span className="kpi-lbl">marks a human made</span>
            </div>
            <div className="kpi">
              <span className="kpi-val">{fb.comments}</span><span className="kpi-lbl">comments</span>
            </div>
          </div>
          {fb.byDefect.length > 0 && (
            <div className="ai-codes" style={{ marginTop: 12 }}>
              {fb.byDefect.map((d) => (
                <span className="ai-code" key={d.defect}>
                  {FEEDBACK_DEFECT[d.defect as FeedbackDefect]?.[0] ?? d.defect} · {d.n}
                </span>
              ))}
            </div>
          )}
          <p className="muted" style={{ margin: '12px 0 0', fontSize: 12, lineHeight: 1.5 }}>
            {fb.reviewed < RATE_FLOOR
              ? `Counts only. Below about ${RATE_FLOOR} reviewed assessments a pass rate is ` +
                'mostly sampling noise, so none is shown — the useful work at this size is ' +
                'reading the comments, not plotting them.'
              : 'Group by section or defect in the export to see where the model is wrong ' +
                'most often.'}
          </p>
        </div>
      )}

      <div className="chips-row" style={{ marginBottom: 14 }}>
        {FILTERS.map((f) => (
          <button key={f.key} className={`fchip ${filter === f.key ? 'active' : ''}`} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="card">
        <table className="mtable">
          <thead>
            <tr><th>Verdict</th><th>Vehicle</th><th>VIN</th><th>Findings</th><th>Cost</th><th>By</th><th>When</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                <td>
                  {r.verdict
                    ? <span className={`ai-tag ${VERDICT_TONE[r.verdict]}`}>{VERDICT_EN[r.verdict]}</span>
                    : <span className={`status ${r.status}`}>{r.status}</span>}
                  {/* A verdict on an errored row means the damage half never ran. */}
                  {r.verdict && r.status === 'error' && (
                    <span className="ai-tag" title={r.error ?? ''} style={{ marginLeft: 6 }}>partial</span>
                  )}
                </td>
                <td>{r.vehicle || <span className="muted">—</span>}</td>
                <td>
                  <button className="linkbtn mono" style={{ fontSize: 12 }}
                    onClick={(e) => { e.stopPropagation(); onSelectVin(r.vin); }}>{r.vin}</button>
                </td>
                <td className="mono">{r.damage ? r.damage.findings.length : '—'}</td>
                <td className="mono">{cents(r.costCents)}</td>
                <td className="muted" style={{ fontSize: 12 }}>{r.requestedBy || '—'}</td>
                <td className="muted" style={{ fontSize: 12 }}>{stamp(r.createdAt)}</td>
              </tr>
            ))}
            {rows === null && <tr><td colSpan={7} className="empty"><span className="spin" /> Loading…</td></tr>}
            {rows !== null && !shown.length && (
              <tr><td colSpan={7} className="empty">
                {all.length ? 'No assessments match this filter.' : 'No assessments yet — run one from a vehicle.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {open && <ReportModal a={open} onClose={() => setOpen(null)} />}
    </>
  );
}
