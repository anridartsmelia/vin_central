import { Children, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLang, useT, useTp } from '../i18n';
import { date } from '../fmt';
import GlossaryTerm from '../explain/GlossaryTerm';
import Num from '../explain/Num';
import type { NumProps } from '../explain/Num';
import { Skeleton } from './FailState';

/**
 * Page layout pieces of the UX refactor (docs/ux/UX-REFACTOR.md section 2, kit/README-components.md):
 * PageHeader, Section, StatTile, StatRow, EmptyState, LoadingState. Brand D21 tokens only.
 */

const APP = 'VIN Central';

/** 'YYYY-MM-DD...' or a Date -> the reader's date; anything else is shown as given. */
function dataDateText(d: string | Date | null | undefined, lang: 'en' | 'ka'): string | null {
  if (!d) return null;
  if (d instanceof Date) return Number.isNaN(d.getTime()) ? null : date(d.toISOString().slice(0, 10), lang);
  return /^\d{4}-\d{2}-\d{2}/.test(d) ? date(d.slice(0, 10), lang) : d;
}

/** "Data as of <date>" + source chip, shared by PageHeader and Section. */
function DataLine({ dataDate, source }: { dataDate?: string | Date | null; source?: ReactNode }) {
  const tp = useTp();
  const t = useT();
  const { lang } = useLang();
  const d = dataDateText(dataDate, lang);
  if (!d && !source) return null;
  return (
    <p className="dl-dataline">
      {d && <span className="dl-dataline-date">{tp('Data as of {date}', { date: d })}</span>}
      {source && <span className="dl-dataline-src"><span className="dl-sr-only">{t('Source')}: </span>{source}</span>}
    </p>
  );
}

export interface PageTab { id: string; label: string; href: string; active?: boolean }

/**
 * The top of every page: one title size (Barlow Condensed), one plain sentence, the data date and
 * source, actions on the right (under the title below 640 px), optional tabs. Sets the browser tab
 * title to "<title> - VIN Central". Renders the page's h1.
 */
