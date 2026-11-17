import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { LEVEL_DOTS } from '../explain/confidence';
import { useLevelWords } from '../explain/ConfidenceBadge';
import type { Level } from '../explain/types';
import { Bad, Ok, Warn, Help } from './icons';

export type VerdictTone = 'good' | 'bad' | 'warn' | 'neutral';

/**
 * The one elevated card per screen (spec 4.2, 7, 8.1): kicker, the verdict (a hero Num or a
 * word), the confidence word, at most two reasons of 25 words or fewer, an optional action.
 * The verdict carries an icon, a word and a coloured left border: never colour alone.
 * `busy` dims it with "Updating..." while a re-price runs, keeping the old answer visible.
 * `data-tour="<page>.verdict"` is the caller's to set via `tourId`.
 */
export default function VerdictCard({ kicker, value, level, reasons, extra, action, busy, tone = 'neutral', tourId }: {
  kicker: string;
  value: ReactNode;
  level: Level;
  reasons: ReactNode[];
  extra?: ReactNode;
  action?: { label: string; onClick: () => void };
  busy?: boolean;
  tone?: VerdictTone;
  tourId?: string;
}) {
  const t = useT();
  const w = useLevelWords();
  const Icon = tone === 'good' ? Ok : tone === 'bad' ? Bad : tone === 'warn' ? Warn : Help;
  return (
    <section className={`dl-verdict dl-verdict--${tone}` + (busy ? ' dl-verdict--busy' : '')}
             aria-busy={busy || undefined} data-tour={tourId}>
      <p className="dl-verdict-kicker"><Icon size={18} /> {kicker}</p>
      <div className="dl-verdict-value">{value}</div>
      <p className={`dl-conf dl-conf--${level} dl-verdict-level`}>
        <span className="dl-conf-dots" aria-hidden="true">{LEVEL_DOTS[level]}</span> {w.word(level)}
      </p>
      {reasons.length > 0 && (
        <ul className="dl-verdict-reasons">{reasons.slice(0, 2).map((r, i) => <li key={i}>{r}</li>)}</ul>
      )}
      {extra}
      {action && <button type="button" className="dl-btn" onClick={action.onClick}>{action.label}</button>}
      {busy && <p className="dl-verdict-busy" aria-live="polite">{t('Updating…')}</p>}
    </section>
  );
}
