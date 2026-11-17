import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT, useTp } from '../i18n';
import { reducedMotion } from '../theme';

export interface TourStep {
  /** data-tour id of the target, '<page>.<anchor>', e.g. 'car.vin' (contract, spec 11.4). */
  target: string;
  title: string;
  body: string;
}

/**
 * "Show me around" (spec 5.7, 4.23). Steps anchor to `data-tour="<id>"`. A spotlight cut-out
 * highlights the target; Back / Next / Skip, arrow keys and Esc. The step text is announced
 * through aria-live. Below 620px it docks as a bottom panel and the target scrolls into view.
 * Never auto-plays: mount it only when the reader asked. Strings arrive translated.
 */
export default function Tour({ id, steps, onEnd }: { id: string; steps: TourStep[]; onEnd: () => void }) {
  const t = useT();
  const tp = useTp();
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const step = steps[i];

  const measure = useCallback(() => {
    if (!step) return;
    const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(step.target)}"]`);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);

  useLayoutEffect(() => {
    if (!step) return;
    const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(step.target)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const tm = window.setTimeout(measure, reducedMotion() ? 0 : 350);
    measure();
    return () => window.clearTimeout(tm);
  }, [step, measure]);

  useEffect(() => {
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, { passive: true });
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onResize); };
  }, [measure]);

  useEffect(() => { panel.current?.focus(); }, [i]);

  const next = useCallback(() => { if (i < steps.length - 1) setI(i + 1); else onEnd(); }, [i, steps.length, onEnd]);
  const prev = useCallback(() => { if (i > 0) setI(i - 1); }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onEnd(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [next, prev, onEnd]);

  if (!step) return null;
  const pad = 6;
  const narrow = window.innerWidth < 620;
  const hole = rect ? { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  const panelStyle: React.CSSProperties = narrow || !rect ? {} : {
    left: Math.max(16, Math.min(rect.left, window.innerWidth - 16 - 340)),
    top: rect.bottom + 12 + 200 < window.innerHeight ? rect.bottom + 12 : Math.max(16, rect.top - 12 - 200),
  };

  return (
    <div className="dl-tour" data-tour-id={id}>
      {hole ? <div className="dl-tour-hole" style={hole} aria-hidden="true" />
            : <div className="dl-tour-scrim" aria-hidden="true" />}
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-labelledby="dl-tour-title"
           className={'dl-tour-panel' + (narrow || !rect ? ' dl-tour-panel--dock' : '')} style={panelStyle}>
        <p className="dl-tour-count">{tp('{i} of {n}', { i: i + 1, n: steps.length })}</p>
        <h2 id="dl-tour-title" className="dl-tour-title">{step.title}</h2>
        <p aria-live="polite">{step.body}</p>
        <div className="dl-tour-actions">
          <button type="button" className="dl-btn dl-btn--ghost" onClick={prev} disabled={i === 0}>{t('Back')}</button>
          <button type="button" className="dl-btn" onClick={next}>{i === steps.length - 1 ? t('Done') : t('Next')}</button>
          <button type="button" className="dl-link" onClick={onEnd}>{t('Skip tour')}</button>
        </div>
      </div>
    </div>
  );
}
