import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { AiAssessment } from '../../api/types';
import { Close, Printer } from '../../ui/icons';
import { AssessmentReport } from './AssessmentReport';
import { VERDICT_TONE, cents, stamp } from './labels';

/**
 * Full-bleed reading surface for one assessment. It sits above the vehicle
 * drawer because a report is read, not skimmed — and because the print sheet
 * targets exactly this element.
 */
export function ReportModal({ a, onClose }: { a: AiAssessment; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    // Restore rather than clear: the vehicle drawer behind us locked it first.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', esc);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const tone = a.verdict ? VERDICT_TONE[a.verdict] : '';

  // Portalled to <body>: the panel that opens this lives inside the vehicle
  // drawer, and the print sheet has to be able to hide the app without hiding
  // the report.
  return createPortal(
    <>
      <div className="ai-modal-scrim" onClick={onClose} />
      <div className="ai-modal" role="dialog" aria-modal="true" aria-label="Assessment report">
        <header className="ai-modal-top">
          <div className="ai-modal-id">
            <span className="ai-modal-eyebrow">Guarantee decision report</span>
            <h2>{a.vehicle || 'Unknown vehicle'}</h2>
            <div className="ai-modal-meta">
              <span className="mono">{a.vin}</span>
              <span className="ai-sep">·</span>
              <span>{stamp(a.createdAt)}</span>
              <span className="ai-sep">·</span>
              <span>{cents(a.costCents)}</span>
              {a.verdict && <span className={`ai-tag ${tone}`}>{a.verdict.replace(/_/g, ' ')}</span>}
            </div>
          </div>
          <div className="ai-modal-tools">
            <button className="btn ghost" onClick={() => window.print()} title="Print or save as PDF">
              <Printer size={15} /> Export PDF
            </button>
            <button className="iconbtn" onClick={onClose} aria-label="Close report"><Close /></button>
          </div>
        </header>
        <div className="ai-modal-body">
          <AssessmentReport a={a} />
        </div>
      </div>
    </>,
    document.body,
  );
}
