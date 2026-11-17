import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';

/**
 * A heading that says what the next few cards are collectively for.
 *
 * The volume page is nine cards long. Each one explains itself, but a reader
 * scrolling through them had no way to tell where "here is the forecast" ends
 * and "here is how we know it is any good" begins — so the whole page read as
 * one undifferentiated wall. Numbering them makes the order deliberate: the
 * forecast first, its track record second, the things that would invalidate it
 * third.
 */
export default function Section({ n, title, lede, children }: {
  n: number; title: string; lede?: string; children: ReactNode;
}) {
  const t = useT();
  return (
    <section className="sect">
      <div className="sect-head">
        <span className="sect-n" aria-hidden>{n}</span>
        <div>
          <h2 className="sect-title">{t(title)}</h2>
          {lede && <p className="sect-lede">{t(lede)}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}
