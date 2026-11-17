import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';

/** The repeated card shell: heading, one-line note, body. */
export default function Card({ title, note, right, children, style }: {
  title?: string; note?: string; right?: ReactNode;
  children: ReactNode; style?: React.CSSProperties;
}) {
  // Translated here rather than at every call site: a card's title and note are
  // the bulk of the prose on this site, and doing it once means a new card is
  // translatable without its author remembering to ask.
  const t = useT();
  return (
    <div className="card" style={style}>
      {(title || right) && (
        <div className="card-head">
          {title && <h2>{t(title)}</h2>}
          {right}
        </div>
      )}
      {note && <p className="note">{t(note)}</p>}
      {children}
    </div>
  );
}

export function Loading({ what = '' }: { what?: string }) {
  const t = useT();
  return <div className="loading">{t('loading')} {t(what)}…</div>;
}

export function Failed({ error }: { error: string }) {
  return <div className="err" style={{ padding: 22, fontSize: 12 }}>{error}</div>;
}