export function PageHeader({ title, sub, dataDate, source, actions, tabs, back }: {
  title: string;
  sub?: ReactNode;
  dataDate?: string | Date | null;
  source?: ReactNode;
  actions?: ReactNode;
  tabs?: PageTab[];
  /** A link back to the parent page. */
  back?: { href: string; label: string };
}) {
  const t = useT();
  useEffect(() => {
    const set = () => { document.title = title ? `${title} - ${APP}` : APP; };
    set();
    // The shell sets a fallback title in its own effect, which runs after this one: set it again.
    const id = window.setTimeout(set, 0);
    return () => window.clearTimeout(id);
  }, [title]);
  return (
    <header className="dl-pagehead">
      {back && <a className="dl-pagehead-back dl-link" href={back.href}>← {back.label}</a>}
      <div className="dl-pagehead-row">
        <div className="dl-pagehead-text">
          <h1 className="dl-pagehead-title">{title}</h1>
          {sub && <p className="dl-pagehead-sub">{sub}</p>}
          <DataLine dataDate={dataDate} source={source} />
        </div>
        {actions && <div className="dl-pagehead-actions">{actions}</div>}
      </div>
      {tabs && tabs.length > 0 && (
        <nav className="dl-tabs" aria-label={t('Parts of this page')}>
          <ul>
            {tabs.map((x) => (
              <li key={x.id}>
                <a href={x.href} className={x.active ? 'on' : undefined} aria-current={x.active ? 'page' : undefined}>{x.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}

export type SectionStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'live';

/** The card every page uses: title, plain sentence, its own status line, data date and source. */
export function Section({ title, sub, dataDate, source, status, actions, children, id }: {
  title: string;
  sub?: ReactNode;
  dataDate?: string | Date | null;
  source?: ReactNode;
  status?: SectionStatus;
  actions?: ReactNode;
  children?: ReactNode;
  id?: string;
}) {
  const t = useT();
  const word: Record<SectionStatus, string | null> = {
    idle: t('Not started'), loading: t('Loading'), ready: null, empty: t('No data'),
    error: t('Could not load'), live: t('Working on it'),
  };
  const w = status ? word[status] : null;
  return (
    <section className={`dl-section${status ? ` dl-section--${status}` : ''}`} id={id} aria-busy={status === 'loading' || status === 'live' || undefined}>
      <div className="dl-section-head">
        <div className="dl-section-text">
          <h2 className="dl-section-title">{title}</h2>
          {sub && <p className="dl-section-sub">{sub}</p>}
        </div>
        {(w || actions) && (
          <div className="dl-section-side">
            {w && <span className={`dl-section-status dl-section-status--${status}`} role="status"><span className="dl-section-dot" aria-hidden="true" />{w}</span>}
            {actions}
          </div>
        )}
      </div>
      {(status === 'loading' || status === 'live') && <div className="dl-section-progress" aria-hidden="true"><span /></div>}
      <div className="dl-section-body">{children}</div>
      <DataLine dataDate={dataDate} source={source} />
    </section>
  );
}

/** One big number with its label. `term` links the label to the glossary; `num` makes the value an explained Num. */
export function StatTile({ label, value, unit, sub, tone = 'neutral', term, num }: {
  label: string;
  value?: ReactNode;
  unit?: string;
  sub?: ReactNode;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  /** A glossary term id: the label opens its explanation. */
  term?: string;
  /** Render the value as an explained number (kit/explain Num); wins over `value`. */
  num?: NumProps<any>;
}) {
  return (
    <div className={`dl-stat dl-stat--${tone}`}>
      <p className="dl-stat-label">{term ? <GlossaryTerm id={term}>{label}</GlossaryTerm> : label}</p>
      <p className="dl-stat-value">
        {num ? <Num {...num} size={num.size ?? 'row'} /> : value}
        {unit && <span className="dl-stat-unit"> {unit}</span>}
      </p>
      {sub && <p className="dl-stat-sub">{sub}</p>}
    </div>
  );
}

/** A responsive row of StatTiles: 4 / 2 / 1 columns at >= 1024 / >= 640 / < 640 px. */
export function StatRow({ children }: { children: ReactNode }) {
  const n = Children.count(children);
  return <div className="dl-statrow" data-n={n}>{children}</div>;
}

/** Nothing to show: a sentence, why, and what to do next. Never a blank. */
export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="dl-empty" role="status">
      <p className="dl-empty-title">{title}</p>
      {body && <p className="dl-empty-body">{body}</p>}
      {action && <div className="dl-empty-action">{action}</div>}
    </div>
  );
}

/**
 * A loading placeholder that says what it waits for, and after 12 s turns into
 * "Still working - <what>" with a Retry button, so no skeleton lives forever without words.
 */
export function LoadingState({ what, lines = 3, onRetry, after = 12_000 }: {
  /** What is loading, already translated: "the market summary". */
  what: string;
  lines?: number;
  /** Retry the request; without it Retry reloads the page. */
  onRetry?: () => void;
  /** Milliseconds before the text switches (default 12 s). */
  after?: number;
}) {
  const t = useT();
  const tp = useTp();
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    setSlow(false);
    const id = window.setTimeout(() => setSlow(true), after);
    return () => window.clearTimeout(id);
  }, [after, round]);
  return (
    <div className="dl-loading" role="status">
      <p className="dl-loading-what">
        {slow ? tp('Still working: {what}', { what }) : tp('Loading {what}', { what })}
      </p>
      {!slow && <Skeleton lines={lines} label={tp('Loading {what}', { what })} />}
      {slow && (
        <button type="button" className="dl-btn dl-btn--ghost dl-btn--small"
                onClick={() => { setRound((r) => r + 1); if (onRetry) onRetry(); else location.reload(); }}>
          {t('Try again')}
        </button>
      )}
    </div>
  );
}
