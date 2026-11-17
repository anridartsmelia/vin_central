import type { ReactNode } from 'react';
import { Warn } from './icons';

/**
 * A decision-changing warning: amber left border, (!) icon, always open (spec 5.4, 13).
 * `title` is optional; the content is the warning itself.
 */
export function WarnBox({ title, children, tone = 'warn' }: {
  title?: string; children: ReactNode; tone?: 'warn' | 'bad';
}) {
  return (
    <div className={`dl-warnbox dl-warnbox--${tone}`} role="note">
      <Warn size={18} />
      <div>
        {title && <p className="dl-warnbox-title">{title}</p>}
        <div className="dl-warnbox-body">{children}</div>
      </div>
    </div>
  );
}

/**
 * An untested figure: drawn on a hatched ground so it never looks like a tested one
 * (e.g. the auction price while its test is provisional).
 */
export function HatchedBox({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="dl-hatched" aria-label={label}>
      {children}
    </div>
  );
}
