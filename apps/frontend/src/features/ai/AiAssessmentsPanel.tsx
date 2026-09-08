import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { AiAssessment, AiVerdict } from '../../api/types';
import { ReportModal } from './ReportModal';
import { VERDICT_EN, VERDICT_TONE, cents, stamp } from './labels';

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

  useEffect(() => { api.aiHistory(undefined, 200).then(setRows).catch(() => setRows([])); }, []);

  const all = rows ?? [];
  const shown = useMemo(
    () => (filter === 'all' ? all : all.filter((r) => r.verdict === filter)),
    [all, filter],
  );
  const spend = all.reduce((s, r) => s + (r.costCents ?? 0), 0);
  const flagged = all.filter((r) => r.verdict && r.verdict !== 'ELIGIBLE').length;

  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="kpi-val">{all.length}</span><span className="kpi-lbl">assessments</span></div>
        <div className="kpi"><span className="kpi-val">{flagged}</span><span className="kpi-lbl">refused or doll risk</span></div>
        <div className="kpi"><span className="kpi-val">{cents(spend)}</span><span className="kpi-lbl">total spend</span></div>
        <div className="kpi">
          <span className="kpi-val">{all.length ? cents(Math.round(spend / all.length)) : '—'}</span>
          <span className="kpi-lbl">average per run</span>
        </div>
      </div>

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
